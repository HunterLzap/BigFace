const api = require('../../utils/api')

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
    scenarios: [],
    selectedScenarioId: '',
    stats: { streak_days: 0, today_sentences: 0, learned_sentences: 0 },
    practiceMode: 'ai',
    addingTopic: false,
    customTitle: '',
    starting: false,
    levelDrawerOpen: false,
    settingsOpen: false,
    prefs: api.loadPrefs(),
    volumePercent: 100,
    voices: [{ id: '', label: '默认自动' }],
    voiceLabels: ['默认自动'],
    voiceIndex: 0,
    username: '',
  },

  onShow() {
    const prefs = api.loadPrefs()
    this.setData({
      prefs,
      volumePercent: Math.round((prefs.volume || 1) * 100),
      username: api.getUsername(),
    })
    this.checkAuthAndLoad()
  },

  async checkAuthAndLoad() {
    try {
      const st = await api.authStatus()
      if (!st.authenticated) {
        wx.reLaunch({ url: '/pages/login/login' })
        return
      }
      if (st.user && st.user.username) {
        this.setData({ username: st.user.username })
      }
      await this.loadHome(this.data.language)
    } catch (err) {
      if (err.message === 'UNAUTHORIZED') {
        wx.reLaunch({ url: '/pages/login/login' })
      } else {
        wx.showToast({ title: err.message || '加载失败', icon: 'none' })
      }
    }
  },

  async loadHome(lang) {
    const data = await api.getHome(lang)
    const languages = data.languages || []
    const langIndex = Math.max(0, languages.findIndex((l) => l.code === data.language))
    const activeLang = languages[langIndex] || languages[0]
    const curLevel = (data.progress && data.progress.current_level) || 1
    const nextLevel = this.data.selectedLevel > curLevel ? curLevel : this.data.selectedLevel
    const scenarios = data.scenarios || []
    const hasSelected = scenarios.some((s) => s.id === this.data.selectedScenarioId)

    this.setData({
      language: data.language,
      currentLangName: activeLang ? activeLang.native_name : 'English',
      languages,
      langLabels: languages.map((l) => `${l.native_name} · ${l.name}`),
      langIndex,
      currentLevels: activeLang ? activeLang.levels : [],
      progress: data.progress || this.data.progress,
      selectedLevel: nextLevel || 1,
      scenarios,
      selectedScenarioId: hasSelected ? this.data.selectedScenarioId : (scenarios[0] ? scenarios[0].id : ''),
      stats: data.stats || this.data.stats,
    })
  },

  noop() {},
  openLevelDrawer() { this.setData({ levelDrawerOpen: true }) },
  closeLevelDrawer() { this.setData({ levelDrawerOpen: false }) },

  async openSettings() {
    this.setData({ settingsOpen: true })
    try {
      const res = await api.listVoices(this.data.language)
      const voices = res.voices || [{ id: '', label: '默认自动' }]
      const idx = Math.max(0, voices.findIndex((v) => v.id === this.data.prefs.voiceOverride))
      this.setData({
        voices,
        voiceLabels: voices.map((v) => v.label),
        voiceIndex: idx,
      })
    } catch (e) {}
  },

  closeSettings() { this.setData({ settingsOpen: false }) },

  async onLangPickerChange(e) {
    const idx = Number(e.detail.value)
    const lang = this.data.languages[idx]
    if (!lang) return
    this.setData({ selectedLevel: lang.progress.current_level || 1 })
    await this.loadHome(lang.code)
  },

  selectLevel(e) {
    const lv = Number(e.currentTarget.dataset.level)
    if (lv > this.data.progress.current_level) return
    this.setData({ selectedLevel: lv, levelDrawerOpen: false })
  },

  selectScenario(e) {
    this.setData({ selectedScenarioId: e.currentTarget.dataset.id })
  },

  toggleAddTopic() {
    this.setData({ addingTopic: !this.data.addingTopic })
  },

  onCustomInput(e) {
    this.setData({ customTitle: e.detail.value })
  },

  async submitCustomTopic() {
    const title = this.data.customTitle.trim()
    if (!title) return
    try {
      const created = await api.createScenario({
        title,
        language: this.data.language,
        level: this.data.selectedLevel,
      })
      this.setData({ customTitle: '', addingTopic: false, selectedScenarioId: created.id })
      await this.loadHome(this.data.language)
    } catch (err) {
      wx.showToast({ title: err.message || '创建失败', icon: 'none' })
    }
  },

  setMode(e) {
    this.setData({ practiceMode: e.currentTarget.dataset.mode })
  },

  async onStart() {
    if (this.data.starting) return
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
    await this._launchSession(lv, 'exam')
  },

  async _launchSession(level, mode) {
    this.setData({ starting: true })
    try {
      const session = await api.createSession({
        language: this.data.language,
        level,
        scenario_id: mode === 'exam' ? null : this.data.selectedScenarioId,
        mode,
      })
      const q = `session_id=${session.session_id}&title=${encodeURIComponent(session.scenario_title)}&level=${session.level}&mode=${session.mode}&language=${session.language}`
      wx.navigateTo({ url: `/pages/call/call?${q}` })
    } catch (err) {
      wx.showToast({ title: err.message || '接通失败', icon: 'none' })
    } finally {
      this.setData({ starting: false })
    }
  },

  goHistory() {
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
    wx.reLaunch({ url: '/pages/login/login' })
  },
})
