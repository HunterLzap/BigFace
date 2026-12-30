export type NavSection =
  | 'overview'
  | 'users'
  | 'topics'
  | 'logs'
  | 'llm'
  | 'asr'
  | 'tts'
  | 'voices'
  | 'system'

export interface AdminConfig {
  fallback_llm_base_url?: string
  fallback_llm_api_key_masked?: string
  fallback_llm_has_key?: boolean
  fallback_llm_model?: string
  llm_max_concurrency?: number
  default_daily_turn_limit?: number
  ad_unit_id?: string
  ad_reward_turns?: number
  ad_daily_max_views?: number
  llm_base_url: string
  llm_api_key_masked: string
  llm_has_key: boolean
  llm_model: string
  asr_base_url: string
  asr_api_key_masked: string
  asr_has_key: boolean
  asr_model: string
  tts_provider: string
  tts_base_url: string
  tts_api_key_masked: string
  tts_has_key: boolean
  tts_model: string
  tts_voice: string
  wechat_app_id?: string
  wechat_app_secret_masked?: string
  wechat_has_secret?: boolean
}

export interface AdminUsage {
  total_tokens: number
  cached_tokens: number
  cache_hit_rate: number
  sessions_count: number
  user_turns_count: number
}

export interface ClonedVoice {
  id: string
  name: string
  voice_ref: string
  audio_path: string | null
  created_at: string
}

export interface AdminSystemStatus {
  llm_ready: boolean
  fallback_llm_ready: boolean
  asr_ready: boolean
  tts_ready: boolean
  wechat_ready: boolean
  ad_ready: boolean
  topic_bank_total: number
}

export interface AdminDashboard {
  overview: {
    total_users: number
    wechat_users: number
    active_users_today: number
    new_users_today: number
    sessions_today: number
    turns_today: number
    tokens_today: number
    ad_views_today: number
  }
  system_status?: AdminSystemStatus
  daily_7d: Array<{
    date: string
    new_users: number
    active_users: number
    sessions: number
    turns: number
    tokens: number
    ad_views: number
  }>
  upstream_today: {
    llm_total: number
    llm_ok: number
    llm_error: number
    llm_rate_limited: number
    llm_fallback: number
    llm_avg_latency_ms: number
    llm_success_rate: number
  }
  languages: Array<{ code: string; name: string; sessions: number; turns: number }>
  top_users: Array<{
    id: string
    username: string
    nickname?: string | null
    avatar_url?: string | null
    auth_type: string
    status: string
    sessions_count: number
    turns_today: number
    total_tokens: number
  }>
}

export interface AdminData {
  config: AdminConfig
  usage: AdminUsage
  voices: ClonedVoice[]
  dashboard?: AdminDashboard
}

export const ADMIN_INPUT_CLASS =
  'w-full rounded-2xl bg-[#FAFAF8] px-4 py-3 text-sm text-[#1F2937] outline-none border border-[#ECEEE9] focus:border-[#58CC02] focus:bg-white transition-colors'

export function adminApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const base = window.location.pathname.replace(/\/admin\/?$/, '')
  return `${base}${path}`
}
