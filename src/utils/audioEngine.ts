export function float32ToBase64Pcm16(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64Pcm16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(len / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true);
    out[i] = int16 / 32768;
  }
  return out;
}

export function downsampleFloat32(input: Float32Array, inputRate: number, targetRate = 16000): Float32Array {
  if (inputRate === targetRate || inputRate <= 0) return input;
  const ratio = inputRate / targetRate;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[Math.min(idx, input.length - 1)];
    const s1 = input[Math.min(idx + 1, input.length - 1)];
    result[i] = s0 + (s1 - s0) * frac;
  }
  return result;
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sum += s * s;
  }
  return Math.sqrt(sum / samples.length);
}

export class VoiceAudioPipeline {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private outputHighPass: BiquadFilterNode | null = null;
  private outputPresence: BiquadFilterNode | null = null;
  private outputPreGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private outputMakeupGain: GainNode | null = null;

  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private muteSink: GainNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private micHighPass: BiquadFilterNode | null = null;
  private micLowPass: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private onDrainCallback: (() => void) | null = null;

  // Adaptive ambient noise estimator & speech gate
  private noiseFloorRms = 0.009;
  private hangoverFrames = 0;
  private backgroundNoisy = false;

  setOnPlaybackDrain(cb: (() => void) | null): void {
    this.onDrainCallback = cb;
  }

  isPlayingOutput(): boolean {
    return this.activeSources.length > 0;
  }

  isBackgroundNoisy(): boolean {
    return this.backgroundNoisy;
  }

