const { API_BASE } = require('../config')

const TOKEN_KEY = 'bigface_user_token'
const USERNAME_KEY = 'bigface_username'
const PREFS_KEY = 'bigface_learner_prefs'

const DEFAULT_PREFS = {
  volume: 1.0,
  playbackRate: 1.0,
  autoSubtitle: false,
  voiceOverride: '',
}

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || ''
}

function saveAuth(token, username) {
  if (token) {
    wx.setStorageSync(TOKEN_KEY, token)
    wx.setStorageSync(USERNAME_KEY, username || '')
  } else {
    wx.removeStorageSync(TOKEN_KEY)
    wx.removeStorageSync(USERNAME_KEY)
  }
}

function getUsername() {
  return wx.getStorageSync(USERNAME_KEY) || ''
}

function loadPrefs() {
  try {
    const raw = wx.getStorageSync(PREFS_KEY)
    if (!raw) return { ...DEFAULT_PREFS }
    return { ...DEFAULT_PREFS, ...raw }
  } catch (e) {
    return { ...DEFAULT_PREFS }
  }
}

function savePrefs(prefs) {
  wx.setStorageSync(PREFS_KEY, prefs)
}

function buildHeaders(extra = {}) {
  const headers = { ...extra }
  const token = getToken()
  if (token) {
    headers['X-User-Token'] = token
  }
  return headers
}

function unauthorized(message) {
  saveAuth('', '')
  const err = new Error(message || '请重新登录')
  err.code = 'UNAUTHORIZED'
  return err
}

function forbidden(message) {
  saveAuth('', '')
  const err = new Error(message || '该账号已被停用')
  err.code = 'FORBIDDEN'
  return err
}

function redirectIfUnauthorized(err) {
  if (!err || err.code !== 'UNAUTHORIZED') return false
  wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' })
  wx.reLaunch({ url: '/pages/home/home' })
  return true
}

function request(path, method = 'GET', data) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${API_BASE}${path}`,
      method,
      data,
      header: buildHeaders(data ? { 'Content-Type': 'application/json' } : {}),
      success(res) {
        const detail = res.data && res.data.detail
        const message = typeof detail === 'string' ? detail : detail && detail.message
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data)
        } else if (res.statusCode === 401) {
          reject(unauthorized(message))
        } else if (res.statusCode === 403) {
          reject(forbidden(message))
        } else if (res.statusCode === 429 && detail &&
          (detail.code === 'QUOTA_EXCEEDED' ||
            (typeof detail === 'string' && /^今日对话(额度|次数)已用完/.test(detail)))) {
          const err = new Error(message || '今日对话额度已用完')
          err.code = 'QUOTA_EXCEEDED'
          err.quota = detail.quota || null
          reject(err)
        } else {
          const err = new Error(message || '请求失败，请稍后重试')
          reject(err)
        }
      },
      fail() {
        reject(new Error('网络连接失败'))
      },
    })
  })
}

function downloadAudio(path) {
  return new Promise((resolve, reject) => {
    wx.downloadFile({
      url: `${API_BASE}${path}`,
      header: buildHeaders(),
      success(res) {
        if (res.statusCode === 401) return reject(unauthorized())
        if (res.statusCode === 403) return reject(forbidden())
        if (res.statusCode === 200 && res.tempFilePath) {
          resolve(res.tempFilePath)
        } else {
          reject(new Error('语音加载失败'))
        }
      },
      fail() {
        reject(new Error('语音下载失败'))
      },
    })
  })
}

function uploadDrillAudio(questionId, filePath) {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${API_BASE}/api/drills/score-audio`,
      filePath,
      name: 'file',
      header: buildHeaders(),
      formData: {
        question_id: questionId,
        mime_type: 'audio/mpeg',
      },
      success(res) {
        if (res.statusCode === 401) return reject(unauthorized())
        let body = {}
        try {
          body = JSON.parse(res.data || '{}')
        } catch (e) {}
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body)
        } else if (res.statusCode === 403) {
          reject(forbidden(body.detail))
        } else {
          reject(new Error(body.detail || `评分失败 (${res.statusCode})`))
        }
      },
      fail() {
        reject(new Error('上传失败'))
      },
    })
  })
}

module.exports = {
  redirectIfUnauthorized,
  getToken,
  saveAuth,
  getUsername,
  loadPrefs,
  savePrefs,
  authStatus: () => request('/api/auth/status'),
  wechatLogin: (code) => request('/api/auth/wechat', 'POST', { code }),
  logout: () => request('/api/auth/logout', 'POST'),
  getHome: (language) => request(`/api/home?language=${encodeURIComponent(language)}`),
  listVoices: (language) => request(`/api/voices?language=${encodeURIComponent(language)}`),
  createScenario: (payload) => request('/api/scenarios', 'POST', payload),
  createSession: (payload) => request('/api/sessions', 'POST', payload),
  prepareAdReward: () => request('/api/quota/ad/prepare', 'POST'),
  claimAdReward: (ticket) => request('/api/quota/ad/claim', 'POST', { ticket }),
  listSessions: () => request('/api/sessions'),
  getSession: (id) => request(`/api/sessions/${id}`),
  getOrCreateReview: (id) => request(`/api/sessions/${id}/review`, 'POST'),
  translateTurn: (sessionId, turnIndex) =>
    request(`/api/sessions/${sessionId}/turns/${turnIndex}/translate`, 'POST'),
  hintTurn: (sessionId, turnIndex) =>
    request(`/api/sessions/${sessionId}/turns/${turnIndex}/hint`, 'POST'),
  listExpressions: () => request('/api/expressions'),
  listDrills: (language, level) =>
    request(`/api/drills?language=${encodeURIComponent(language)}&level=${level}`),
  downloadDrillAudio: (questionId, level, voice) => {
    const vq = voice ? `&voice=${encodeURIComponent(voice)}` : ''
    return downloadAudio(`/api/drills/${encodeURIComponent(questionId)}/audio?level=${level}${vq}`)
  },
  uploadDrillAudio,
  completeDrill: (payload) => request('/api/drills/complete', 'POST', payload),
}
