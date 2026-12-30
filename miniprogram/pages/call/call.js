const { authorizeRecording } = require('../../utils/privacy')
const { WS_BASE } = require('../../config')
const api = require('../../utils/api')
const { quotaState, watchRewardedAd } = require('../../utils/ad')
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
    userTranscript: '',
    budgetBlocked: false,
    showingLines: false,
    errorMsg: '',
    showSubtitle: false,
    lastTurnIndex: null,
    lastSentence: '',
    translationZh: '',
    translating: false,
    showHints: false,
    hints: [],
    loadingHints: false,
    ...quotaState(null),
    quotaOpen: false,
    watchingAd: false,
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
    this.recorder.onError(() => {
      this.setData({ errorMsg: '录音失败', phase: 'idle' })
    })

    this.timerId = setInterval(() => {
      this.elapsed += 1
      this.setData({ durationText: formatDuration(this.elapsed) })
    }, 1000)

    this._connectSocket()
  },

  onUnload() {
    clearTimeout(this.replayTimer)
    this.hintRequest = null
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

  _loginExpired() {
    if (this.closedManually) return
    this.closedManually = true
    this.ended = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    api.saveAuth('', '')
    wx.showToast({ title: '登录状态已失效，请重新登录', icon: 'none' })
    wx.reLaunch({ url: '/pages/home/home' })
  },

  _connectSocket() {
    if (this.closedManually) return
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
      if (this.data.budgetBlocked) return
      if (msg.data instanceof ArrayBuffer) {
        this.setData({ phase: 'speaking' })
        this.player.enqueueArrayBuffer(msg.data)
        return
      }
      if (typeof msg.data === 'string') {
        let ev = null
        try { ev = JSON.parse(msg.data) } catch (e) { return }
        if (ev.type === 'user_transcript') {
          this.setData({ userTranscript: ev.text || '' })
        } else if (ev.type === 'quota_exceeded') {
          if (this.data.phase === 'recording') this.onCancelRecord()
          this.setData({ ...quotaState(ev.quota), quotaOpen: true, phase: 'idle', errorMsg: '' })
        } else if (ev.type === 'state') {
          if (this.data.quotaOpen) return
          if (this.data.phase === 'recording') return
          if (ev.state === 'idle' && this.player.isPlaying) return
          this.setData({ phase: ev.state })
        } else if (ev.type === 'assistant_turn_start') {
          this.player.beginNewReply()
          this.hintRequest = null
          this.setData({
            userTranscript: '',
            loadingHints: false,
            showingLines: false,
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
          const key = ev.topic_id || ev.scenario_title || ''
          if (key !== this.topicKey) {
            this.topicKey = key
            this._resetHints()
          }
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
          if (ev.code === 'GLOBAL_BUDGET_EXCEEDED') {
            if (this.data.phase === 'recording') this.onCancelRecord()
            this._resetHints()
            this.setData({
              budgetBlocked: true, phase: 'idle', quotaOpen: false, userTranscript: '',
              errorMsg: ev.message || '今日对话服务已达上限，挂断后可查看复盘',
            })
            return
          }
          this.setData({ errorMsg: ev.message || '出错了', phase: 'idle' })
        }
      }
    })

    task.onClose((res) => {
      this.socketTask = null
      this.setData({ connected: false })
      if (this.closedManually || this.data.budgetBlocked) return
      const code = res && res.code
      if (code === 4401) return this._loginExpired()
      if (code === 4403 || code === 4404) {
        this.closedManually = true
        this.setData({ errorMsg: '会话已失效' })
        return
      }
      this.reconnectTimer = setTimeout(() => this._connectSocket(), 1500)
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
        if (this.data.quotaOpen || this.data.budgetBlocked) return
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
    clearTimeout(this.replayTimer)
    this.replayTimer = setTimeout(() => this.setData({ replayHint: '' }), 1200)
  },

  onTapReplay() {
    if (this.data.phase === 'recording' || this.data.phase === 'thinking') return
    if (this.player.replayLast()) {
      this.setData({ phase: 'speaking' })
      this._flashHint('重播')
    }
  },

  onSlowReplay() {
    if (!this.data.lastSentence || this.data.phase === 'recording' || this.data.phase === 'thinking') return
    if (this.player.replayLast(0.8)) {
      this.setData({ phase: 'speaking' })
      this._flashHint('0.8x')
    }
  },

  _startActualRecord() {
    if (this.data.quotaOpen || this.data.budgetBlocked) return
    this.recordCancelled = false
    this.setData({ phase: 'recording', errorMsg: '', userTranscript: '' })
    this.recorder.start({
      duration: 60000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    })
  },

  onPrimaryPress() {
    if (this.data.budgetBlocked) return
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

    authorizeRecording(() => this._startActualRecord())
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
      if (err && err.code === 'UNAUTHORIZED') return this._loginExpired()
      this.setData({ errorMsg: err.message || '翻译失败' })
    } finally {
      this.setData({ translating: false })
    }
  },

  _resetHints() {
    this.stuckLines = null
    this.hintRequest = null
    this.setData({ hints: [], loadingHints: false, showingLines: false, showHints: false })
  },

  async toggleHints() {
    if (this.data.isExam || this.data.lastTurnIndex === null) return
    if (this.data.showHints) {
      this.setData({ showHints: false })
      return
    }
    this.setData({ showHints: true })
    if (this.data.hints.length || this.data.loadingHints) return
    return this._loadHints(false)
  },

  changeHints() {
    if (this.data.showingLines && !this.data.loadingHints) return this._loadHints(true)
  },

  async _loadHints(forceAI) {
    const { sessionId, lastTurnIndex } = this.data
    const request = {}
    this.hintRequest = request
    this.setData({ loadingHints: true, errorMsg: '' })
    try {
      if (!forceAI && !this.stuckLines) {
        try {
          const res = await api.getStuckLines(sessionId)
          if (this.hintRequest !== request) return
          this.stuckLines = (res.stuck_lines || []).slice(0, 3)
        } catch (err) {
          if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') throw err
          if (this.hintRequest !== request) return
        }
      }
      if (!forceAI && this.stuckLines && this.stuckLines.length) {
        this.setData({ hints: this.stuckLines, showingLines: true })
        return
      }
      const res = await api.getTurnHints(sessionId, lastTurnIndex)
      if (this.hintRequest === request) this.setData({ hints: res.hints || [], showingLines: false })
    } catch (err) {
      if (this.hintRequest !== request) return
      if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') return this._loginExpired()
      this.setData({ errorMsg: err.message || '提示失败', showHints: forceAI })
    } finally {
      if (this.hintRequest === request) this.setData({ loadingHints: false })
    }
  },

  onSwitchTopic() {
    if (this.data.isExam || this.data.budgetBlocked) return
    this.player.stop()
    this._resetHints()
    this.setData({
      lastTurnIndex: null,
      userTranscript: '',
      translationZh: '',
      phase: 'thinking',
    })
    this._sendJson({ type: 'switch_topic' })
  },

  async onWatchAd() {
    if (!this.data.quotaOpen || !this.data.canWatchAd || this.data.watchingAd) return
    this.setData({ watchingAd: true })
    const result = await watchRewardedAd(this.data.quota.ad_unit_id)
    if (this.closedManually || this.ended) return
    this.setData({ watchingAd: false })
    if (result.code === 'UNAUTHORIZED') return this._loginExpired()
    if (!result.rewarded) return wx.showToast({ title: result.message, icon: 'none' })
    this.setData({ ...quotaState(result.quota), quotaOpen: false, phase: 'idle' })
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
