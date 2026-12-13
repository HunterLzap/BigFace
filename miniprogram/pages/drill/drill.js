const api = require('../../utils/api')
const { MiniAudioPlayer } = require('../../utils/audioPlayer')

Page({
  data: {
    language: 'en',
    level: 1,
    questions: [],
    index: 0,
    current: null,
    phase: 'thinking',
    showSubtitle: false,
    showZh: false,
    result: null,
    passedCount: 0,
    replayHint: '',
    errorMsg: '',
  },

  async onLoad(options) {
    const prefs = api.loadPrefs()
    this.prefs = prefs
    this.recordCancelled = false
    const language = options.language || 'en'
    const level = Number(options.level || 1)

    this.setData({
      language,
      level,
      showSubtitle: Boolean(prefs.autoSubtitle),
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
    this.recorder.onStop(async (res) => {
      if (this.recordCancelled) {
        this.recordCancelled = false
        return
      }
      if (!res.tempFilePath || res.duration < 400 || !this.data.current) {
        this.setData({ phase: 'idle' })
        return
      }
      this.setData({ phase: 'thinking' })
      try {
        const scored = await api.uploadDrillAudio(this.data.current.id, res.tempFilePath)
        this.setData({
          result: scored,
          passedCount: scored.passed ? this.data.passedCount + 1 : this.data.passedCount,
          phase: 'idle',
        })
      } catch (err) {
        this.setData({ errorMsg: err.message || '识别失败', phase: 'idle' })
      }
    })

    try {
      const res = await api.listDrills(language, level)
      const questions = res.questions || []
      this.setData({ questions, index: 0, current: questions[0] || null })
      if (questions[0]) {
        this._playQuestion(questions[0])
      }
    } catch (err) {
      this.setData({ errorMsg: err.message || '题库加载失败', phase: 'idle' })
    }
  },

  onUnload() {
    this.recordCancelled = true
    try { this.recorder.stop() } catch (e) {}
    if (this.player) this.player.dispose()
  },

  async _playQuestion(q) {
    this.setData({ phase: 'thinking', errorMsg: '' })
    try {
      const path = await api.downloadDrillAudio(q.id, this.data.level, this.prefs.voiceOverride)
      this.setData({ phase: 'speaking' })
      this.player.playSingleFile(path)
    } catch (err) {
      this.setData({ errorMsg: err.message || '语音加载失败', phase: 'idle' })
    }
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

  toggleSubtitle() {
    this.setData({ showSubtitle: !this.data.showSubtitle })
  },

  toggleZh() {
    this.setData({ showZh: !this.data.showZh })
  },

  _startActualRecord() {
    this.recordCancelled = false
    this.setData({ phase: 'recording', errorMsg: '' })
    this.recorder.start({
      duration: 30000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'mp3',
    })
  },

  onPrimaryPress() {
    if (!this.data.current) return
    this.setData({ errorMsg: '' })
    if (this.data.phase === 'recording') {
      this.recordCancelled = false
      this.recorder.stop()
      return
    }
    this.player.stop()
    this.setData({ result: null, showZh: false })
    wx.getSetting({
      success: (res) => {
        const perm = res.authSetting['scope.record']
        if (perm === true) {
          this._startActualRecord()
        } else if (perm === false) {
          wx.showModal({
            title: '需要麦克风权限',
            content: '请在设置中开启麦克风权限后继续快练',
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

  async onNext() {
    const nextIdx = this.data.index + 1
    if (nextIdx < this.data.questions.length) {
      const nextQ = this.data.questions[nextIdx]
      this.setData({
        index: nextIdx,
        current: nextQ,
        result: null,
        showZh: false,
        showSubtitle: Boolean(this.prefs.autoSubtitle),
      })
      this._playQuestion(nextQ)
    } else {
      await api
        .completeDrill({
          language: this.data.language,
          level: this.data.level,
          passed_count: this.data.passedCount,
        })
        .catch(() => {})
      wx.navigateBack()
    }
  },
})
