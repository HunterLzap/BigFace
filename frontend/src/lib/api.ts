export interface LevelInfo {
  level: number
  cefr: string
  label: string
  exam_ref: string
}

export interface LanguageProgress {
  current_level: number
  completed_slots: number
  slots_per_level: number
  exam_ready: boolean
}

export interface LanguageItem {
  code: string
  name: string
  native_name: string
  progress: LanguageProgress
  levels: LevelInfo[]
}

export interface ScenarioItem {
  id: string
  title: string
  language: string
  level: number
  system_prompt: string
  opening_line?: string | null
  is_preset: number
}

export interface SummaryStats {
  streak_days: number
  today_sentences: number
  learned_sentences: number
}

export interface HomeData {
  language: string
  languages: LanguageItem[]
  progress: LanguageProgress
  scenarios: ScenarioItem[]
  stats: SummaryStats
}

export interface SessionMeta {
  session_id: string
  scenario_id?: string | null
  scenario_title: string
  language: string
  level: number
  mode: 'practice' | 'exam'
}

export interface ReviewHighlight {
  turn_index: number
  original: string
  better: string
  reason_zh: string
  pronunciation_tip?: string
}

export interface ReviewDetailPoint {
  label: string
  content: string
}

export interface ExamResult {
  passed: boolean
  overall_score: number
  dimensions: {
    comprehension: number
    fluency: number
    accuracy: number
    expression: number
  }
  verdict_zh: string
}

export interface ReviewData {
  topic_title_zh?: string
  summary_zh: string
  details?: ReviewDetailPoint[]
  highlights: ReviewHighlight[]
  exam?: ExamResult
}

export interface TurnItem {
  turn_index: number
  role: 'user' | 'assistant'
  transcript: string
  translation_zh?: string | null
  correction?: ReviewHighlight | null
  created_at: string
}

export interface SessionDetail {
  session: {
    id: string
    scenario_title: string
    language: string
    level: number
    mode: 'practice' | 'exam'
    status: string
    exam_passed: boolean | null
    started_at: string
    ended_at: string | null
    review: ReviewData | null
  }
  turns: TurnItem[]
}

export interface SessionListItem {
  id: string
  scenario_title: string
  topic_preview?: string
  language: string
  level: number
  mode: 'practice' | 'exam'
  status: string
  exam_passed: boolean | null
  started_at: string
  ended_at: string | null
  user_turns: number
  summary_zh: string
}

export interface LearnedExpression {
  session_id: string
  language: string
  level: number
  original: string
  better: string
  reason_zh: string
  date: string
}

export interface DrillQuestion {
  id: string
  language: string
  level: number
  prompt: string
  prompt_zh: string
  sample_answer: string
}

export interface DrillScoreResult {
  score: number
  passed: boolean
  transcript: string
  sample_answer: string
  feedback_zh: string
}

export interface ReplyHint {
  text: string
  zh: string
}

export interface VoiceOption {
  id: string
  label: string
}

const CODE_STORAGE_KEY = 'bigface_access_code'
const USER_TOKEN_KEY = 'bigface_user_token'

export function getSavedAccessCode(): string {
  return localStorage.getItem(CODE_STORAGE_KEY) || ''
}

export function saveAccessCode(code: string): void {
  localStorage.setItem(CODE_STORAGE_KEY, code.trim())
}

export function getSavedUserToken(): string {
  return localStorage.getItem(USER_TOKEN_KEY) || ''
}

export function saveUserToken(token: string): void {
  if (token) {
    localStorage.setItem(USER_TOKEN_KEY, token.trim())
  } else {
    localStorage.removeItem(USER_TOKEN_KEY)
  }
}

