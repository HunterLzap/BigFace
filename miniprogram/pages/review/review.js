const api = require('../../utils/api')

Page({
  data: {
    loading: true,
    error: '',
    review: null,
    turns: [],
    showTranscript: false,
  },

  async onLoad(options) {
    const sessionId = options.session_id
    if (!sessionId) {
      this.setData({ loading: false, error: '会话不存在' })
      return
    }
    try {
      const detail = await api.getSession(sessionId)
      wx.setNavigationBarTitle({ title: detail.session.scenario_title || '复盘' })
      let review = detail.session.review
      if (!review) {
        const res = await api.getOrCreateReview(sessionId)
        review = res.review
      }
      this.setData({
        turns: detail.turns || [],
        review,
        loading: false,
      })
    } catch (err) {
      this.setData({ loading: false, error: err.message || '复盘加载失败' })
    }
  },

  toggleTranscript() {
    this.setData({ showTranscript: !this.data.showTranscript })
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' })
  },
})
