/**
 * Sequential native audio queue player for WeChat Mini Program:
 * - Saves incoming ArrayBuffer MP3 chunks to temp files
 * - Plays back-to-back seamlessly with volume & playbackRate support
 * - Retains last reply files for instant 1.0x / 0.8x local replay (0 TTS cost)
 */
class MiniAudioPlayer {
  constructor(onPlayingChange) {
    this.fs = wx.getFileSystemManager()
    this.ctx = wx.createInnerAudioContext()
    this.onPlayingChange = onPlayingChange
    this.queue = []
    this.lastReplyFiles = []
    this.isPlaying = false
    this.volume = 1.0
    this.defaultRate = 1.0
    this.currentRate = 1.0
    this.seq = 0

    this.ctx.onEnded(() => {
      this._playNext()
    })
    this.ctx.onError(() => {
      this._playNext()
    })
  }

  setPrefs(volume, playbackRate) {
    this.volume = typeof volume === 'number' ? volume : 1.0
    this.defaultRate = playbackRate || 1.0
    this.ctx.volume = this.volume
  }

  beginNewReply() {
    this.stop()
    this._cleanupFiles(this.lastReplyFiles)
    this.lastReplyFiles = []
  }

  hasLastReply() {
    return this.lastReplyFiles.length > 0
  }

  enqueueArrayBuffer(arrayBuffer) {
    this.seq += 1
    const filePath = `${wx.env.USER_DATA_PATH}/bf_${Date.now()}_${this.seq}.mp3`
    try {
      this.fs.writeFileSync(filePath, arrayBuffer, 'binary')
      this.lastReplyFiles.push(filePath)
      this.queue.push(filePath)
      if (!this.isPlaying) {
        this.currentRate = this.defaultRate
        this._playNext()
      }
    } catch (e) {
      // ignore write error
    }
  }

  playSingleFile(filePath) {
    this.stop()
    this.lastReplyFiles = [filePath]
    this.queue = [filePath]
    this.currentRate = this.defaultRate
    this._playNext()
  }

  replayLast(rate) {
    if (!this.lastReplyFiles.length) return false
    this.stop()
    this.queue = [...this.lastReplyFiles]
    this.currentRate = rate || this.defaultRate
    this._playNext()
    return true
  }

  _playNext() {
    if (!this.queue.length) {
      if (this.isPlaying) {
        this.isPlaying = false
        if (this.onPlayingChange) this.onPlayingChange(false)
      }
      return
    }
    const nextPath = this.queue.shift()
    if (!this.isPlaying) {
      this.isPlaying = true
      if (this.onPlayingChange) this.onPlayingChange(true)
    }
    this.ctx.volume = this.volume
    this.ctx.playbackRate = this.currentRate
    this.ctx.src = nextPath
    this.ctx.play()
  }

  stop() {
    this.queue = []
    try {
      this.ctx.stop()
    } catch (e) {}
    if (this.isPlaying) {
      this.isPlaying = false
      if (this.onPlayingChange) this.onPlayingChange(false)
    }
  }

  _cleanupFiles(files) {
    for (const f of files) {
      if (f && f.startsWith(wx.env.USER_DATA_PATH)) {
        try {
          this.fs.unlinkSync(f)
        } catch (e) {}
      }
    }
  }

  dispose() {
    this.stop()
    this._cleanupFiles(this.lastReplyFiles)
    this.lastReplyFiles = []
    try {
      this.ctx.destroy()
    } catch (e) {}
  }
}

module.exports = { MiniAudioPlayer }
