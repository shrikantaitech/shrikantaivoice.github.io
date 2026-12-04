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

  // Adaptive ambient noise estimator, speech gate, and echo-suppression guard
  private noiseFloorRms = 0.004;
  private minVadThreshold = 0.005;
  private hangoverFrames = 0;
  private echoConfirmCount = 0;
  private playbackEndedAt = 0;
  private backgroundNoisy = false;

  setOnPlaybackDrain(cb: (() => void) | null): void {
    this.onDrainCallback = cb;
  }

  setVadThreshold(threshold: number): void {
    if (!Number.isFinite(threshold)) return;
    this.minVadThreshold = Math.max(0.002, Math.min(0.03, threshold));
  }

  isPlayingOutput(): boolean {
    return this.activeSources.length > 0;
  }

  isBackgroundNoisy(): boolean {
    return this.backgroundNoisy;
  }

  unlockOutput(): void {
    const ctx = this.ensureOutputGraph();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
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
      // Crystal-clear broadcast vocal chain: clean low-cut -> 2.8kHz consonant articulation -> transparent leveling -> clean headroom limiter (no harsh overdrive)
      this.outputHighPass = this.outputCtx.createBiquadFilter();
      this.outputHighPass.type = 'highpass';
      this.outputHighPass.frequency.value = 85;
      this.outputHighPass.Q.value = 0.707;

      this.outputPresence = this.outputCtx.createBiquadFilter();
      this.outputPresence.type = 'peaking';
      this.outputPresence.frequency.value = 2800;
      this.outputPresence.Q.value = 0.9;
      this.outputPresence.gain.value = 3.2;

      this.outputPreGain = this.outputCtx.createGain();
      this.outputPreGain.gain.value = 1.55;

      this.compressor = this.outputCtx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 10;
      this.compressor.ratio.value = 3.0;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.16;

      this.outputMakeupGain = this.outputCtx.createGain();
      this.outputMakeupGain.gain.value = 1.28;

      this.limiter = this.outputCtx.createDynamicsCompressor();
      this.limiter.threshold.value = -1.0;
      this.limiter.knee.value = 2;
      this.limiter.ratio.value = 12;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.06;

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

  async startMic(onPcmChunk: (base64Pcm16k: string) => void, initialVadThreshold?: number): Promise<void> {
    if (typeof initialVadThreshold === 'number') {
      this.setVadThreshold(initialVadThreshold);
    }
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

    this.noiseFloorRms = 0.004;
    this.hangoverFrames = 0;
    this.echoConfirmCount = 0;
    this.backgroundNoisy = false;

    const actualRate = this.inputCtx.sampleRate;
    const dampedFrame = new Float32Array(1024);

    this.processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      const outBuf = event.outputBuffer.getChannelData(0);
      outBuf.fill(0);

      const pcm16k = actualRate === 16000 ? channel : downsampleFloat32(channel, actualRate, 16000);
      const rms = computeRms(pcm16k);

      // Adaptive noise-floor tracker: only learns when speaker is idle and RMS is below speech threshold
      const echoActive = this.activeSources.length > 0 || performance.now() - this.playbackEndedAt < 280;
      const speechThreshold = Math.max(this.minVadThreshold, this.noiseFloorRms * 1.75);
      if (!echoActive && rms < speechThreshold) {
        this.noiseFloorRms = this.noiseFloorRms * 0.94 + rms * 0.06;
        this.noiseFloorRms = Math.max(0.0015, Math.min(0.055, this.noiseFloorRms));
      }
      this.backgroundNoisy = this.noiseFloorRms > 0.014;

      // Require stronger signal + 2 consecutive frames during playback so speaker output never cuts itself off
      const effectiveThreshold = echoActive ? Math.max(0.055, speechThreshold * 3.0) : speechThreshold;
      if (rms >= effectiveThreshold) {
        if (!echoActive || ++this.echoConfirmCount >= 2) {
          this.hangoverFrames = 12; // ~770ms tail so soft syllables never clip
        }
      } else {
        this.echoConfirmCount = 0;
        if (this.hangoverFrames > 0) {
          this.hangoverFrames -= 1;
        }
      }

      let payload: Float32Array;
      if (this.hangoverFrames > 0) {
        payload = pcm16k;
      } else if (echoActive) {
        dampedFrame.fill(0);
        payload = dampedFrame;
      } else {
        // Soft -15dB attenuation preserves quiet speech detection while suppressing steady background noise
        for (let i = 0; i < pcm16k.length && i < dampedFrame.length; i += 1) {
          dampedFrame[i] = pcm16k[i] * 0.18;
        }
        payload = dampedFrame;
      }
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
    const speechAboveNoise = Math.max(0, rms - this.noiseFloorRms * 1.1);
    return Math.min(1, speechAboveNoise * 8.5);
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
    // 32ms initial jitter cushion keeps start snappy while smoothing chunk boundaries
    const startAt =
      this.activeSources.length === 0 || this.nextStartTime <= now + 0.006
        ? now + 0.032
        : this.nextStartTime;
    src.start(startAt);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.push(src);
    src.onended = () => {
      this.activeSources = this.activeSources.filter((item) => item !== src);
      if (this.activeSources.length === 0) {
        this.playbackEndedAt = performance.now();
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
    this.playbackEndedAt = performance.now();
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

export function encodeFloat32ChunksToWavBase64(chunks: Float32Array[], sampleRate = 16000): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  const dataBytes = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const SLICE = 8192;
  for (let i = 0; i < bytes.byteLength; i += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.byteLength, i + SLICE)));
  }
  return btoa(binary);
}