  private ensureOutputGraph(): AudioContext {
    if (!this.outputCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      try {
        this.outputCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        this.outputCtx = new AudioCtx();
      }
      this.nextStartTime = this.outputCtx.currentTime;
    }

    if (!this.outputPreGain || !this.compressor || !this.limiter || !this.outputMakeupGain) {
      // Broadcast vocal clarity chain: strip muddy low rumble -> boost 2.6kHz vocal presence -> compress -> brickwall-limit loud & crisp
      this.outputHighPass = this.outputCtx.createBiquadFilter();
      this.outputHighPass.type = 'highpass';
      this.outputHighPass.frequency.value = 95;
      this.outputHighPass.Q.value = 0.707;

      this.outputPresence = this.outputCtx.createBiquadFilter();
      this.outputPresence.type = 'peaking';
      this.outputPresence.frequency.value = 2600;
      this.outputPresence.Q.value = 1.05;
      this.outputPresence.gain.value = 4.5;

      this.outputPreGain = this.outputCtx.createGain();
      this.outputPreGain.gain.value = 3.2;

      this.compressor = this.outputCtx.createDynamicsCompressor();
      this.compressor.threshold.value = -20;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.002;
      this.compressor.release.value = 0.14;

      this.outputMakeupGain = this.outputCtx.createGain();
      this.outputMakeupGain.gain.value = 1.55;

      this.limiter = this.outputCtx.createDynamicsCompressor();
      this.limiter.threshold.value = -2.2;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.05;

      this.outputHighPass.connect(this.outputPresence);
      this.outputPresence.connect(this.outputPreGain);
      this.outputPreGain.connect(this.compressor);
      this.compressor.connect(this.outputMakeupGain);
      this.outputMakeupGain.connect(this.limiter);
      this.limiter.connect(this.outputCtx.destination);
    }

    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }
    return this.outputCtx;
  }

  async startMic(onPcmChunk: (base64Pcm16k: string) => void): Promise<void> {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    try {
      this.inputCtx = new AudioCtx({ sampleRate: 16000 });
    } catch {
      this.inputCtx = new AudioCtx();
    }
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    const outCtx = this.ensureOutputGraph();
    if (outCtx.state === 'suspended') {
      await outCtx.resume();
    }

    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.mediaStream);

    // Bandpass voice isolation: removes background fan/traffic rumble (<110Hz) & harsh hiss (>6.8kHz)
    this.micHighPass = this.inputCtx.createBiquadFilter();
    this.micHighPass.type = 'highpass';
    this.micHighPass.frequency.value = 110;
    this.micHighPass.Q.value = 0.707;

    this.micLowPass = this.inputCtx.createBiquadFilter();
    this.micLowPass.type = 'lowpass';
    this.micLowPass.frequency.value = 6800;
    this.micLowPass.Q.value = 0.707;

    this.analyser = this.inputCtx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.72;
    this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.timeBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));

    // 1024 samples @ 16kHz = ~64ms frame window for ultra-low-latency streaming
    this.processor = this.inputCtx.createScriptProcessor(1024, 1, 1);
    this.muteSink = this.inputCtx.createGain();
    this.muteSink.gain.value = 0;

    this.sourceNode.connect(this.micHighPass);
    this.micHighPass.connect(this.micLowPass);
    this.micLowPass.connect(this.analyser);
    this.analyser.connect(this.processor);
    // Zero-gain sink keeps ScriptProcessor active without looping mic audio into speakers
    this.processor.connect(this.muteSink);
    this.muteSink.connect(this.inputCtx.destination);

    this.noiseFloorRms = 0.009;
    this.hangoverFrames = 0;
    this.backgroundNoisy = false;

    const actualRate = this.inputCtx.sampleRate;
    const silentFrame = new Float32Array(1024);

    this.processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      const outBuf = event.outputBuffer.getChannelData(0);
      outBuf.fill(0);

      const pcm16k = actualRate === 16000 ? channel : downsampleFloat32(channel, actualRate, 16000);
      const rms = computeRms(pcm16k);

      // Adaptive noise-floor tracker: learns ambient room noise when below speech threshold
      const speechThreshold = Math.max(0.015, this.noiseFloorRms * 2.15);
      if (rms < speechThreshold) {
        this.noiseFloorRms = this.noiseFloorRms * 0.94 + rms * 0.06;
        this.noiseFloorRms = Math.max(0.004, Math.min(0.075, this.noiseFloorRms));
      }
      this.backgroundNoisy = this.noiseFloorRms > 0.022;

      if (rms >= speechThreshold) {
        this.hangoverFrames = 7; // Keep ~450ms tail open so soft word endings never clip
      } else if (this.hangoverFrames > 0) {
        this.hangoverFrames -= 1;
      }

      // Gate out steady ambient background noise when caller is not actively speaking
      const payload = this.hangoverFrames > 0 ? pcm16k : silentFrame;
      const b64 = float32ToBase64Pcm16(payload);
      onPcmChunk(b64);
    };
  }

  getInputLevel(): number {
    if (!this.analyser || !this.timeBuf) return 0;
    this.analyser.getByteTimeDomainData(this.timeBuf);
    let sumSq = 0;
    for (let i = 0; i < this.timeBuf.length; i += 1) {
      const v = (this.timeBuf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeBuf.length);
    // Subtract ambient noise floor so background chatter doesn't animate falsely
    const speechAboveNoise = Math.max(0, rms - this.noiseFloorRms * 1.15);
    return Math.min(1, speechAboveNoise * 5.2);
  }

  fillFrequencyBins(target: Uint8Array): boolean {
    if (!this.analyser || !this.freqBuf) return false;
    this.analyser.getByteFrequencyData(this.freqBuf);
    const len = Math.min(target.length, this.freqBuf.length);
    const floorGate = this.backgroundNoisy ? 42 : 16;
    for (let i = 0; i < len; i += 1) {
      target[i] = Math.max(0, this.freqBuf[i] - floorGate);
    }
    return true;
  }

  playPcm24kChunk(base64Pcm: string): void {
    const outCtx = this.ensureOutputGraph();
    const samples = base64Pcm16ToFloat32(base64Pcm);
    if (samples.length === 0 || !this.outputHighPass) return;

    const buffer = outCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const src = outCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.outputHighPass);

    const now = outCtx.currentTime;
    // 22ms jitter cushion keeps chunk transitions gapless with near-instant start
    const startAt = this.nextStartTime <= now + 0.004 ? now + 0.022 : this.nextStartTime;
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.push(src);
    src.onended = () => {
      this.activeSources = this.activeSources.filter((item) => item !== src);
      if (this.activeSources.length === 0) {
        this.onDrainCallback?.();
      }
    };
  }

  interruptOutput(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped source
      }
    }
    this.activeSources = [];
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
  }

  stopAll(): void {
    this.onDrainCallback = null;
    this.interruptOutput();
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.muteSink) {
      this.muteSink.disconnect();
      this.muteSink = null;
    }
    if (this.micLowPass) {
      this.micLowPass.disconnect();
      this.micLowPass = null;
    }
    if (this.micHighPass) {
      this.micHighPass.disconnect();
      this.micHighPass = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.outputHighPass) {
      this.outputHighPass.disconnect();
      this.outputHighPass = null;
    }
    if (this.outputPresence) {
      this.outputPresence.disconnect();
      this.outputPresence = null;
    }
    if (this.outputPreGain) {
      this.outputPreGain.disconnect();
      this.outputPreGain = null;
    }
    if (this.compressor) {
      this.compressor.disconnect();
      this.compressor = null;
    }
    if (this.outputMakeupGain) {
      this.outputMakeupGain.disconnect();
      this.outputMakeupGain = null;
    }
    if (this.limiter) {
      this.limiter.disconnect();
      this.limiter = null;
    }
    this.freqBuf = null;
    this.timeBuf = null;
    this.backgroundNoisy = false;
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }
  }
}

