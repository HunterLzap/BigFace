const api = require('../../utils/api')

function parseUtcDate(str) {
  if (!str) return null
  const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) {
    const fallback = new Date(str)
    return isNaN(fallback.getTime()) ? null : fallback
  }
  return new Date(Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6] || 0)
  ))
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function buildTimelineGroups(sessions) {
  const now = new Date()
  const todayKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const yesterdayKey = `${yesterday.getFullYear()}-${pad2(yesterday.getMonth() + 1)}-${pad2(yesterday.getDate())}`

  const groups = []
  const groupMap = {}

  for (const s of sessions) {
    const dt = parseUtcDate(s.started_at)
    let dateKey = 'unknown'
    let dateLabel = '更早'
    let timeText = ''

    if (dt) {
      const y = dt.getFullYear()
      const mo = dt.getMonth() + 1
      const d = dt.getDate()
      dateKey = `${y}-${pad2(mo)}-${pad2(d)}`
      timeText = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`
      if (dateKey === todayKey) {
        dateLabel = '今天'
      } else if (dateKey === yesterdayKey) {
        dateLabel = '昨天'
      } else if (y === now.getFullYear()) {
        dateLabel = `${mo}月${d}日`
      } else {
        dateLabel = `${y}年${mo}月${d}日`
      }
    }

    if (!groupMap[dateKey]) {
      const g = { dateKey, dateLabel, items: [] }
      groupMap[dateKey] = g
      groups.push(g)
    }
    groupMap[dateKey].items.push({
      ...s,
      timeText,
    })
  }
  return groups
}

Page({
  data: {
    tab: 'sessions',
    loading: true,
    timelineGroups: [],
    expressions: [],
  },

  onShow() {
    this.loadData()
  },

  async loadData() {
    try {
      const [sRes, eRes] = await Promise.all([api.listSessions(), api.listExpressions()])
      const sessions = sRes.sessions || []
      this.setData({
        timelineGroups: buildTimelineGroups(sessions),
        expressions: eRes.expressions || [],
        loading: false,
      })
    } catch (err) {
      if (api.redirectIfUnauthorized(err)) return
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
