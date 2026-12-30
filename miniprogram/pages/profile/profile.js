const api = require('../../utils/api')
const { quotaState, watchRewardedAd } = require('../../utils/ad')

function buildLearningLanguages(languages, activeCode) {
  if (!Array.isArray(languages)) return []
  const picked = languages.filter((item) => {
    if (!item) return false
    if (item.code === activeCode) return true
    const p = item.progress || {}
    return Number(p.current_level || 1) > 1 || Number(p.completed_slots || 0) > 0
  })
  picked.sort((a, b) => {
    if (a.code === activeCode) return -1
    if (b.code === activeCode) return 1
    return 0
  })
  return picked
}

Page({
  data: {
    authenticated: false,
    loggingIn: false,
    uploadingAvatar: false,
    savingNickname: false,
    nicknameDrawerOpen: false,
    nicknameDraft: '',
    user: null,
    displayName: '微信学习者',
    avatarSrc: '',
    avatarInitial: '微',
    language: 'en',
    ...quotaState(null),
    watchingAd: false,
    stats: { streak_days: 0, today_sentences: 0, learned_sentences: 0 },
    learningLanguages: [],
    savedCount: 0,
    prefs: api.loadPrefs(),
    volumePercent: 100,
    voices: [{ id: '', label: '默认自动' }],
    voiceLabels: ['默认自动'],
    voiceIndex: 0,
  },

  onShow() {
    if (this.data.loggingIn || this.data.watchingAd || this.data.uploadingAvatar) return
    const prefs = api.loadPrefs()
    const language = api.getSelectedLanguage() || this.data.language || 'en'
    this.setData({
      prefs,
      volumePercent: Math.round(prefs.volume * 100),
      language,
    })
    this.loadProfile()
  },

  _userPatch(user) {
    if (user) api.saveUser(user)
    const displayName = api.getDisplayName(user)
    return {
      user: user || null,
      displayName,
      avatarSrc: user ? api.avatarFullUrl(user.avatar_url) : '',
      avatarInitial: displayName.slice(0, 1),
    }
  },

  resetGuest() {
    this.setData({
      authenticated: false,
      nicknameDrawerOpen: false,
      nicknameDraft: '',
      user: null,
      displayName: '微信学习者',
      avatarSrc: '',
      avatarInitial: '微',
      ...quotaState(null),
      stats: { streak_days: 0, today_sentences: 0, learned_sentences: 0 },
      learningLanguages: [],
      savedCount: 0,
      voices: [{ id: '', label: '默认自动' }],
      voiceLabels: ['默认自动'],
      voiceIndex: 0,
    })
  },

  handleForbidden(err) {
    this.resetGuest()
    wx.showToast({ title: (err && err.message) || '该账号已被停用', icon: 'none' })
  },

  async loadProfile() {
    const token = api.getToken()
    const status = await api.authStatus().catch(() => null)
    if (token !== api.getToken() || this.data.loggingIn) return
    if (status && status.disabled) {
      api.saveAuth('', '')
      this.resetGuest()
      wx.showToast({ title: '该账号已被停用', icon: 'none' })
      return
    }
    if (!status || !status.authenticated) {
      this.resetGuest()
      return
    }
    await this._loadAuthenticatedData(this.data.language, status.user)
  },

  async _loadAuthenticatedData(lang, fallbackUser) {
    this.profileRequest = (this.profileRequest || 0) + 1
    const requestId = this.profileRequest
    try {
      const home = await api.getHome(lang)
      if (requestId !== this.profileRequest) return
      if (home.guest) {
        this.resetGuest()
        return
      }
      const activeLang = home.language || lang || 'en'
      const user = home.user || fallbackUser || api.getUser()
      this.setData({
        authenticated: true,
        ...this._userPatch(user),
        language: activeLang,
        ...quotaState(home.quota),
        stats: {
          today_sentences: 0, learned_sentences: 0, ...home.stats,
          streak_days: home.streak_days != null ? home.streak_days : (home.stats && home.stats.streak_days) || 0,
        },
        savedCount: home.saved_phrases_count || 0,
        learningLanguages: buildLearningLanguages(home.languages, activeLang),
      })
      await this.loadVoices(activeLang)
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') {
        this.resetGuest()
        return
      }
      if (err && err.code === 'FORBIDDEN') {
        this.handleForbidden(err)
        return
      }
      wx.showToast({ title: '加载失败，请稍后重试', icon: 'none' })
    }
  },

  async loadVoices(lang) {
    if (!this.data.authenticated) return
    try {
      const res = await api.listVoices(lang || this.data.language)
      if (!this.data.authenticated) return
      const voices = (res && res.voices && res.voices.length) ? res.voices : [{ id: '', label: '默认自动' }]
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

  async openPhrases() {
    if (!this.data.authenticated) await this.onWechatLogin()
    if (this.data.authenticated) wx.navigateTo({ url: '/pages/phrases/phrases' })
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
      api.saveAuth(result.token, result.user)
      this.setData({ authenticated: true, ...this._userPatch(result.user) })
      await this._loadAuthenticatedData(this.data.language, result.user)
    } catch (err) {
      if (err && err.code === 'FORBIDDEN') return this.handleForbidden(err)
      const msg = err && err.message && !err.errMsg ? err.message : '微信登录失败，请稍后重试'
      wx.showToast({ title: msg, icon: 'none' })
    } finally {
      this.setData({ loggingIn: false })
    }
  },

  async onChooseAvatar(e) {
    const filePath = e && e.detail && e.detail.avatarUrl
    if (!filePath || !this.data.authenticated || this.data.uploadingAvatar) return
    this.setData({ uploadingAvatar: true })
    try {
      const res = await api.uploadAvatar(filePath)
      const nextUser = (res && res.user) || {
        ...(this.data.user || api.getUser() || {}),
        avatar_url: (res && res.avatar_url) || '',
      }
      this.setData(this._userPatch(nextUser))
      wx.showToast({ title: '头像已更新', icon: 'success' })
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') {
        this.resetGuest()
        wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
      } else if (err && err.code === 'FORBIDDEN') {
        this.handleForbidden(err)
      } else {
        wx.showToast({ title: (err && err.message) || '头像上传失败，请稍后重试', icon: 'none' })
      }
    } finally {
      this.setData({ uploadingAvatar: false })
    }
  },

  noop() {},

  openNicknameDrawer() {
    if (!this.data.authenticated) return
    this.setData({
      nicknameDraft: (this.data.user && this.data.user.nickname) || '',
      nicknameDrawerOpen: true,
    })
  },

  closeNicknameDrawer() {
    if (this.data.savingNickname) return
    this.setData({ nicknameDrawerOpen: false })
  },

  onNicknameInput(e) {
    this.setData({ nicknameDraft: e && e.detail ? e.detail.value : '' })
  },

  onNicknameBlur(e) {
    if (e && e.detail && typeof e.detail.value === 'string') {
      this.setData({ nicknameDraft: e.detail.value })
    }
  },

  async onSaveNickname(e) {
    if (!this.data.authenticated || this.data.savingNickname) return
    const formVal = e && e.detail && e.detail.value && typeof e.detail.value.nickname === 'string'
      ? e.detail.value.nickname
      : this.data.nicknameDraft
    const nickname = String(formVal || '').trim()
    if (!nickname) {
      wx.showToast({ title: '请输入昵称', icon: 'none' })
      return
    }
    this.setData({ savingNickname: true })
    try {
      const res = await api.updateProfile({ nickname })
      const nextUser = (res && res.user) || {
        ...(this.data.user || api.getUser() || {}),
        nickname,
      }
      this.setData({
        ...this._userPatch(nextUser),
        nicknameDrawerOpen: false,
      })
      wx.showToast({ title: '昵称已更新', icon: 'success' })
    } catch (err) {
      if (err && err.code === 'UNAUTHORIZED') {
        this.resetGuest()
        wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
      } else if (err && err.code === 'FORBIDDEN') {
        this.handleForbidden(err)
      } else {
        wx.showToast({ title: (err && err.message) || '保存失败，请稍后重试', icon: 'none' })
      }
    } finally {
      this.setData({ savingNickname: false })
    }
  },

  async onWatchAd() {
    if (!this.data.authenticated || !this.data.canWatchAd || this.data.watchingAd) return
    this.setData({ watchingAd: true })
    const result = await watchRewardedAd(this.data.quota.ad_unit_id)
    this.setData({ watchingAd: false })
    if (result.code === 'UNAUTHORIZED') {
      this.resetGuest()
      wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
      return
    }
    if (result.code === 'FORBIDDEN') return this.handleForbidden(result)
    if (!result.rewarded) return wx.showToast({ title: result.message, icon: 'none' })
    const turns = result.rewardTurns || (this.data.quota && this.data.quota.ad_reward_turns) || 0
    this.setData(quotaState(result.quota))
    wx.showToast({ title: turns ? `已领取 +${turns} 句` : '额度已领取', icon: 'success' })
  },

  onSelectLanguage(e) {
    const code = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code
    if (!code) return
    api.saveSelectedLanguage(code)
    this.setData({ language: code })
    wx.switchTab({ url: '/pages/home/home' })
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
    this.resetGuest()
    wx.showToast({ title: '已退出登录', icon: 'none' })
  },
})
