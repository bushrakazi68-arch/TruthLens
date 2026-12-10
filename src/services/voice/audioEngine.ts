/**
 * Real-time Web Audio capture (16 kHz mono PCM16) and playback (24 kHz mono PCM16)
 * for Gemini Live bidirectional audio streaming with interruption support.
 */

const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

const WORKLET_SOURCE = `
class TruthLensMicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('truthlens-mic-processor', TruthLensMicProcessor);
`;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function downsampleAndEncodePcm16(samples: Float32Array, sourceRate: number): ArrayBuffer {
  const ratio = sourceRate / INPUT_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const buffer = new ArrayBuffer(outLength * 2);
  const view = new DataView(buffer);

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count++;
    }
    const sample = count > 0 ? sum / count : samples[start] || 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buffer;
}

export class VoiceAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private outputGain: GainNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private workletBlobUrl: string | null = null;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlaybackTime = 0;
  private muted = false;
  private paused = false;
  private onPcmChunk: ((base64Pcm: string, level: number) => void) | null = null;
  private onOutputLevel: ((level: number) => void) | null = null;
  private onSpeakingEnded: (() => void) | null = null;
  private meterRaf: number | null = null;
  private pendingFrames: Float32Array[] = [];
  private pendingSampleCount = 0;
  private lastInputMeterAt = 0;
  private lastOutputMeterAt = 0;

  public async startCapture(handlers: {
    onPcmChunk: (base64Pcm: string, level: number) => void;
    onOutputLevel?: (level: number) => void;
    onSpeakingEnded?: () => void;
  }): Promise<void> {
    this.onPcmChunk = handlers.onPcmChunk;
    this.onOutputLevel = handlers.onOutputLevel || null;
    this.onSpeakingEnded = handlers.onSpeakingEnded || null;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    this.inputCtx = new AudioCtx({ latencyHint: 'interactive' });
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    this.outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE, latencyHint: 'interactive' });
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }

    this.outputGain = this.outputCtx.createGain();
    this.outputAnalyser = this.outputCtx.createAnalyser();
    this.outputAnalyser.fftSize = 128;
    this.outputGain.connect(this.outputAnalyser);
    this.outputAnalyser.connect(this.outputCtx.destination);

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.micStream);

    const flushThreshold = Math.max(768, Math.round(this.inputCtx.sampleRate * 0.032)); // ~32ms low-latency chunks

    const handleFrame = (samples: Float32Array) => {
      if (this.muted || this.paused || !this.inputCtx || !this.onPcmChunk) return;
      this.pendingFrames.push(samples);
      this.pendingSampleCount += samples.length;
      if (this.pendingSampleCount < flushThreshold) return;

      const merged = new Float32Array(this.pendingSampleCount);
      let offset = 0;
      for (const f of this.pendingFrames) {
        merged.set(f, offset);
        offset += f.length;
      }
      this.pendingFrames = [];
      this.pendingSampleCount = 0;

      let sq = 0;
      for (let i = 0; i < merged.length; i++) {
        sq += merged[i] * merged[i];
      }
      const rmsVal = Math.min(1, Math.sqrt(sq / merged.length) * 4.5);
      const nowMs = performance.now();
      const emitMeter = nowMs - this.lastInputMeterAt >= 65 || rmsVal >= 0.035;
      if (emitMeter) {
        this.lastInputMeterAt = nowMs;
      }
      const pcm = downsampleAndEncodePcm16(merged, this.inputCtx.sampleRate);
      this.onPcmChunk(arrayBufferToBase64(pcm), emitMeter ? rmsVal : -1);
    };

    if (this.inputCtx.audioWorklet) {
      const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
      this.workletBlobUrl = URL.createObjectURL(blob);
      await this.inputCtx.audioWorklet.addModule(this.workletBlobUrl);
      this.workletNode = new AudioWorkletNode(this.inputCtx, 'truthlens-mic-processor');
      this.workletNode.port.onmessage = (evt) => {
        if (evt.data instanceof Float32Array) {
          handleFrame(evt.data);
        }
      };
      this.sourceNode.connect(this.workletNode);
      const silentGain = this.inputCtx.createGain();
      silentGain.gain.value = 0;
      this.workletNode.connect(silentGain);
      silentGain.connect(this.inputCtx.destination);
    } else {
      // Fallback for older WebViews without AudioWorklet
      this.scriptNode = this.inputCtx.createScriptProcessor(2048, 1, 1);
      this.scriptNode.onaudioprocess = (e) => {
        handleFrame(e.inputBuffer.getChannelData(0));
      };
      this.sourceNode.connect(this.scriptNode);
      const silentGain = this.inputCtx.createGain();
      silentGain.gain.value = 0;
      this.scriptNode.connect(silentGain);
      silentGain.connect(this.inputCtx.destination);
    }

    this.startOutputMeter();
  }

  private startOutputMeter(): void {
    if (!this.outputAnalyser) return;
    const data = new Uint8Array(this.outputAnalyser.frequencyBinCount);
    const tick = () => {
      if (!this.outputAnalyser) return;
      const nowMs = performance.now();
      if (nowMs - this.lastOutputMeterAt >= 65) {
        this.lastOutputMeterAt = nowMs;
        if (this.activeSources.size > 0 && this.onOutputLevel) {
          this.outputAnalyser.getByteTimeDomainData(data);
          let sq = 0;
          for (let i = 0; i < data.length; i++) {
            const norm = (data[i] - 128) / 128;
            sq += norm * norm;
          }
          const rms = Math.min(1, Math.sqrt(sq / data.length) * 3.8);
          this.onOutputLevel(rms);
        } else if (this.onOutputLevel) {
          this.onOutputLevel(0);
        }
      }
      this.meterRaf = requestAnimationFrame(tick);
    };
    this.meterRaf = requestAnimationFrame(tick);
  }

  public enqueuePcm24k(base64Pcm: string, mimeType?: string): void {
    if (!this.outputCtx || !this.outputGain || !base64Pcm) return;
    if (this.outputCtx.state === 'suspended') {
      this.outputCtx.resume().catch(() => {});
    }

    let rate = OUTPUT_SAMPLE_RATE;
    const rateMatch = mimeType?.match(/rate=(\d+)/i);
    if (rateMatch) {
      const parsed = Number(rateMatch[1]);
      if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 48000) {
        rate = parsed;
      }
    }

    const bytes = base64ToUint8Array(base64Pcm);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount <= 0) return;

    const floatData = new Float32Array(sampleCount);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < sampleCount; i++) {
      floatData[i] = view.getInt16(i * 2, true) / 32768;
    }

    const audioBuffer = this.outputCtx.createBuffer(1, sampleCount, rate);
    audioBuffer.copyToChannel(floatData, 0);

    const src = this.outputCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(this.outputGain);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlaybackTime);
    this.nextPlaybackTime = startAt + audioBuffer.duration;

    this.activeSources.add(src);
    src.onended = () => {
      this.activeSources.delete(src);
      if (this.activeSources.size === 0 && this.onSpeakingEnded) {
        this.onSpeakingEnded();
      }
    };
    src.start(startAt);
  }

  public stopPlayback(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextPlaybackTime = this.outputCtx.currentTime;
    }
    if (this.onOutputLevel) {
      this.onOutputLevel(0);
    }
  }

  public isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.pendingFrames = [];
    this.pendingSampleCount = 0;
    if (this.micStream) {
      for (const track of this.micStream.getAudioTracks()) {
        track.enabled = !m && !this.paused;
      }
    }
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    this.pendingFrames = [];
    this.pendingSampleCount = 0;
    if (p) {
      this.stopPlayback();
    }
    if (this.micStream) {
      for (const track of this.micStream.getAudioTracks()) {
        track.enabled = !p && !this.muted;
      }
    }
  }

  public async dispose(): Promise<void> {
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    this.stopPlayback();
    this.onPcmChunk = null;
    this.onOutputLevel = null;
    this.onSpeakingEnded = null;

    if (this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch {}
      this.workletNode = null;
    }
    if (this.scriptNode) {
      try {
        this.scriptNode.disconnect();
      } catch {}
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }
    if (this.workletBlobUrl) {
      URL.revokeObjectURL(this.workletBlobUrl);
      this.workletBlobUrl = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this.micStream = null;
    }
    if (this.inputCtx) {
      try {
        await this.inputCtx.close();
      } catch {}
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      try {
        await this.outputCtx.close();
      } catch {}
      this.outputCtx = null;
    }
    this.outputGain = null;
    this.outputAnalyser = null;
    this.muted = false;
    this.paused = false;
  }
}