export class MicLevelMonitor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private highPass: BiquadFilterNode | null = null;
  private lowPass: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private noiseFloor = 0.009;
  private backgroundNoisy = false;

  isBackgroundNoisy(): boolean {
    return this.backgroundNoisy;
  }

  async start(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    this.stop();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        this.stop();
        return false;
      }
      this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.source = this.ctx.createMediaStreamSource(this.stream);

      this.highPass = this.ctx.createBiquadFilter();
      this.highPass.type = 'highpass';
      this.highPass.frequency.value = 110;
      this.highPass.Q.value = 0.707;

      this.lowPass = this.ctx.createBiquadFilter();
      this.lowPass.type = 'lowpass';
      this.lowPass.frequency.value = 6800;
      this.lowPass.Q.value = 0.707;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.timeBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
      // Connect source -> voice bandpass -> analyser only (never to destination to prevent audio echo)
      this.source.connect(this.highPass);
      this.highPass.connect(this.lowPass);
      this.lowPass.connect(this.analyser);
      this.noiseFloor = 0.009;
      this.backgroundNoisy = false;
      return true;
    } catch {
      this.stop();
      return false;
    }
  }

  getInputLevel(): number {
    if (!this.analyser || !this.timeBuf) return 0;
    this.analyser.getByteTimeDomainData(this.timeBuf);
    let sumSq = 0;
    for (let i = 0; i < this.timeBuf.length; i += 1) {
      const v = (this.timeBuf[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.timeBuf.length);
    const gate = Math.max(0.014, this.noiseFloor * 2.1);
    if (rms < gate) {
      this.noiseFloor = this.noiseFloor * 0.94 + rms * 0.06;
      this.noiseFloor = Math.max(0.004, Math.min(0.075, this.noiseFloor));
    }
    this.backgroundNoisy = this.noiseFloor > 0.022;
    const aboveFloor = Math.max(0, rms - this.noiseFloor * 1.15);
    return Math.min(1, aboveFloor * 5.2);
  }

  fillFrequencyBins(target: Uint8Array): boolean {
    if (!this.analyser || !this.freqBuf) return false;
    this.analyser.getByteFrequencyData(this.freqBuf);
    const len = Math.min(target.length, this.freqBuf.length);
    const floorGate = this.backgroundNoisy ? 42 : 16;
    for (let i = 0; i < len; i += 1) {
      target[i] = Math.max(0, this.freqBuf[i] - floorGate);
    }
    return true;
  }

  stop(): void {
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.lowPass) {
      this.lowPass.disconnect();
      this.lowPass = null;
    }
    if (this.highPass) {
      this.highPass.disconnect();
      this.highPass = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    this.freqBuf = null;
    this.timeBuf = null;
    this.backgroundNoisy = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