/**
 * Adaptive VAD utterance recorder with bandpass noise filtering & 250ms pre-roll
 * so natural spoken English, Hindi, or Marathi turns can be transcribed cleanly by Sarvam STT.
 */
export class MicUtteranceCapturer {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private highPass: BiquadFilterNode | null = null;
  private lowPass: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private muteSink: GainNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private noiseFloor = 0.004;
  private minVadThreshold = 0.005;
  private backgroundNoisy = false;

  setVadThreshold(threshold: number): void {
    if (!Number.isFinite(threshold)) return;
    this.minVadThreshold = Math.max(0.002, Math.min(0.03, threshold));
  }

  isBackgroundNoisy(): boolean {
    return this.backgroundNoisy;
  }

  async start(callbacks: {
    vadThreshold?: number;
    onSpeechStart?: () => void;
    onUtteranceWav: (base64Wav: string) => void;
  }): Promise<boolean> {
    if (typeof callbacks.vadThreshold === 'number') {
      this.setVadThreshold(callbacks.vadThreshold);
    }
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
      try {
        this.ctx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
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

      this.processor = this.ctx.createScriptProcessor(1024, 1, 1);
      this.muteSink = this.ctx.createGain();
      this.muteSink.gain.value = 0;

      this.source.connect(this.highPass);
      this.highPass.connect(this.lowPass);
      this.lowPass.connect(this.analyser);
      this.analyser.connect(this.processor);
      this.processor.connect(this.muteSink);
      this.muteSink.connect(this.ctx.destination);

      this.noiseFloor = 0.004;
      this.backgroundNoisy = false;

      const actualRate = this.ctx.sampleRate;
      const preRoll: Float32Array[] = [];
      let recording: Float32Array[] = [];
      let speaking = false;
      let triggerFrames = 0;
      let silenceFrames = 0;
      let emitted = false;

      this.processor.onaudioprocess = (event) => {
        if (emitted) return;
        const raw = event.inputBuffer.getChannelData(0);
        event.outputBuffer.getChannelData(0).fill(0);
        const pcm16k = actualRate === 16000 ? new Float32Array(raw) : downsampleFloat32(raw, actualRate, 16000);
        const rms = computeRms(pcm16k);

        const gate = Math.max(this.minVadThreshold, this.noiseFloor * 1.75);
        if (!speaking && rms < gate) {
          this.noiseFloor = this.noiseFloor * 0.94 + rms * 0.06;
          this.noiseFloor = Math.max(0.0015, Math.min(0.055, this.noiseFloor));
        }
        this.backgroundNoisy = this.noiseFloor > 0.014;

        if (!speaking) {
          preRoll.push(pcm16k);
          if (preRoll.length > 4) preRoll.shift();

          const requiredFrames = this.minVadThreshold >= 0.012 ? 2 : 1;
          if (rms >= gate) {
            triggerFrames += 1;
            if (triggerFrames >= requiredFrames) {
              speaking = true;
              triggerFrames = 0;
              silenceFrames = 0;
              recording = [...preRoll];
              callbacks.onSpeechStart?.();
            }
          } else {
            triggerFrames = 0;
          }
        } else {
          recording.push(pcm16k);
          if (rms >= gate * 0.78) {
            silenceFrames = 0;
          } else {
            silenceFrames += 1;
          }

          // Snappy ~512ms end-of-speech pause (8 frames @ 64ms) after substantive speech, or 640ms (10 frames) for brief phrases
          const pauseLimit = recording.length >= 12 ? 8 : 10;
          if (silenceFrames >= pauseLimit || recording.length >= 165) {
            // Ignore brief mic clicks (< 400ms) and continue listening smoothly
            if (recording.length < 6) {
              speaking = false;
              silenceFrames = 0;
              recording = [];
              return;
            }
            emitted = true;
            const wavB64 = encodeFloat32ChunksToWavBase64(recording, 16000);
            callbacks.onUtteranceWav(wavB64);
          }
        }
      };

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
    const aboveFloor = Math.max(0, rms - this.noiseFloor * 1.1);
    return Math.min(1, aboveFloor * 8.5);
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
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.muteSink) {
      this.muteSink.disconnect();
      this.muteSink = null;
    }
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
