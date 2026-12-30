const api = require('../../utils/api')

const names = {
  en: '英语', ja: '日语', ko: '韩语', fr: '法语', es: '西班牙语',
  de: '德语', it: '意大利语', pt: '葡萄牙语', ru: '俄语', zh: '中文',
}

Page({
  data: {
    loading: true,
    failed: false,
    languages: [],
    language: '',
    items: [],
    playingId: '',
  },

  async onLoad() {
    this.setData({ loading: true, failed: false })
    try {
      const { items, total } = await api.listPhrases('', 200, 0)
      while (!this.unloaded && items.length < total) {
        try {
          const page = await api.listPhrases('', 200, items.length)
          if (!page.items.length) break
          items.push(...page.items)
        } catch (err) {
          if (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN') throw err
          wx.showToast({ title: '仅加载了部分表达', icon: 'none' })
          break
        }
      }
      if (this.unloaded) return
      this.all = items
      this.refresh('')
    } catch (err) {
      if (this.unloaded) return
      this.setData({ failed: true })
      this.handleError(err)
    } finally {
      if (!this.unloaded) this.setData({ loading: false })
    }
  },

  handleError(err) {
    if (api.redirectIfUnauthorized(err)) return
    wx.showToast({ title: err.message || '请稍后重试', icon: 'none' })
    if (err.code === 'FORBIDDEN') wx.reLaunch({ url: '/pages/home/home' })
  },

  refresh(language) {
    const codes = [...new Set(this.all.map(item => item.language))]
    if (!codes.includes(language)) language = ''
    this.setData({
      languages: codes.map(code => ({ code, name: names[code] || code })),
      language,
      items: language ? this.all.filter(item => item.language === language) : this.all,
    })
  },

  filterLanguage(e) {
    this.stopAudio()
    this.refresh(e.currentTarget.dataset.code)
  },

  stopAudio() {
    this.playRequest = null
    if (this.audio) {
      this.audio.destroy()
      this.audio = null
    }
    if (!this.unloaded) this.setData({ playingId: '' })
  },

  async playPhrase(e) {
    const id = e.currentTarget.dataset.id
    const stopping = this.data.playingId === id
    this.stopAudio()
    if (stopping) return
    const request = {}
    this.playRequest = request
    this.setData({ playingId: id })
    const finish = err => {
      if (this.playRequest !== request) return
      this.stopAudio()
      if (err) this.handleError(err)
    }
    try {
      const src = await api.downloadPhraseAudio(id)
      if (this.playRequest !== request) return
      const audio = wx.createInnerAudioContext()
      this.audio = audio
      audio.onEnded(() => finish())
      audio.onError(() => finish(new Error('发音播放失败')))
      audio.src = src
      audio.play()
    } catch (err) {
      finish(err)
    }
  },

  async deletePhrase(e) {
    const id = e.currentTarget.dataset.id
    const confirmed = await new Promise(resolve => wx.showModal({
      title: '删除这条表达？',
      confirmText: '删除',
      confirmColor: '#D14343',
      success: res => resolve(res.confirm),
      fail: () => resolve(false),
    }))
    if (!confirmed || this.unloaded) return
    try {
      await api.deletePhrase(id)
      if (this.unloaded) return
      if (this.data.playingId === id) this.stopAudio()
      this.all = this.all.filter(item => item.id !== id)
      this.refresh(this.data.language)
    } catch (err) {
      if (!this.unloaded) this.handleError(err)
    }
  },

  onUnload() {
    this.unloaded = true
    this.stopAudio()
  },
})
