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

export class VoiceAudioPipeline {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private outputGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private muteSink: GainNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;
  private nextStartTime = 0;
  private activeSources: AudioBufferSourceNode[] = [];
  private onDrainCallback: (() => void) | null = null;

  setOnPlaybackDrain(cb: (() => void) | null): void {
    this.onDrainCallback = cb;
  }

  isPlayingOutput(): boolean {
    return this.activeSources.length > 0;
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
    if (!this.outputGain || !this.compressor) {
      this.outputGain = this.outputCtx.createGain();
      this.outputGain.gain.value = 1.55;

      this.compressor = this.outputCtx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.18;

      this.outputGain.connect(this.compressor);
      this.compressor.connect(this.outputCtx.destination);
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
    this.analyser = this.inputCtx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.72;
    this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    this.timeBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));

    // 2048 samples @ 16kHz = ~128ms frame window for crisp sub-200ms streaming
    this.processor = this.inputCtx.createScriptProcessor(2048, 1, 1);
    this.muteSink = this.inputCtx.createGain();
    this.muteSink.gain.value = 0;

    this.sourceNode.connect(this.analyser);
    this.analyser.connect(this.processor);
    // Zero-gain sink keeps ScriptProcessor active without looping mic audio into speakers
    this.processor.connect(this.muteSink);
    this.muteSink.connect(this.inputCtx.destination);

    const actualRate = this.inputCtx.sampleRate;
    this.processor.onaudioprocess = (event) => {
      const channel = event.inputBuffer.getChannelData(0);
      const outBuf = event.outputBuffer.getChannelData(0);
      outBuf.fill(0);
      const pcm16k = actualRate === 16000 ? channel : downsampleFloat32(channel, actualRate, 16000);
      const b64 = float32ToBase64Pcm16(pcm16k);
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
    return Math.min(1, rms * 4.5);
  }

  fillFrequencyBins(target: Uint8Array): boolean {
    if (!this.analyser || !this.freqBuf) return false;
    this.analyser.getByteFrequencyData(this.freqBuf);
    const len = Math.min(target.length, this.freqBuf.length);
    for (let i = 0; i < len; i += 1) {
      target[i] = this.freqBuf[i];
    }
    return true;
  }

  playPcm24kChunk(base64Pcm: string): void {
    const outCtx = this.ensureOutputGraph();
    const samples = base64Pcm16ToFloat32(base64Pcm);
    if (samples.length === 0 || !this.outputGain) return;

    const buffer = outCtx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const src = outCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.outputGain);

    const now = outCtx.currentTime;
    // 45ms jitter cushion prevents network packet gaps/crackles while staying ultra-responsive
    const startAt = this.nextStartTime <= now + 0.005 ? now + 0.045 : this.nextStartTime;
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
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.outputGain) {
      this.outputGain.disconnect();
      this.outputGain = null;
    }
    if (this.compressor) {
      this.compressor.disconnect();
      this.compressor = null;
    }
    this.freqBuf = null;
    this.timeBuf = null;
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
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private timeBuf: Uint8Array<ArrayBuffer> | null = null;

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
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqBuf = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      this.timeBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
      // Connect source -> analyser only (never to destination to prevent audio echo)
      this.source.connect(this.analyser);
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
    return Math.min(1, rms * 4.5);
  }

  fillFrequencyBins(target: Uint8Array): boolean {
    if (!this.analyser || !this.freqBuf) return false;
    this.analyser.getByteFrequencyData(this.freqBuf);
    const len = Math.min(target.length, this.freqBuf.length);
    for (let i = 0; i < len; i += 1) {
      target[i] = this.freqBuf[i];
    }
    return true;
  }

  stop(): void {
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }
    this.freqBuf = null;
    this.timeBuf = null;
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
