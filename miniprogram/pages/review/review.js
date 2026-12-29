const api = require('../../utils/api')

Page({
  data: {
    loading: true,
    error: '',
    review: null,
    turns: [],
  },

  async onLoad(options) {
    const sessionId = options.session_id
    if (!sessionId) {
      this.setData({ loading: false, error: '会话不存在' })
      return
    }
    try {
      const detail = await api.getSession(sessionId)
      let review = detail.session.review
      if (!review) {
        const res = await api.getOrCreateReview(sessionId)
        review = res.review
      }

      const title =
        (detail.session.scenario_title && !['新对话', '自由聊'].includes(detail.session.scenario_title)
          ? detail.session.scenario_title
          : (review && review.topic_title_zh)) || detail.session.scenario_title || '复盘'
      wx.setNavigationBarTitle({ title })

      const hlMap = {}
      if (review && Array.isArray(review.highlights)) {
        for (const h of review.highlights) {
          if (h && h.turn_index !== undefined && h.turn_index !== null) {
            hlMap[Number(h.turn_index)] = h
          }
        }
      }

      const turns = (detail.turns || []).map((t) => {
        const corr = t.role === 'user' ? (t.correction || hlMap[Number(t.turn_index)] || null) : null
        return {
          ...t,
          correction: corr,
          expanded: false,
        }
      })

      this.setData({
        turns,
        review,
        loading: false,
      })
    } catch (err) {
      if (api.redirectIfUnauthorized(err)) return
      this.setData({ loading: false, error: err.message || '复盘加载失败' })
    }
  },

  toggleCorrection(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const key = `turns[${idx}].expanded`
    this.setData({ [key]: !this.data.turns[idx].expanded })
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' })
  },
})
