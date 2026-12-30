const { API_BASE } = require('../config')

const TOKEN_KEY = 'bigface_user_token'
const USERNAME_KEY = 'bigface_username'
const USER_KEY = 'bigface_user_profile'
const PREFS_KEY = 'bigface_learner_prefs'
const SELECTED_LANG_KEY = 'bigface_selected_language'

const DEFAULT_PREFS = {
  volume: 1.0,
  playbackRate: 1.0,
  autoSubtitle: false,
  voiceOverride: '',
}

function normalizeUser(user) {
  if (!user || typeof user !== 'object') return null
  return {
    id: user.id || '',
    username: user.username || '',
    nickname: user.nickname || '',
    avatar_url: user.avatar_url || '',
  }
}

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || ''
}

function saveUser(user) {
  const normalized = normalizeUser(user)
  if (normalized) {
    wx.setStorageSync(USER_KEY, normalized)
    wx.setStorageSync(USERNAME_KEY, normalized.username)
  } else {
    wx.removeStorageSync(USER_KEY)
    wx.removeStorageSync(USERNAME_KEY)
  }
}

function getUser() {
  const stored = wx.getStorageSync(USER_KEY)
  if (stored && typeof stored === 'object') return normalizeUser(stored)
  const username = wx.getStorageSync(USERNAME_KEY) || ''
  if (username) return { id: '', username, nickname: '', avatar_url: '' }
  return null
}

function getDisplayName(user) {
  const nick = user && typeof user.nickname === 'string' ? user.nickname.trim() : ''
  return nick || '微信学习者'
}

function avatarFullUrl(url) {
  if (!url || typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `${API_BASE}${trimmed.startsWith('/') ? '' : '/'}${trimmed}`
}

function saveAuth(token, userOrUsername) {
  if (token) {
    wx.setStorageSync(TOKEN_KEY, token)
    if (userOrUsername && typeof userOrUsername === 'object') {
      saveUser(userOrUsername)
    } else {
      const username = userOrUsername || ''
      wx.setStorageSync(USERNAME_KEY, username)
      if (username) {
        wx.setStorageSync(USER_KEY, { id: '', username, nickname: '', avatar_url: '' })
      } else {
        wx.removeStorageSync(USER_KEY)
      }
    }
  } else {
    wx.removeStorageSync(TOKEN_KEY)
    wx.removeStorageSync(USERNAME_KEY)
    wx.removeStorageSync(USER_KEY)
  }
}

function getUsername() {
  const user = getUser()
  return (user && user.username) || wx.getStorageSync(USERNAME_KEY) || ''
}

function getSelectedLanguage() {
  return wx.getStorageSync(SELECTED_LANG_KEY) || ''
}

function saveSelectedLanguage(code) {
  if (code) {
    wx.setStorageSync(SELECTED_LANG_KEY, code)
  } else {
    wx.removeStorageSync(SELECTED_LANG_KEY)
  }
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
          if (res.statusCode === 503 && detail && detail.code) err.code = detail.code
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
          reject(new Error(body.detail || '评分失败，请稍后重试'))
        }
      },
      fail() {
        reject(new Error('上传失败'))
      },
    })
  })
}

function uploadAvatar(filePath) {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${API_BASE}/api/user/avatar`,
      filePath,
      name: 'file',
      header: buildHeaders(),
      success(res) {
        if (res.statusCode === 401) return reject(unauthorized())
        let body = {}
        try {
          body = JSON.parse(res.data || '{}')
        } catch (e) {}
        const detail = body.detail
        const message = typeof detail === 'string' ? detail : detail && detail.message
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(body)
        } else if (res.statusCode === 403) {
          reject(forbidden(message))
        } else {
          reject(new Error(message || '头像上传失败，请稍后重试'))
        }
      },
      fail() {
        reject(new Error('头像上传失败，请稍后重试'))
      },
    })
  })
}

function getTurnHints(sessionId, turnIndex) {
  return request(`/api/sessions/${sessionId}/turns/${turnIndex}/hint`, 'POST')
}

module.exports = {
  redirectIfUnauthorized,
  getToken,
  saveAuth,
  saveUser,
  getUser,
  getDisplayName,
  avatarFullUrl,
  getUsername,
  getSelectedLanguage,
  saveSelectedLanguage,
  loadPrefs,
  savePrefs,
  authStatus: () => request('/api/auth/status'),
  wechatLogin: (code) => request('/api/auth/wechat', 'POST', { code }),
  logout: () => request('/api/auth/logout', 'POST'),
  updateProfile: (payload) => request('/api/user/profile', 'PATCH', payload),
  uploadAvatar,
  getHome: (language) => request(`/api/home?language=${encodeURIComponent(language)}`),
  listVoices: (language) => request(`/api/voices?language=${encodeURIComponent(language)}`),
  createScenario: (payload) => request('/api/scenarios', 'POST', payload),
  createSession: (payload) => request('/api/sessions', 'POST', payload),
  getFeaturedTopics: (language, level, limit = 6) =>
    request(`/api/topics/featured?language=${encodeURIComponent(language)}&level=${level}&limit=${limit}`),
  getStuckLines: (id) => request(`/api/sessions/${encodeURIComponent(id)}/stuck-lines`),
  listPhrases: (language = '', limit = 50, offset = 0) =>
    request(`/api/phrases?language=${encodeURIComponent(language)}&limit=${limit}&offset=${offset}`),
  savePhrase: (payload) => request('/api/phrases', 'POST', payload),
  deletePhrase: (id) => request(`/api/phrases/${encodeURIComponent(id)}`, 'DELETE'),
  downloadPhraseAudio: (id) => downloadAudio(`/api/phrases/${encodeURIComponent(id)}/audio`),
  prepareAdReward: () => request('/api/quota/ad/prepare', 'POST'),
  claimAdReward: (ticket) => request('/api/quota/ad/claim', 'POST', { ticket }),
  listSessions: () => request('/api/sessions'),
  getSession: (id) => request(`/api/sessions/${id}`),
  getOrCreateReview: (id) => request(`/api/sessions/${id}/review`, 'POST'),
  translateTurn: (sessionId, turnIndex) =>
    request(`/api/sessions/${sessionId}/turns/${turnIndex}/translate`, 'POST'),
  hintTurn: getTurnHints,
  getTurnHints,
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
