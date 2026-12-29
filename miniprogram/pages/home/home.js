const api = require('../../utils/api')
const { quotaState, watchRewardedAd } = require('../../utils/ad')

Page({
  data: {
    language: 'en',
    currentLangName: 'English',
    languages: [],
    langLabels: [],
    langIndex: 0,
    currentLevels: [],
    progress: { current_level: 1, completed_slots: 0, slots_per_level: 3, exam_ready: false },
    selectedLevel: 1,
    stats: { streak_days: 0, today_sentences: 0, learned_sentences: 0 },
    practiceMode: 'ai',
    starting: false,
    ...quotaState(null),
    quotaOpen: false,
    watchingAd: false,
    levelDrawerOpen: false,
    settingsOpen: false,
    prefs: api.loadPrefs(),
    volumePercent: 100,
    voices: [{ id: '', label: '默认自动' }],
    voiceLabels: ['默认自动'],
    voiceIndex: 0,
    authenticated: false,
    loginOpen: false,
    loggingIn: false,
    username: '',
  },

  onShow() {
    if (this.data.loggingIn || this.data.watchingAd) return
    const prefs = api.loadPrefs()
    this.setData({
      prefs,
      volumePercent: Math.round(prefs.volume * 100),
    })
    this.checkAuthAndLoad()
  },

  async checkAuthAndLoad() {
    const token = api.getToken()
    const status = await api.authStatus().catch(() => null)
    if (token !== api.getToken() || this.data.loggingIn) return
    if (status && status.disabled) {
      api.saveAuth('', '')
      wx.showToast({ title: '该账号已被停用', icon: 'none' })
    }
    if (!status || !status.authenticated) this.resetGuest()
    try {
      await this.loadHome(this.data.language, status)
    } catch (err) {
      wx.showToast({ title: '首页加载失败，请稍后重试', icon: 'none' })
    }
  },

  handleForbidden(err) {
    this.resetGuest()
    wx.showToast({ title: err.message || '该账号已被停用', icon: 'none' })
  },

  resetGuest() {
    this.pendingQuotaAction = null
    const progress = { current_level: 1, completed_slots: 0, slots_per_level: 3, exam_ready: false }
    this.setData({
      authenticated: false,
      ...quotaState(null),
      quotaOpen: false,
      username: '',
      selectedLevel: 1,
      progress,
      languages: this.data.languages.map(lang => ({ ...lang, progress })),
      stats: { streak_days: 0, today_sentences: 0, learned_sentences: 0 },
      voices: [{ id: '', label: '默认自动' }],
      voiceLabels: ['默认自动'],
      voiceIndex: 0,
    })
  },

  async loadHome(lang, status = this.data) {
    this.homeRequest = (this.homeRequest || 0) + 1
    const requestId = this.homeRequest
    const data = await api.getHome(lang)
    if (requestId !== this.homeRequest) return
    const authenticated = Boolean(status && status.authenticated && !data.guest)
    if (!authenticated && this.data.authenticated) this.resetGuest()
    const languages = authenticated || data.guest
      ? data.languages
      : data.languages.map(item => ({ ...item, progress: this.data.progress }))
    const langIndex = Math.max(0, languages.findIndex((l) => l.code === data.language))
    const activeLang = languages[langIndex] || languages[0]
    const progress = activeLang.progress
    const curLevel = progress.current_level
    const nextLevel = data.language === this.data.language ? Math.min(this.data.selectedLevel, curLevel) : curLevel

    this.setData({
      authenticated,
      ...quotaState(authenticated ? data.quota : null),
      username: authenticated ? (status.user ? status.user.username : api.getUsername()) : '',
      language: data.language,
      currentLangName: activeLang ? activeLang.native_name : 'English',
      languages,
      langLabels: languages.map((l) => `${l.native_name} · ${l.name}`),
      langIndex,
      currentLevels: activeLang ? activeLang.levels : [],
      progress,
      selectedLevel: nextLevel || 1,
      stats: authenticated ? data.stats : this.data.stats,
    })
  },

  openLogin() {
    this.setData({ loginOpen: true, settingsOpen: false, levelDrawerOpen: false })
  },

  closeLogin() {
    if (this.data.loggingIn) return
    this.pendingAction = null
    this.setData({ loginOpen: false })
  },

  requireLogin(action) {
    if (this.data.authenticated) return true
    this.pendingAction = action
    this.openLogin()
    return false
  },

  async onWechatLogin() {
    if (this.data.loggingIn) return
    this.setData({ loggingIn: true })
    try {
      const { code } = await new Promise((resolve, reject) => {
        wx.login({ success: resolve, fail: reject })
      })
      if (!code) throw new Error()
      const result = await api.wechatLogin(code)
      api.saveAuth(result.token, result.user.username)
      await this.loadHome(this.data.language, { authenticated: true, user: result.user })
      if (!this.data.authenticated) throw new Error()
      const action = this.pendingAction
      this.pendingAction = null
      this.setData({ loginOpen: false })
      if (action) action()
    } catch (err) {
      if (err && err.code === 'FORBIDDEN') return this.handleForbidden(err)
      const msg = err && err.message && !err.errMsg ? err.message : '微信登录失败，请稍后重试'
      wx.showToast({ title: msg, icon: 'none' })
    } finally {
      this.setData({ loggingIn: false })
    }
  },

  noop() {},
  openLevelDrawer() { this.setData({ levelDrawerOpen: true }) },
  closeLevelDrawer() { this.setData({ levelDrawerOpen: false }) },

  async openSettings() {
    this.setData({ settingsOpen: true })
    if (!this.data.authenticated) return
    try {
      const res = await api.listVoices(this.data.language)
      if (!this.data.authenticated) return
      const voices = res.voices || [{ id: '', label: '默认自动' }]
      const idx = Math.max(0, voices.findIndex((v) => v.id === this.data.prefs.voiceOverride))
      this.setData({
        voices,
        voiceLabels: voices.map((v) => v.label),
        voiceIndex: idx,
      })
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') this.resetGuest()
      if (err && err.code === 'FORBIDDEN') this.handleForbidden(err)
    }
  },

  closeSettings() { this.setData({ settingsOpen: false }) },

  async onLangPickerChange(e) {
    const idx = Number(e.detail.value)
    const lang = this.data.languages[idx]
    if (!lang) return
    try {
      await this.loadHome(lang.code)
    } catch (err) {
      wx.showToast({ title: '切换语种失败，请稍后重试', icon: 'none' })
    }
  },

  selectLevel(e) {
    const lv = Number(e.currentTarget.dataset.level)
    if (lv > this.data.progress.current_level) return
    this.setData({ selectedLevel: lv, levelDrawerOpen: false })
  },

  setMode(e) {
    this.setData({ practiceMode: e.currentTarget.dataset.mode })
  },

  async onStart() {
    if (this.data.starting || !this.requireLogin(() => this.onStart())) return
    if (this.data.practiceMode === 'drill') {
      wx.navigateTo({
        url: `/pages/drill/drill?language=${this.data.language}&level=${this.data.selectedLevel}`,
      })
      return
    }
    await this._launchSession(this.data.selectedLevel, 'practice')
  },

  async startExam(e) {
    const lv = Number(e.currentTarget.dataset.level)
    this.setData({ levelDrawerOpen: false })
    if (!this.requireLogin(() => this._launchSession(lv, 'exam'))) return
    await this._launchSession(lv, 'exam')
  },

  async _launchSession(level, mode) {
    this.setData({ starting: true })
    try {
      const session = await api.createSession({
        language: this.data.language,
        level,
        scenario_id: null,
        mode,
      })
      const q = `session_id=${session.session_id}&title=${encodeURIComponent(session.scenario_title)}&level=${session.level}&mode=${session.mode}&language=${session.language}`
      wx.navigateTo({ url: `/pages/call/call?${q}` })
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') {
        this.resetGuest()
        this.requireLogin(() => this._launchSession(level, mode))
      } else if (err && err.code === 'QUOTA_EXCEEDED') {
        this.pendingQuotaAction = () => this._launchSession(level, mode)
        this.setData({ ...quotaState(err.quota || this.data.quota), quotaOpen: true })
      } else if (err && err.code === 'FORBIDDEN') {
        this.handleForbidden(err)
      } else {
        wx.showToast({ title: (err && err.message) || '接通失败', icon: 'none' })
      }
    } finally {
      this.setData({ starting: false })
    }
  },

  closeQuota() {
    if (this.data.watchingAd) return
    this.pendingQuotaAction = null
    this.setData({ quotaOpen: false })
  },

  goDrill() {
    if (this.data.watchingAd) return
    this.closeQuota()
    this.setData({ practiceMode: 'drill' })
    return this.onStart()
  },

  async onWatchAd() {
    if (!this.data.quotaOpen || !this.data.canWatchAd || this.data.watchingAd) return
    this.setData({ watchingAd: true })
    const result = await watchRewardedAd(this.data.quota.ad_unit_id)
    this.setData({ watchingAd: false })
    if (!this.data.quotaOpen) return
    if (result.code === 'UNAUTHORIZED') {
      this.resetGuest()
      this.closeQuota()
      return this.openLogin()
    }
    if (result.code === 'FORBIDDEN') return this.handleForbidden(result)
    if (!result.rewarded) return wx.showToast({ title: result.message, icon: 'none' })
    const action = this.pendingQuotaAction
    this.closeQuota()
    this.setData(quotaState(result.quota))
    if (action) return action()
  },

  goHistory() {
    if (!this.requireLogin(() => this.goHistory())) return
    wx.navigateTo({ url: '/pages/history/history' })
  },

  onVoiceChange(e) {
    const idx = Number(e.detail.value)
    const v = this.data.voices[idx]
    const prefs = { ...this.data.prefs, voiceOverride: v ? v.id : '' }
    api.savePrefs(prefs)
    this.setData({ prefs, voiceIndex: idx })
  },

  onVolumeChange(e) {
    const pct = Number(e.detail.value)
    const prefs = { ...this.data.prefs, volume: pct / 100 }
    api.savePrefs(prefs)
    this.setData({ prefs, volumePercent: pct })
  },

  onSpeedChange(e) {
    const rate = Number(e.currentTarget.dataset.rate)
    const prefs = { ...this.data.prefs, playbackRate: rate }
    api.savePrefs(prefs)
    this.setData({ prefs })
  },

  onAutoSubChange(e) {
    const prefs = { ...this.data.prefs, autoSubtitle: Boolean(e.detail.value) }
    api.savePrefs(prefs)
    this.setData({ prefs })
  },

  async onLogout() {
    try {
      await api.logout()
    } catch (e) {}
    api.saveAuth('', '')
    this.closeSettings()
    this.resetGuest()
    try {
      await this.loadHome(this.data.language)
    } catch (err) {
      wx.showToast({ title: '首页加载失败，请稍后重试', icon: 'none' })
    }
  },

  onShareAppMessage() {
    return {
      title: '大面试官 - 你最好的外语学习搭子',
      path: '/pages/home/home',
    }
  },
})