export function resolveAppUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\/+/, '')
  const baseHref = window.location.href.split(/[?#]/)[0]
  const dirHref = baseHref.endsWith('/') ? baseHref : `${baseHref}/`
  return new URL(clean, dirHref).toString()
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {})
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json')
  }
  const code = getSavedAccessCode()
  if (code) {
    headers.set('X-Access-Code', code)
  }
  const userToken = getSavedUserToken()
  if (userToken) {
    headers.set('X-User-Token', userToken)
  }

  const res = await fetch(resolveAppUrl(path), { ...init, headers, credentials: 'same-origin' })
  if (!res.ok) {
    let msg = `请求失败 (${res.status})`
    try {
      const body = await res.json()
      if (body?.detail) msg = body.detail
    } catch {
      // ignore
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export const api = {
  authStatus: () =>
    request<{
      mode: 'user' | 'code' | 'open'
      required: boolean
      authenticated: boolean
      user: { id: string; username: string } | null
    }>('/api/auth/status'),
  login: (username: string, password: string) =>
    request<{ ok: boolean; token: string; user: { id: string; username: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  health: () => request<{ ok: boolean; version?: string }>('/api/health'),
  verifyCode: (code: string) =>
    request<{ ok: boolean }>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  getHome: (language: string) => request<HomeData>(`/api/home?language=${encodeURIComponent(language)}`),
  listVoices: (language: string) =>
    request<{ provider: string; voices: VoiceOption[] }>(
      `/api/voices?language=${encodeURIComponent(language)}`,
    ),
  createScenario: (payload: { title: string; language: string; level: number }) =>
    request<ScenarioItem>('/api/scenarios', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createSession: (payload: {
    language: string
    level: number
    scenario_id?: string | null
    custom_topic?: string | null
    mode: 'practice' | 'exam'
  }) =>
    request<SessionMeta>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listSessions: () => request<{ sessions: SessionListItem[] }>('/api/sessions'),
  getSession: (id: string) => request<SessionDetail>(`/api/sessions/${id}`),
  getOrCreateReview: (id: string) =>
    request<{ review: ReviewData }>(`/api/sessions/${id}/review`, { method: 'POST' }),
  translateTurn: (sessionId: string, turnIndex: number) =>
    request<{ translation_zh: string }>(
      `/api/sessions/${sessionId}/turns/${turnIndex}/translate`,
      { method: 'POST' },
    ),
  hintTurn: (sessionId: string, turnIndex: number) =>
    request<{ hints: ReplyHint[] }>(
      `/api/sessions/${sessionId}/turns/${turnIndex}/hint`,
      { method: 'POST' },
    ),
  listExpressions: () => request<{ expressions: LearnedExpression[] }>('/api/expressions'),
  listDrills: (language: string, level: number) =>
    request<{ questions: DrillQuestion[] }>(
      `/api/drills?language=${encodeURIComponent(language)}&level=${level}`,
    ),
  fetchDrillAudio: async (questionId: string, level: number, voice = ''): Promise<ArrayBuffer> => {
    const headers = new Headers()
    const code = getSavedAccessCode()
    if (code) headers.set('X-Access-Code', code)
    const userToken = getSavedUserToken()
    if (userToken) headers.set('X-User-Token', userToken)
    const vq = voice ? `&voice=${encodeURIComponent(voice)}` : ''
    const res = await fetch(resolveAppUrl(`/api/drills/${encodeURIComponent(questionId)}/audio?level=${level}${vq}`), {
      headers,
      credentials: 'same-origin',
    })
    if (!res.ok) throw new Error('语音加载失败')
    return res.arrayBuffer()
  },
  scoreDrillAudio: async (questionId: string, blob: Blob, mimeType: string): Promise<DrillScoreResult> => {
    const form = new FormData()
    form.append('question_id', questionId)
    form.append('mime_type', mimeType)
    form.append('file', blob, 'speech.audio')
    const headers = new Headers()
    const code = getSavedAccessCode()
    if (code) headers.set('X-Access-Code', code)
    const userToken = getSavedUserToken()
    if (userToken) headers.set('X-User-Token', userToken)
    const res = await fetch(resolveAppUrl('/api/drills/score-audio'), {
      method: 'POST',
      headers,
      body: form,
      credentials: 'same-origin',
    })
    if (!res.ok) {
      let msg = `评分失败 (${res.status})`
      try {
        const body = await res.json()
        if (body?.detail) msg = body.detail
      } catch {
        // ignore
      }
      throw new Error(msg)
    }
    return res.json() as Promise<DrillScoreResult>
  },
  completeDrill: (payload: { language: string; level: number; passed_count: number }) =>
    request<{ slot_incremented: boolean }>('/api/drills/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
}
