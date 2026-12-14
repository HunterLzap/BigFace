const { WS_BASE } = require('../../config')
const api = require('../../utils/api')
const { MiniAudioPlayer } = require('../../utils/audioPlayer')

function formatDuration(sec) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

Page({
  data: {
    sessionId: '',
    title: '新对话',
    level: 1,
    isExam: false,
    phase: 'thinking',
    connected: false,
    durationText: '00:00',
    replayHint: '',
    errorMsg: '',
    showSubtitle: false,
    lastTurnIndex: null,
    lastSentence: '',
    translationZh: '',
    translating: false,
    showHints: false,
    hints: [],
    loadingHints: false,
  },

  onLoad(options) {
    const prefs = api.loadPrefs()
    const isExam = options.mode === 'exam'
    this.prefs = prefs
    this.ended = false
    this.closedManually = false
    this.recordCancelled = false
    this.elapsed = 0

    this.setData({
      sessionId: options.session_id || '',
      title: decodeURIComponent(options.title || '新对话'),
      level: Number(options.level || 1),
      isExam,
      showSubtitle: Boolean(prefs.autoSubtitle && !isExam),
    })

    this.player = new MiniAudioPlayer((playing) => {
      if (playing) {
        if (this.data.phase !== 'recording') this.setData({ phase: 'speaking' })
      } else if (this.data.phase === 'speaking') {
        this.setData({ phase: 'idle' })
      }
    })
    this.player.setPrefs(prefs.volume, prefs.playbackRate)

    this.recorder = wx.getRecorderManager()
    this.recorder.onStop((res) => {
      if (this.recordCancelled) {
        this.recordCancelled = false
        return
      }
      if (!res.tempFilePath || res.duration < 400) {
        this.setData({ phase: 'idle' })
        return
      }
      this._sendRecordedFile(res.tempFilePath)
    })
    this.recorder.onError((err) => {
      this.setData({ errorMsg: err.errMsg || '录音失败', phase: 'idle' })
    })

    this.timerId = setInterval(() => {
      this.elapsed += 1
      this.setData({ durationText: formatDuration(this.elapsed) })
    }, 1000)

    this._connectSocket()
  },

  onUnload() {
    this.closedManually = true
    if (this.timerId) clearInterval(this.timerId)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.data.phase === 'recording') {
      this.recordCancelled = true
      try { this.recorder.stop() } catch (e) {}
    }
    if (this.player) this.player.dispose()
    if (this.socketTask && this.data.connected) {
      this.socketTask.close({ fail() {} })
    }
    this.socketTask = null
  },

  _connectSocket() {
    const params = []
    const token = api.getToken()
    if (token) params.push(`token=${encodeURIComponent(token)}`)
    if (this.prefs && this.prefs.voiceOverride) {
      params.push(`voice=${encodeURIComponent(this.prefs.voiceOverride)}`)
    }
    const query = params.length ? `?${params.join('&')}` : ''
    const url = `${WS_BASE}/ws/call/${this.data.sessionId}${query}`

    const task = wx.connectSocket({ url })
    this.socketTask = task

    task.onOpen(() => {
      this.setData({ connected: true })
    })

    task.onMessage((msg) => {
      if (msg.data instanceof ArrayBuffer) {
        this.setData({ phase: 'speaking' })
        this.player.enqueueArrayBuffer(msg.data)
        return
      }
      if (typeof msg.data === 'string') {
        let ev = null
        try { ev = JSON.parse(msg.data) } catch (e) { return }
        if (ev.type === 'state') {
          if (this.data.phase === 'recording') return
          if (ev.state === 'idle' && this.player.isPlaying) return
          this.setData({ phase: ev.state })
        } else if (ev.type === 'assistant_turn_start') {
          this.player.beginNewReply()
          this.setData({
            lastTurnIndex: ev.turn_index,
            lastSentence: ev.text || '',
            translationZh: '',
            showHints: false,
            hints: [],
            errorMsg: '',
          })
        } else if (ev.type === 'transcript_delta') {
          this.setData({ lastSentence: this.data.lastSentence + (ev.delta || '') })
        } else if (ev.type === 'turn_done') {
          const patch = {}
          if (ev.text) patch.lastSentence = ev.text
          if (ev.turn_index !== undefined && ev.turn_index !== null) patch.lastTurnIndex = ev.turn_index
          this.setData(patch)
        } else if (ev.type === 'session_meta') {
          if (ev.scenario_title) {
            this.setData({ title: ev.scenario_title })
          }
        } else if (ev.type === 'reconnected') {
          this.setData({
            lastSentence: ev.last_text || this.data.lastSentence,
            lastTurnIndex: ev.last_turn_index !== null ? ev.last_turn_index : this.data.lastTurnIndex,
          })
        } else if (ev.type === 'call_ended') {
          this._goReview()
        } else if (ev.type === 'error') {
          this.setData({ errorMsg: ev.message || '出错了', phase: 'idle' })
        }
      }
    })

    task.onClose(() => {
      this.socketTask = null
      this.setData({ connected: false })
      if (!this.closedManually) {
        this.reconnectTimer = setTimeout(() => this._connectSocket(), 1500)
      }
    })
    task.onError(() => {
      this.setData({ connected: false })
    })
  },

  _sendJson(obj) {
    if (this.socketTask && this.data.connected) {
      this.socketTask.send({ data: JSON.stringify(obj) })
    }
  },

  _sendRecordedFile(filePath) {
    this.setData({ phase: 'thinking' })
    const fs = wx.getFileSystemManager()
    fs.readFile({
      filePath,
      success: (res) => {
        if (!this.socketTask || !this.data.connected) {
          this.setData({ errorMsg: '连接已断开，正在重连', phase: 'idle' })
          return
        }
        this._sendJson({ type: 'audio_meta', mime_type: 'audio/mpeg' })
        this.socketTask.send({ data: res.data })
      },
      fail: () => {
        this.setData({ errorMsg: '读取录音失败', phase: 'idle' })
      },
    })
  },

  _flashHint(txt) {
    this.setData({ replayHint: txt })
    setTimeout(() => this.setData({ replayHint: '' }), 1200)
  },

  onTapReplay() {
    if (this.data.phase === 'recording' || this.data.phase === 'thinking') return
    if (this.player.replayLast()) {
      this.setData({ phase: 'speaking' })
      this._flashHint('重播')
    }
  },

  onSlowReplay() {
    if (this.data.phase === 'recording' || this.data.phase === 'thinking') return
    if (this.player.replayLast(0.8)) {
      this.setData({ phase: 'speaking' })
      this._flashHint('0.8x')
    }
  },

  _startActualRecord() {
    this.recordCancelled = false
    this.setData({ phase: 'recording', errorMsg: '' })
    this.recorder.start({
      duration: 60000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    })
  },

  onPrimaryPress() {
    this.setData({ errorMsg: '' })
    if (this.data.phase === 'recording') {
      this.recordCancelled = false
      this.recorder.stop()
      return
    }

    if (this.data.phase === 'speaking' || this.data.phase === 'thinking') {
      this.player.stop()
      this._sendJson({ type: 'interrupt' })
    }

    const patch = { translationZh: '', showHints: false }
    if (!this.prefs.autoSubtitle) patch.showSubtitle = false
    this.setData(patch)

    wx.getSetting({
      success: (res) => {
        const perm = res.authSetting['scope.record']
        if (perm === true) {
          this._startActualRecord()
        } else if (perm === false) {
          wx.showModal({
            title: '需要麦克风权限',
            content: '请在设置中开启麦克风权限后继续对话',
            confirmText: '去开启',
            success: (m) => {
              if (m.confirm) wx.openSetting({})
            },
          })
        } else {
          wx.authorize({
            scope: 'scope.record',
            success: () => this._startActualRecord(),
            fail: () => this.setData({ errorMsg: '请允许麦克风权限' }),
          })
        }
      },
      fail: () => this._startActualRecord(),
    })
  },

  onCancelRecord() {
    this.recordCancelled = true
    try { this.recorder.stop() } catch (e) {}
    this.setData({ phase: 'idle' })
  },

  toggleSubtitle() {
    if (this.data.isExam || !this.data.lastSentence) return
    this.setData({ showSubtitle: !this.data.showSubtitle })
  },

  async onTranslate() {
    if (this.data.isExam || this.data.lastTurnIndex === null || this.data.translating || this.data.translationZh) {
      return
    }
    this.setData({ translating: true })
    try {
      const res = await api.translateTurn(this.data.sessionId, this.data.lastTurnIndex)
      this.setData({ translationZh: res.translation_zh })
    } catch (err) {
      this.setData({ errorMsg: err.message || '翻译失败' })
    } finally {
      this.setData({ translating: false })
    }
  },

  async toggleHints() {
    if (this.data.isExam || this.data.lastTurnIndex === null) return
    if (this.data.showHints) {
      this.setData({ showHints: false })
      return
    }
    this.setData({ showHints: true })
    if (this.data.hints.length || this.data.loadingHints) return
    this.setData({ loadingHints: true })
    try {
      const res = await api.hintTurn(this.data.sessionId, this.data.lastTurnIndex)
      this.setData({ hints: res.hints || [] })
    } catch (err) {
      this.setData({ errorMsg: err.message || '提示失败', showHints: false })
    } finally {
      this.setData({ loadingHints: false })
    }
  },

  onSwitchTopic() {
    if (this.data.isExam) return
    this.player.stop()
    this.setData({
      showHints: false,
      hints: [],
      translationZh: '',
      phase: 'thinking',
    })
    this._sendJson({ type: 'switch_topic' })
  },

  onHangUp() {
    this.closedManually = true
    this.recordCancelled = true
    try { this.recorder.stop() } catch (e) {}
    this.player.stop()
    this._sendJson({ type: 'end_call' })
    this._goReview()
  },

  _goReview() {
    if (this.ended) return
    this.ended = true
    wx.redirectTo({ url: `/pages/review/review?session_id=${this.data.sessionId}` })
  },
})
