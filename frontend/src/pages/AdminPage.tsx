import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Trash2, Upload } from 'lucide-react'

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

interface ClonedVoice {
  id: string
  name: string
  voice_ref: string
  audio_path: string | null
  created_at: string
}

interface AdminData {
  config: AdminConfig
  usage: AdminUsage
  voices: ClonedVoice[]
}

function adminApiUrl(path: string): string {
  const base = window.location.pathname.replace(/\/admin\/?$/, '')
  return `${base}${path}`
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
  const [voiceName, setVoiceName] = useState('')
  const [uploadingVoice, setUploadingVoice] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)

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

  const handleUploadVoice = async (file: File) => {
    const label = voiceName.trim() || file.name.replace(/\.[^.]+$/, '')
    setUploadingVoice(true)
    setError('')
    try {
      const fd = new FormData()
      fd.append('name', label)
      fd.append('file', file)
      const res = await fetch(adminApiUrl('/api/admin/voices/upload'), {
        method: 'POST',
        credentials: 'same-origin',
        body: fd,
      })
      if (!res.ok) throw new Error('上传失败')
      const updated = (await res.json()) as AdminData
      applyData(updated)
      setVoiceName('')
      if (updated.voices[0]) {
        setForm((prev) => ({ ...prev, tts_voice: updated.voices[0].voice_ref }))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploadingVoice(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleDeleteVoice = async (id: string) => {
    const res = await fetch(adminApiUrl(`/api/admin/voices/${id}`), {
      method: 'DELETE',
      credentials: 'same-origin',
    })
    if (res.ok) {
      applyData(await res.json())
    }
  }

  if (!authChecked) {
    return <div className="h-full bg-[#FAFAF8]" />
  }

  if (!authenticated) {
    return (
      <div className="mx-auto flex h-full w-full max-w-sm flex-col items-center justify-center px-8">
        <h1 className="text-2xl font-extrabold text-[#1F2937]">云端控制台</h1>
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
      <header className="pt-4 pb-6 text-center">
        <h1 className="text-lg font-extrabold text-[#1F2937]">BigFace 云端控制台</h1>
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
        {/* LLM */}
        <section className="rounded-3xl bg-white p-5 space-y-3 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <div className="text-sm font-bold text-[#1F2937]">文本模型</div>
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

        {/* TTS + Cloned Voices */}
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

          {/* Cloned voice upload & selection (when using external TTS) */}
          {(form.tts_provider || 'edge') !== 'edge' && (
            <div className="pt-2 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  placeholder="克隆音色名称"
                  className="flex-1 rounded-2xl bg-[#FAFAF8] px-3.5 py-2.5 text-xs text-[#1F2937] outline-none"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) handleUploadVoice(f)
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingVoice}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-[#1F2937] px-3.5 py-2.5 text-xs font-bold text-white active:scale-95 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingVoice ? '上传中' : '上传参考音'}
                </button>
              </div>

              {data && data.voices.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {data.voices.map((v) => {
                    const active = form.tts_voice === v.voice_ref
                    return (
                      <div
                        key={v.id}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${
                          active ? 'bg-[#58CC02] text-white' : 'bg-[#FAFAF8] text-[#4B5563]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, tts_voice: v.voice_ref })}
                        >
                          {v.name}
                        </button>
                        <button
                          type="button"
                          aria-label="删除音色"
                          onClick={() => handleDeleteVoice(v.id)}
                          className="opacity-70 hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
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
