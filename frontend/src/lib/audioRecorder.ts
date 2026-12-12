/**
 * Cross-platform mobile microphone recorder (iOS Safari mp4 + Android Chrome webm/opus)
 * with < 400ms accidental-tap guard and real-time volume meter.
 */
export interface RecordedAudio {
  blob: Blob
  mimeType: string
  durationMs: number
}

function pickSupportedMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
      return type
    }
  }
  return ''
}

export class VoiceRecorder {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private chunks: Blob[] = []
  private startedAt = 0
  private mimeType = ''
  private audioCtx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private dataArray: Uint8Array<ArrayBuffer> | null = null

  public async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持麦克风，请使用 HTTPS 打开')
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })

    // Setup real-time volume meter for BreathingOrb
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.audioCtx = new AudioCtx()
    const source = this.audioCtx.createMediaStreamSource(this.stream)
    this.analyser = this.audioCtx.createAnalyser()
    this.analyser.fftSize = 256
    source.connect(this.analyser)
    this.dataArray = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount))

    this.mimeType = pickSupportedMimeType()
    this.chunks = []
    this.recorder = this.mimeType
      ? new MediaRecorder(this.stream, { mimeType: this.mimeType })
      : new MediaRecorder(this.stream)

    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data)
      }
    }

    this.startedAt = performance.now()
    this.recorder.start(100)
  }

  public getLevel(): number {
    if (!this.analyser || !this.dataArray) return 0
    this.analyser.getByteTimeDomainData(this.dataArray)
    let sum = 0
    for (let i = 0; i < this.dataArray.length; i++) {
      const v = (this.dataArray[i] - 128) / 128
      sum += v * v
    }
    return Math.min(1, Math.sqrt(sum / this.dataArray.length) * 4.2)
  }

  public async stop(): Promise<RecordedAudio | null> {
    const rec = this.recorder
    if (!rec) return null

    const durationMs = performance.now() - this.startedAt
    const actualMime = rec.mimeType || this.mimeType || 'audio/webm'

    const blob = await new Promise<Blob>((resolve) => {
      rec.onstop = () => {
        resolve(new Blob(this.chunks, { type: actualMime }))
      }
      if (rec.state !== 'inactive') {
        rec.stop()
      } else {
        resolve(new Blob(this.chunks, { type: actualMime }))
      }
    })

    this.cleanup()
    if (durationMs < 400 || blob.size < 256) {
      return null
    }
    return { blob, mimeType: actualMime, durationMs }
  }

  public cancel(): void {
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.onstop = null
      this.recorder.stop()
    }
    this.cleanup()
  }

  private cleanup(): void {
    this.recorder = null
    this.chunks = []
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop())
      this.stream = null
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {})
      this.audioCtx = null
    }
    this.analyser = null
    this.dataArray = null
  }
}
