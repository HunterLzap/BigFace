/**
 * Seamless Web Audio queue player engineered for iOS Safari & Android Chrome:
 * - Unlocks AudioContext synchronously inside user gesture
 * - Real-time volume control via GainNode & user speech rate control
 * - Schedules sentence AudioBuffers back-to-back with 0ms gap
 * - Caches last full assistant reply buffers for instant 1.0x / 0.8x local replay (0 TTS cost)
 */
export class SeamlessAudioPlayer {
  private ctx: AudioContext | null = null
  private gainNode: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private dataArray: Uint8Array<ArrayBuffer> | null = null
  private activeSources: AudioBufferSourceNode[] = []
  private lastReplyBuffers: AudioBuffer[] = []
  private nextStartTime = 0
  private playingCount = 0
  private volume = 1.0
  private defaultRate = 1.0
  private onPlayingChange?: (playing: boolean) => void

  constructor(onPlayingChange?: (playing: boolean) => void) {
    this.onPlayingChange = onPlayingChange
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new AudioCtx()
      this.gainNode = this.ctx.createGain()
      this.gainNode.gain.value = this.volume
      this.analyser = this.ctx.createAnalyser()
      this.analyser.fftSize = 256
      this.gainNode.connect(this.analyser)
      this.analyser.connect(this.ctx.destination)
      this.dataArray = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount))
    }
    return this.ctx
  }

  public setOnPlayingChange(cb?: (playing: boolean) => void): void {
    this.onPlayingChange = cb
  }

  public isPlaying(): boolean {
    return this.playingCount > 0
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol))
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(this.volume, this.ctx.currentTime)
    }
  }

  public setDefaultRate(rate: number): void {
    this.defaultRate = Math.max(0.6, Math.min(1.5, rate))
  }

  /** Call synchronously inside tap/click event handlers to satisfy iOS autoplay policy. */
  public unlock(): void {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {})
    }
    try {
      const silent = ctx.createBuffer(1, 1, 22050)
      const src = ctx.createBufferSource()
      src.buffer = silent
      src.connect(ctx.destination)
      src.start(0)
    } catch {
      // ignore
    }
  }

  public beginNewReply(): void {
    this.stop()
    this.lastReplyBuffers = []
  }

  public hasLastReply(): boolean {
    return this.lastReplyBuffers.length > 0
  }

  public async enqueueAudio(rawData: ArrayBuffer): Promise<void> {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {})
    }
    const copied = rawData.slice(0)
    const audioBuffer = await ctx.decodeAudioData(copied)
    this.lastReplyBuffers.push(audioBuffer)
    this.scheduleBuffer(audioBuffer, this.defaultRate)
  }

  public replayLast(rate?: number): boolean {
    if (this.lastReplyBuffers.length === 0) return false
    this.unlock()
    this.stop()
    const targetRate = rate ?? this.defaultRate
    for (const buf of this.lastReplyBuffers) {
      this.scheduleBuffer(buf, targetRate)
    }
    return true
  }

  private scheduleBuffer(buffer: AudioBuffer, rate: number): void {
    const ctx = this.ensureContext()
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    if (this.gainNode) {
      source.connect(this.gainNode)
    } else {
      source.connect(ctx.destination)
    }

    const startAt = Math.max(ctx.currentTime + 0.015, this.nextStartTime)
    this.nextStartTime = startAt + buffer.duration / rate
    this.activeSources.push(source)
    this.playingCount += 1
    if (this.playingCount === 1) {
      this.onPlayingChange?.(true)
    }

    source.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== source)
      this.playingCount = Math.max(0, this.playingCount - 1)
      if (this.playingCount === 0) {
        this.nextStartTime = 0
        this.onPlayingChange?.(false)
      }
    }

    source.start(startAt)
  }

  public stop(): void {
    for (const src of this.activeSources) {
      try {
        src.onended = null
        src.stop()
      } catch {
        // ignore
      }
    }
    this.activeSources = []
    this.nextStartTime = 0
    if (this.playingCount > 0) {
      this.playingCount = 0
      this.onPlayingChange?.(false)
    }
  }

  public getLevel(): number {
    if (!this.analyser || !this.dataArray || this.playingCount === 0) return 0
    this.analyser.getByteTimeDomainData(this.dataArray)
    let sum = 0
    for (let i = 0; i < this.dataArray.length; i++) {
      const v = (this.dataArray[i] - 128) / 128
      sum += v * v
    }
    return Math.min(1, Math.sqrt(sum / this.dataArray.length) * 3.5)
  }

  public dispose(): void {
    this.stop()
    if (this.ctx) {
      this.ctx.close().catch(() => {})
      this.ctx = null
    }
  }
}
