const api = require('../../utils/api')

Page({
  data: {
    tab: 'sessions',
    loading: true,
    sessions: [],
    expressions: [],
  },

  async onLoad() {
    try {
      const [sRes, eRes] = await Promise.all([api.listSessions(), api.listExpressions()])
      this.setData({
        sessions: sRes.sessions || [],
        expressions: eRes.expressions || [],
        loading: false,
      })
    } catch (err) {
      this.setData({ loading: false })
      wx.showToast({ title: err.message || '加载失败', icon: 'none' })
    }
  },

  setTab(e) {
    this.setData({ tab: e.currentTarget.dataset.tab })
  },

  openReview(e) {
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: `/pages/review/review?session_id=${id}` })
  },
})
