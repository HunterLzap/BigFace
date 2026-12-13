import { useEffect, useState } from 'react'
import { ArrowLeft, Check, ChevronDown, ChevronUp } from 'lucide-react'

interface AdminConfig {
  llm_base_url: string
  llm_api_key_masked: string
  llm_has_key: boolean
  llm_model: string
  review_llm_base_url: string
  review_llm_api_key_masked: string
  review_llm_has_key: boolean
  review_llm_model: string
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
}

interface AdminUsage {
  total_tokens: number
  cached_tokens: number
  cache_hit_rate: number
  sessions_count: number
  user_turns_count: number
}

interface AdminData {
  config: AdminConfig
  usage: AdminUsage
}

function getBasePath(): string {
  return window.location.pathname.replace(/\/admin\/?$/, '')
}

function adminApiUrl(path: string): string {
  return `${getBasePath()}${path}`
}

const TTS_TABS = [
  { value: 'edge', label: '内置语音' },
  { value: 'mimo', label: 'Chat Audio' },
  { value: 'openai', label: 'Speech' },
] as const

export function AdminPage() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')

  const [data, setData] = useState<AdminData | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [showReviewOverride, setShowReviewOverride] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  const applyData = (res: AdminData) => {
    setData(res)
    setForm({
      llm_base_url: res.config.llm_base_url || '',
      llm_api_key: '',
      llm_model: res.config.llm_model || '',
      review_llm_base_url: res.config.review_llm_base_url || '',
      review_llm_api_key: '',
      review_llm_model: res.config.review_llm_model || '',
      asr_base_url: res.config.asr_base_url || '',
      asr_api_key: '',
      asr_model: res.config.asr_model || '',
      tts_provider: res.config.tts_provider || 'edge',
      tts_base_url: res.config.tts_base_url || '',
      tts_api_key: '',
      tts_model: res.config.tts_model || '',
      tts_voice: res.config.tts_voice || '',
    })
    if (res.config.review_llm_model || res.config.review_llm_base_url || res.config.review_llm_has_key) {
      setShowReviewOverride(true)
    }
  }

  const loadSettings = async () => {
    const res = await fetch(adminApiUrl('/api/admin/settings'), { credentials: 'same-origin' })
    if (!res.ok) throw new Error('加载失败')
    applyData(await res.json())
  }

  useEffect(() => {
    fetch(adminApiUrl('/api/admin/auth/status'), { credentials: 'same-origin' })
      .then((r) => r.json())
      .then(async (st: { authenticated: boolean }) => {
        setAuthenticated(st.authenticated)
        setAuthChecked(true)
        if (st.authenticated) {
          await loadSettings()
        }
      })
      .catch(() => setAuthChecked(true))
  }, [])

  const handleLogin = async () => {
    setAuthError('')
    const res = await fetch(adminApiUrl('/api/admin/auth/verify'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ password }),
    })
    if (!res.ok) {
      setAuthError('口令不正确')
      return
    }
    setAuthenticated(true)
    await loadSettings().catch(() => {})
  }

  const handleSave = async () => {
    setSaving(true)
    setError('')
    try {
      const res = await fetch(adminApiUrl('/api/admin/settings'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(form),
      })
      if (!res.ok) throw new Error('保存失败')
      applyData(await res.json())
      setSaved(true)
      window.setTimeout(() => setSaved(false), 1800)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSaving(false)
    }
  }

  if (!authChecked) {
    return <div className="h-full bg-[#FAFAF8]" />
  }

  if (!authenticated) {
    return (
      <div className="mx-auto flex h-full w-full max-w-sm flex-col items-center justify-center px-8">
        <h1 className="text-2xl font-extrabold text-[#1F2937]">控制台</h1>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleLogin()
          }}
          placeholder="管理口令"
          className="mt-8 w-full rounded-2xl bg-white px-5 py-3.5 text-center text-base outline-none shadow-[0_2px_10px_rgba(0,0,0,0.04)] focus:ring-2 focus:ring-[#58CC02]/40"
        />
        {authError && <p className="mt-3 text-xs text-red-500">{authError}</p>}
        <button
          type="button"
          onClick={handleLogin}
          className="mt-5 w-full rounded-2xl bg-[#58CC02] py-3.5 text-base font-bold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5"
        >
          进入
        </button>
      </div>
    )
  }

  const inputClass =
    'w-full rounded-2xl bg-[#FAFAF8] px-4 py-3 text-sm text-[#1F2937] outline-none focus:ring-2 focus:ring-[#58CC02]/40'

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col px-6 safe-top safe-bottom">
      <header className="flex items-center justify-between pt-3 pb-6">
        <a
          href={`${getBasePath() || ''}/`}
          aria-label="返回学习端"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
        >
          <ArrowLeft className="h-5 w-5" />
        </a>
        <h1 className="text-base font-extrabold text-[#1F2937]">云端控制台</h1>
        <div className="w-10" />
      </header>

      {/* Single clean metrics bar */}
      {data && (
        <div className="mb-7 flex items-center justify-around rounded-3xl bg-white px-4 py-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <div className="text-center">
            <div className="text-lg font-extrabold text-[#1F2937]">
              {data.usage.total_tokens.toLocaleString()}
            </div>
            <div className="mt-0.5 text-xs text-[#9CA3AF]">Token</div>
          </div>
          <div className="h-7 w-px bg-[#ECEEE9]" />
          <div className="text-center">
            <div className="text-lg font-extrabold text-[#58CC02]">
              {data.usage.cache_hit_rate}%
            </div>
            <div className="mt-0.5 text-xs text-[#9CA3AF]">缓存命中</div>
          </div>
          <div className="h-7 w-px bg-[#ECEEE9]" />
          <div className="text-center">
            <div className="text-lg font-extrabold text-[#1F2937]">
              {data.usage.sessions_count}
            </div>
            <div className="mt-0.5 text-xs text-[#9CA3AF]">通话</div>
          </div>
        </div>
      )}

      <main className="flex-1 space-y-5 pb-8">
        {/* Chat LLM */}
        <section className="rounded-3xl bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-bold text-[#1F2937]">对话</div>
          <input
            value={form.llm_base_url || ''}
            onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })}
            placeholder="接口地址"
            className={inputClass}
          />
          <input
            value={form.llm_model || ''}
            onChange={(e) => setForm({ ...form, llm_model: e.target.value })}
            placeholder="模型"
            className={inputClass}
          />
          <input
            type="password"
            value={form.llm_api_key || ''}
            onChange={(e) => setForm({ ...form, llm_api_key: e.target.value })}
            placeholder={data?.config.llm_has_key ? data.config.llm_api_key_masked : 'API Key'}
            className={inputClass}
          />

          <button
            type="button"
            onClick={() => setShowReviewOverride((v) => !v)}
            className="flex w-full items-center justify-between pt-2 text-xs font-semibold text-[#6B7280]"
          >
            <span>独立复盘模型</span>
            {showReviewOverride ? (
              <ChevronUp className="h-4 w-4 text-[#9CA3AF]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#9CA3AF]" />
            )}
          </button>

          {showReviewOverride && (
            <div className="space-y-3 pt-1">
              <input
                value={form.review_llm_base_url || ''}
                onChange={(e) => setForm({ ...form, review_llm_base_url: e.target.value })}
                placeholder="接口地址"
                className={inputClass}
              />
              <input
                value={form.review_llm_model || ''}
                onChange={(e) => setForm({ ...form, review_llm_model: e.target.value })}
                placeholder="模型"
                className={inputClass}
              />
              <input
                type="password"
                value={form.review_llm_api_key || ''}
                onChange={(e) => setForm({ ...form, review_llm_api_key: e.target.value })}
                placeholder={
                  data?.config.review_llm_has_key ? data.config.review_llm_api_key_masked : 'API Key'
                }
                className={inputClass}
              />
            </div>
          )}
        </section>

        {/* ASR */}
        <section className="rounded-3xl bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-bold text-[#1F2937]">语音识别</div>
          <input
            value={form.asr_base_url || ''}
            onChange={(e) => setForm({ ...form, asr_base_url: e.target.value })}
            placeholder="接口地址"
            className={inputClass}
          />
          <input
            value={form.asr_model || ''}
            onChange={(e) => setForm({ ...form, asr_model: e.target.value })}
            placeholder="模型"
            className={inputClass}
          />
          <input
            type="password"
            value={form.asr_api_key || ''}
            onChange={(e) => setForm({ ...form, asr_api_key: e.target.value })}
            placeholder={data?.config.asr_has_key ? data.config.asr_api_key_masked : 'API Key'}
            className={inputClass}
          />
        </section>

        {/* TTS */}
        <section className="rounded-3xl bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-[#1F2937]">语音合成</span>
            <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
              {TTS_TABS.map((t) => {
                const active = (form.tts_provider || 'edge') === t.value
                return (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setForm({ ...form, tts_provider: t.value })}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition-all ${
                      active ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
                    }`}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>
          </div>

          {(form.tts_provider || 'edge') !== 'edge' && (
            <>
              <input
                value={form.tts_base_url || ''}
                onChange={(e) => setForm({ ...form, tts_base_url: e.target.value })}
                placeholder="接口地址"
                className={inputClass}
              />
              <input
                value={form.tts_model || ''}
                onChange={(e) => setForm({ ...form, tts_model: e.target.value })}
                placeholder="模型"
                className={inputClass}
              />
              <input
                type="password"
                value={form.tts_api_key || ''}
                onChange={(e) => setForm({ ...form, tts_api_key: e.target.value })}
                placeholder={data?.config.tts_has_key ? data.config.tts_api_key_masked : 'API Key'}
                className={inputClass}
              />
            </>
          )}

          <input
            value={form.tts_voice || ''}
            onChange={(e) => setForm({ ...form, tts_voice: e.target.value })}
            placeholder="音色"
            className={inputClass}
          />
        </section>

        {error && <p className="text-center text-xs text-red-500">{error}</p>}
      </main>

      <footer className="pb-4">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="flex w-full items-center justify-center gap-2 rounded-3xl bg-[#58CC02] py-4 text-base font-extrabold text-white shadow-[0_5px_0_#46A302] active:translate-y-0.5 active:shadow-[0_2px_0_#46A302] disabled:opacity-60"
        >
          {saved ? (
            <>
              <Check className="h-5 w-5" />
              已生效
            </>
          ) : saving ? (
            '保存中...'
          ) : (
            '保存'
          )}
        </button>
      </footer>
    </div>
  )
}
