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
      this.sessionId = sessionId
      this.language = detail.session.language
      this.title = title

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

  async savePhrase(e) {
    const index = Number(e.currentTarget.dataset.index)
    const turn = this.data.turns[index]
    if (turn.saved || turn.saving) return
    const correction = turn.correction
    const update = patch => this.setData({
      turns: this.data.turns.map((item, i) => i === index ? { ...item, ...patch } : item),
    })
    update({ saving: true })
    try {
      const result = await api.savePhrase({
        language: this.language,
        original: correction.original || turn.transcript,
        better_expression: correction.better,
        note: correction.reason_zh || correction.pronunciation_tip || '',
        source_session_id: this.sessionId,
      })
      update({ saved: true })
      wx.showToast({ title: result.already_saved ? '已收藏' : '已加入表达本', icon: 'none' })
    } catch (err) {
      if (api.redirectIfUnauthorized(err)) return
      wx.showToast({ title: err.message || '收藏失败', icon: 'none' })
      if (err.code === 'FORBIDDEN') wx.reLaunch({ url: '/pages/home/home' })
    } finally {
      update({ saving: false })
    }
  },

  onShareAppMessage() {
    const exam = this.data.review && this.data.review.exam
    const topic = this.title && !['复盘', '新对话', '自由聊'].includes(this.title) ? '「' + this.title + '」' : ''
    let title = `我完成了一场${topic}模拟对话，一起来练口语吧！`
    if (exam) {
      title = exam.passed ? '我通过了口语考核！' : '我完成了口语考核！'
      if (exam.overall_score != null) title += `这次拿到了 ${exam.overall_score} 分`
    }
    return { title, path: '/pages/home/home' }
  },

  goHome() {
    wx.reLaunch({ url: '/pages/home/home' })
  },
})
