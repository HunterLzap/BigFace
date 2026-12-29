import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AudioLines,
  Check,
  ChevronDown,
  Cpu,
  ListOrdered,
  Mic,
  Play,
  RefreshCw,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react'

import { AdminOverview, type AdminDashboard } from './AdminOverview'

interface AdminConfig {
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

interface DetectedVoice {
  id: string
  label: string
  locale: string
}

interface AdminData {
  config: AdminConfig
  usage: AdminUsage
  voices: ClonedVoice[]
  dashboard?: AdminDashboard
}

interface ApiLogItem {
  id: number
  kind: string
  model: string
  status: string
  latency_ms: number
  prompt_tokens: number
  cached_tokens: number
  completion_tokens: number
  finish_reason: string | null
  detail: string | null
  created_at: string
}

type NavSection = 'overview' | 'logs' | 'llm' | 'asr' | 'tts' | 'voices' | 'users'

function adminApiUrl(path: string): string {
  const base = window.location.pathname.replace(/\/admin\/?$/, '')
  return `${base}${path}`
}

const TTS_PROTOCOLS = [
  { value: 'edge', label: 'Edge' },
  { value: 'mimo', label: 'Chat Audio' },
  { value: 'openai', label: 'Speech' },
] as const

const inputClass =
  'w-full rounded-2xl bg-[#FAFAF8] px-4 py-3 text-sm text-[#1F2937] outline-none border border-[#ECEEE9] focus:border-[#58CC02] focus:bg-white transition-colors'

export function AdminPage() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')

  const [section, setSection] = useState<NavSection>('overview')
  const [modelsOpen, setModelsOpen] = useState(true)

  const [data, setData] = useState<AdminData | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    if (!savedNotice) return
    const timer = window.setTimeout(() => setSavedNotice(false), 1800)
    return () => window.clearTimeout(timer)
  }, [savedNotice])

  // Per-model test status
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)

  // Voice auto-detection & picker
  const [detectedVoices, setDetectedVoices] = useState<DetectedVoice[]>([])
  const [detectingVoices, setDetectingVoices] = useState(false)
  const [voiceFilter, setVoiceFilter] = useState('')

  // Cloned voice upload
  const [voiceName, setVoiceName] = useState('')
  const [uploadingVoice, setUploadingVoice] = useState(false)
  const [userRevision, setUserRevision] = useState(0)
  // API call logs
  const [logs, setLogs] = useState<ApiLogItem[]>([])
  const [logsTotal, setLogsTotal] = useState(0)
  const [logKindFilter, setLogKindFilter] = useState('')
  const [loadingLogs, setLoadingLogs] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null)

  const applyData = (res: AdminData) => {
    setData(res)
    setForm({
      asr_base_url: res.config.asr_base_url || '',
      asr_api_key: '',
      asr_model: res.config.asr_model || '',
      tts_provider: res.config.tts_provider || 'edge',
      tts_base_url: res.config.tts_base_url || '',
      tts_api_key: '',
      tts_model: res.config.tts_model || '',
      tts_voice: res.config.tts_voice || '',
    })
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

  const switchSection = (next: NavSection) => {
    setSection(next)
    setTestResult(null)
    setSavedNotice(false)
  }

  const detectVoices = async (overrideProvider?: string) => {
    const provider = overrideProvider || form.tts_provider || 'edge'
    setDetectingVoices(true)
    try {
      const res = await fetch(adminApiUrl('/api/admin/tts/voices'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          provider,
          base_url: form.tts_base_url || '',
          api_key: form.tts_api_key || '',
        }),
      })
      if (res.ok) {
        const body = (await res.json()) as { voices: DetectedVoice[] }
        setDetectedVoices(body.voices)
      }
    } finally {
      setDetectingVoices(false)
    }
  }

  const loadLogs = async (kind = logKindFilter) => {
    setLoadingLogs(true)
    try {
      const q = kind ? `?kind=${encodeURIComponent(kind)}` : ''
      const res = await fetch(adminApiUrl(`/api/admin/logs${q}`), { credentials: 'same-origin' })
      if (res.ok) {
        const body = (await res.json()) as { total: number; logs: ApiLogItem[] }
        setLogs(body.logs)
        setLogsTotal(body.total)
      }
    } finally {
      setLoadingLogs(false)
    }
  }

  // Auto-detect voices whenever entering TTS tab or switching TTS protocol
  useEffect(() => {
    if (authenticated && section === 'tts') {
      detectVoices(form.tts_provider || 'edge')
    }
    if (authenticated && section === 'logs') {
      loadLogs(logKindFilter)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, section, form.tts_provider, logKindFilter])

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

  const saveSettings = async (fields: string[]) => {
    const payload: Record<string, string> = {}
    for (const k of fields) {
      if (form[k] !== undefined) payload[k] = form[k]
    }
    const res = await fetch(adminApiUrl('/api/admin/settings'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw new Error('保存失败')
    applyData(await res.json())
  }

  const handleSave = async (fields: string[]) => {
    setSaving(true)
    setSavedNotice(false)
    setTestResult(null)
    try {
      await saveSettings(fields)
      setSavedNotice(true)
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '保存失败' })
    } finally {
      setSaving(false)
    }
  }

  const handleTestASR = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch(adminApiUrl('/api/admin/test/asr'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          base_url: form.asr_base_url || '',
          api_key: form.asr_api_key || '',
          model: form.asr_model || '',
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.detail || '测试失败')
      setTestResult({ ok: true, text: `正常 · ${body.latency_ms}ms · "${body.transcript}"` })
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '测试失败' })
    } finally {
      setTesting(false)
    }
  }

  const handleTestTTS = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const t0 = performance.now()
      const res = await fetch(adminApiUrl('/api/admin/test/tts'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          provider: form.tts_provider || 'edge',
          base_url: form.tts_base_url || '',
          api_key: form.tts_api_key || '',
          model: form.tts_model || '',
          voice: form.tts_voice || '',
        }),
      })
      if (!res.ok) {
        let msg = '测试失败'
        try {
          const errBody = await res.json()
          if (errBody.detail) msg = errBody.detail
        } catch {
          // ignore
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      const ms = Math.round(performance.now() - t0)
      const url = URL.createObjectURL(blob)
      if (audioPreviewRef.current) {
        audioPreviewRef.current.pause()
      }
      const audio = new Audio(url)
      audioPreviewRef.current = audio
      audio.play().catch(() => {})
      setTestResult({ ok: true, text: `试听播放中 · ${ms}ms` })
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '测试失败' })
    } finally {
      setTesting(false)
    }
  }

  const handleUploadVoice = async (file: File) => {
    const label = voiceName.trim() || file.name.replace(/\.[^.]+$/, '')
    setUploadingVoice(true)
    setTestResult(null)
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
      applyData(await res.json())
      setVoiceName('')
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '上传失败' })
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
        <h1 className="text-2xl font-extrabold text-[#1F2937]">BigFace Console</h1>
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

  const filteredVoices = detectedVoices.filter((v) => {
    if (!voiceFilter.trim()) return true
    const q = voiceFilter.toLowerCase()
    return v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)
  })

  return (
    <div className="flex min-h-screen w-full flex-col md:flex-row bg-[#FAFAF8] text-[#1F2937]">
      {/* Classic Left Sidebar */}
      <aside className="flex shrink-0 flex-col border-r border-[#ECEEE9] bg-white px-3 py-2 md:w-52 md:px-4 md:py-6 lg:w-60">
        <div className="hidden px-3 pb-6 md:block">
          <div className="text-lg font-extrabold tracking-tight text-[#1F2937]">BigFace</div>
        </div>

        <nav className="flex flex-1 overflow-x-auto whitespace-nowrap text-sm font-semibold md:block md:space-y-1 [&_svg]:max-md:hidden [&_button]:max-md:w-auto">
          <button
            type="button"
            onClick={() => switchSection('overview')}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
              section === 'overview'
                ? 'bg-[#58CC02]/12 text-[#3F9700]'
                : 'text-[#4B5563] hover:bg-[#FAFAF8]'
            }`}
          >
            <Activity className="h-4 w-4" />
            <span>概览</span>
          </button>

          <button
            type="button"
            onClick={() => switchSection('logs')}
            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
              section === 'logs'
                ? 'bg-[#58CC02]/12 text-[#3F9700]'
                : 'text-[#4B5563] hover:bg-[#FAFAF8]'
            }`}
          >
            <ListOrdered className="h-4 w-4" />
            <span>调用记录</span>
          </button>

          {/* Models Group with Submenu */}
          <div className="max-md:contents md:pt-2">
            <button
              type="button"
              onClick={() => setModelsOpen((v) => !v)}
              className="hidden w-full items-center justify-between md:flex rounded-xl px-3 py-2 text-xs font-bold text-[#9CA3AF] hover:text-[#4B5563]"
            >
              <span>模型</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${modelsOpen ? '' : '-rotate-90'}`}
              />
            </button>

            <div className={`max-md:contents md:mt-1 md:space-y-1 md:pl-2 ${modelsOpen ? '' : 'md:hidden'}`}>
              <button
                type="button"
                onClick={() => switchSection('llm')}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  section === 'llm'
                    ? 'bg-[#58CC02]/12 text-[#3F9700]'
                    : 'text-[#4B5563] hover:bg-[#FAFAF8]'
                }`}
              >
                <Cpu className="h-4 w-4" />
                <span>LLM</span>
              </button>
              <button
                type="button"
                onClick={() => switchSection('asr')}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  section === 'asr'
                    ? 'bg-[#58CC02]/12 text-[#3F9700]'
                    : 'text-[#4B5563] hover:bg-[#FAFAF8]'
                }`}
              >
                <Mic className="h-4 w-4" />
                <span>ASR</span>
              </button>
              <button
                type="button"
                onClick={() => switchSection('tts')}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                  section === 'tts'
                    ? 'bg-[#58CC02]/12 text-[#3F9700]'
                    : 'text-[#4B5563] hover:bg-[#FAFAF8]'
                }`}
              >
                <Volume2 className="h-4 w-4" />
                <span>TTS</span>
              </button>
            </div>
          </div>

          <div className="max-md:contents md:pt-2 md:space-y-1">
            <button
              type="button"
              onClick={() => switchSection('voices')}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                section === 'voices'
                  ? 'bg-[#58CC02]/12 text-[#3F9700]'
                  : 'text-[#4B5563] hover:bg-[#FAFAF8]'
              }`}
            >
              <AudioLines className="h-4 w-4" />
              <span>音色库</span>
            </button>
            <button
              type="button"
              onClick={() => switchSection('users')}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                section === 'users'
                  ? 'bg-[#58CC02]/12 text-[#3F9700]'
                  : 'text-[#4B5563] hover:bg-[#FAFAF8]'
              }`}
            >
              <Users className="h-4 w-4" />
              <span>用户</span>
            </button>
          </div>
        </nav>
      </aside>

      {/* Main Content Workspace */}
      <main className="min-w-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6 lg:px-10 lg:py-9">
        <div className={section === 'logs' ? 'mx-auto max-w-5xl' : section === 'users' || section === 'overview' ? 'mx-auto max-w-4xl' : 'mx-auto max-w-2xl'}>
          {section === 'logs' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h2 className="text-xl font-extrabold text-[#1F2937]">调用记录</h2>
                  <span className="text-xs font-semibold text-[#9CA3AF]">共 {logsTotal} 条</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
                    {[
                      { value: '', label: '全部' },
                      { value: 'llm', label: 'LLM' },
                      { value: 'asr', label: 'ASR' },
                      { value: 'tts', label: 'TTS' },
                    ].map((t) => (
                      <button
                        key={t.value || 'all'}
                        type="button"
                        onClick={() => setLogKindFilter(t.value)}
                        className={`rounded-full px-3 py-1 text-xs font-bold ${
                          logKindFilter === t.value
                            ? 'bg-white text-[#1F2937] shadow-xs'
                            : 'text-[#6B7280]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={loadingLogs}
                    onClick={() => loadLogs(logKindFilter)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#E5E7EB] px-3.5 py-1.5 text-xs font-bold text-[#4B5563] hover:bg-[#F3F4F6]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                    刷新
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-3xl bg-white shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#F3F4F6] text-[#9CA3AF]">
                      <th className="px-4 py-3.5 font-semibold">时间</th>
                      <th className="px-4 py-3.5 font-semibold">类型</th>
                      <th className="px-4 py-3.5 font-semibold">模型</th>
                      <th className="px-4 py-3.5 font-semibold">状态</th>
                      <th className="px-4 py-3.5 font-semibold">耗时</th>
                      <th className="px-4 py-3.5 font-semibold">输入 / 输出</th>
                      <th className="px-4 py-3.5 font-semibold">缓存</th>
                      <th className="px-4 py-3.5 font-semibold">结束 / 详情</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3F4F6]">
                    {logs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-12 text-center text-[#9CA3AF]">
                          暂无调用记录
                        </td>
                      </tr>
                    ) : (
                      logs.map((row) => (
                        <tr key={row.id} className="hover:bg-[#FAFAF8]">
                          <td className="whitespace-nowrap px-4 py-3 text-[#6B7280]">
                            {row.created_at}
                          </td>
                          <td className="px-4 py-3 font-bold uppercase text-[#4B5563]">
                            {row.kind}
                          </td>
                          <td className="px-4 py-3 font-bold text-[#1F2937]">{row.model}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded-full px-2.5 py-0.5 font-bold ${
                                row.status === 'ok'
                                  ? 'bg-[#58CC02]/15 text-[#3F9700]'
                                  : row.status === 'fallback'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-red-50 text-red-600'
                              }`}
                            >
                              {row.status === 'ok' ? '成功' : row.status === 'fallback' ? '降级' : '失败'}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#4B5563]">
                            {row.latency_ms}ms
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#4B5563]">
                            {row.kind === 'llm'
                              ? `${row.prompt_tokens} / ${row.completion_tokens}`
                              : '-'}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#58CC02] font-semibold">
                            {row.kind === 'llm' ? row.cached_tokens : '-'}
                          </td>
                          <td className="max-w-xs truncate px-4 py-3 text-[#6B7280]">
                            {row.finish_reason ? `[${row.finish_reason}] ` : ''}
                            {row.detail || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {section === 'overview' && data && <AdminOverview usage={data.usage} dashboard={data.dashboard} />}

          {section === 'llm' && data && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold">LLM</h2>
              <SettingsCard title="主对话模型" fields={mainFields} config={data.config} onSaved={setData} model="llm" />
              <SettingsCard title="备用对话模型" fields={fallbackFields} config={data.config} onSaved={setData} model="fallback_llm" />
            </div>
          )}

          {section === 'asr' && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">ASR</h2>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Base URL</label>
                  <input
                    value={form.asr_base_url || ''}
                    onChange={(e) => setForm({ ...form, asr_base_url: e.target.value })}
                    placeholder="https://api.siliconflow.cn/v1"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Model</label>
                  <input
                    value={form.asr_model || ''}
                    onChange={(e) => setForm({ ...form, asr_model: e.target.value })}
                    placeholder="FunAudioLLM/SenseVoiceSmall"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">API Key</label>
                  <input
                    type="password"
                    value={form.asr_api_key || ''}
                    onChange={(e) => setForm({ ...form, asr_api_key: e.target.value })}
                    placeholder={data?.config.asr_has_key ? data.config.asr_api_key_masked : 'sk-...'}
                    className={inputClass}
                  />
                </div>

                {testResult && (
                  <div
                    className={`rounded-2xl px-4 py-3 text-xs font-semibold ${
                      testResult.ok ? 'bg-[#58CC02]/12 text-[#3F9700]' : 'bg-red-50 text-red-600'
                    }`}
                  >
                    {testResult.text}
                  </div>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave(['asr_base_url', 'asr_model', 'asr_api_key'])}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#58CC02] px-6 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5 disabled:opacity-60"
                  >
                    {savedNotice ? (
                      <>
                        <Check className="h-4 w-4" />
                        已保存
                      </>
                    ) : (
                      '保存'
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTestASR}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#FAFAF8] border border-[#E5E7EB] px-5 py-3 text-sm font-bold text-[#1F2937] hover:bg-[#F3F4F6] disabled:opacity-60"
                  >
                    <Play className="h-4 w-4" />
                    {testing ? '测试中...' : '测试 ASR'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'tts' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-extrabold text-[#1F2937]">TTS</h2>
                <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
                  {TTS_PROTOCOLS.map((p) => {
                    const active = (form.tts_provider || 'edge') === p.value
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setForm({ ...form, tts_provider: p.value })}
                        className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
                          active ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
                        }`}
                      >
                        {p.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                {(form.tts_provider || 'edge') !== 'edge' && (
                  <>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Base URL</label>
                      <input
                        value={form.tts_base_url || ''}
                        onChange={(e) => setForm({ ...form, tts_base_url: e.target.value })}
                        placeholder="https://..."
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Model</label>
                      <input
                        value={form.tts_model || ''}
                        onChange={(e) => setForm({ ...form, tts_model: e.target.value })}
                        placeholder="model-id"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">API Key</label>
                      <input
                        type="password"
                        value={form.tts_api_key || ''}
                        onChange={(e) => setForm({ ...form, tts_api_key: e.target.value })}
                        placeholder={data?.config.tts_has_key ? data.config.tts_api_key_masked : 'sk-...'}
                        className={inputClass}
                      />
                    </div>
                  </>
                )}

                {/* Voice auto-detect & clickable picker */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-bold text-[#6B7280]">音色</label>
                    <button
                      type="button"
                      disabled={detectingVoices}
                      onClick={() => detectVoices()}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#58CC02] hover:opacity-80 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${detectingVoices ? 'animate-spin' : ''}`} />
                      {detectingVoices ? '检测中...' : '刷新音色'}
                    </button>
                  </div>

                  <input
                    value={form.tts_voice || ''}
                    onChange={(e) => setForm({ ...form, tts_voice: e.target.value })}
                    placeholder="从下方点选或输入音色 ID"
                    className={inputClass}
                  />

                  {detectedVoices.length > 0 && (
                    <div className="mt-3 rounded-2xl border border-[#ECEEE9] bg-[#FAFAF8] p-3">
                      <input
                        value={voiceFilter}
                        onChange={(e) => setVoiceFilter(e.target.value)}
                        placeholder="筛选音色 (如 en-US / ja-JP / 克隆)"
                        className="mb-2.5 w-full rounded-xl bg-white px-3 py-2 text-xs outline-none border border-[#ECEEE9]"
                      />
                      <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                        {filteredVoices.slice(0, 60).map((v) => {
                          const active = form.tts_voice === v.id
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => setForm({ ...form, tts_voice: v.id })}
                              className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                                active
                                  ? 'bg-[#58CC02] text-white'
                                  : 'bg-white text-[#4B5563] hover:bg-[#ECEEE9]'
                              }`}
                            >
                              {v.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {testResult && (
                  <div
                    className={`rounded-2xl px-4 py-3 text-xs font-semibold ${
                      testResult.ok ? 'bg-[#58CC02]/12 text-[#3F9700]' : 'bg-red-50 text-red-600'
                    }`}
                  >
                    {testResult.text}
                  </div>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      handleSave([
                        'tts_provider',
                        'tts_base_url',
                        'tts_model',
                        'tts_api_key',
                        'tts_voice',
                      ])
                    }
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#58CC02] px-6 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5 disabled:opacity-60"
                  >
                    {savedNotice ? (
                      <>
                        <Check className="h-4 w-4" />
                        已保存
                      </>
                    ) : (
                      '保存'
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTestTTS}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#FAFAF8] border border-[#E5E7EB] px-5 py-3 text-sm font-bold text-[#1F2937] hover:bg-[#F3F4F6] disabled:opacity-60"
                  >
                    <Play className="h-4 w-4" />
                    {testing ? '合成中...' : '测试 TTS'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'voices' && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">音色库</h2>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div className="flex items-center gap-3">
                  <input
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    placeholder="音色名称"
                    className={inputClass}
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
                    className="inline-flex shrink-0 items-center gap-2 rounded-2xl bg-[#58CC02] px-5 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5 disabled:opacity-60"
                  >
                    <Upload className="h-4 w-4" />
                    {uploadingVoice ? '上传中...' : '上传参考音'}
                  </button>
                </div>

                {testResult && (
                  <div className="rounded-2xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-600">
                    {testResult.text}
                  </div>
                )}

                <div className="divide-y divide-[#F3F4F6] pt-2">
                  {!data || data.voices.length === 0 ? (
                    <div className="py-10 text-center text-sm text-[#9CA3AF]">暂无克隆音色</div>
                  ) : (
                    data.voices.map((v) => {
                      const isCurrent = data.config.tts_voice === v.voice_ref
                      return (
                        <div key={v.id} className="flex items-center justify-between py-3.5">
                          <div>
                            <div className="text-sm font-bold text-[#1F2937]">{v.name}</div>
                            <div className="text-xs text-[#9CA3AF]">{v.created_at}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setForm((prev) => ({ ...prev, tts_voice: v.voice_ref }))
                                handleSave(['tts_voice'])
                              }}
                              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold ${
                                isCurrent
                                  ? 'bg-[#58CC02]/15 text-[#3F9700]'
                                  : 'bg-[#FAFAF8] text-[#4B5563] hover:bg-[#ECEEE9]'
                              }`}
                            >
                              {isCurrent ? '当前使用' : '设为默认'}
                            </button>
                            <button
                              type="button"
                              aria-label="删除"
                              onClick={() => handleDeleteVoice(v.id)}
                              className="flex h-8 w-8 items-center justify-center rounded-xl text-[#9CA3AF] hover:bg-red-50 hover:text-red-500"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {section === 'users' && data && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold">用户</h2>
              <div className="grid gap-6 lg:grid-cols-2">
                <SettingsCard title="微信小程序登录" fields={wechatFields} config={data.config} onSaved={setData} />
                <SettingsCard title="对话额度与激励广告" fields={quotaFields} config={data.config}
                  onSaved={result => { setData(result); setUserRevision(n => n + 1) }} />
              </div>
              <UserList revision={userRevision} onSaved={setData} />
            </div>
          )}
        </div>
      </main>
    </div>
  )
}

type Field = {
  key: string
  label: string
  min?: number
  max?: number
  secret?: boolean
}

const mainFields: Field[] = [
  { key: 'llm_base_url', label: 'Base URL' },
  { key: 'llm_model', label: 'Model' },
  { key: 'llm_api_key', label: 'API Key', secret: true },
  { key: 'llm_max_concurrency', label: '最大并发数', min: 1, max: 100 },
]
const fallbackFields = mainFields.slice(0, 3).map(field => ({ ...field, key: 'fallback_' + field.key }))
const wechatFields: Field[] = [
  { key: 'wechat_app_id', label: 'AppID' },
  { key: 'wechat_app_secret', label: 'AppSecret', secret: true },
]
const quotaFields: Field[] = [
  { key: 'default_daily_turn_limit', label: '每日免费句数', min: 0, max: 10000 },
  { key: 'ad_unit_id', label: '激励视频广告位 ID' },
  { key: 'ad_reward_turns', label: '单次奖励句数', min: 1, max: 200 },
  { key: 'ad_daily_max_views', label: '每日广告上限', min: 0, max: 50 },
]

function SettingsCard({ title, fields, config, onSaved, model }: {
  title: string
  fields: Field[]
  config: AdminConfig
  onSaved: (data: AdminData) => void
  model?: 'llm' | 'fallback_llm'
}) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<'save' | 'test' | null>(null)
  const [saved, setSaved] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)
  const value = (key: string) => draft[key] ?? String(config[key as keyof AdminConfig] ?? '')

  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(false), 1800)
    return () => window.clearTimeout(timer)
  }, [saved])

  async function submit(action: 'save' | 'test') {
    setPending(action)
    setSaved(false)
    setFeedback(null)
    try {
      const payload: Record<string, string | number> = {}
      if (action === 'test') {
        payload.target = model === 'fallback_llm' ? 'fallback' : 'primary'
        payload.base_url = value(model + '_base_url').trim()
        payload.model = value(model + '_model').trim()
        payload.api_key = value(model + '_api_key').trim()
        if (model === 'fallback_llm' && (!payload.base_url || !payload.model || (!payload.api_key && !config.fallback_llm_has_key))) {
          throw new Error('测试备用模型时请填写地址、模型和 API Key')
        }
      } else {
        for (const { key, secret, min } of fields) {
          const raw = value(key).trim()
          if (secret && !raw) continue
          if (min !== undefined && !raw) continue
          payload[key] = min === undefined ? raw : Number(raw)
        }
      }
      const res = await fetch(adminApiUrl(action === 'save' ? '/api/admin/settings' : '/api/admin/test/llm'), {
        method: action === 'save' ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(typeof body.detail === 'string' ? body.detail : '操作失败，请重试')
      if (action === 'save') {
        onSaved(body)
        setDraft({})
        setSaved(true)
      } else {
        setFeedback({ ok: true, text: `正常 · ${body.latency_ms} ms · ${body.reply}` })
      }
    } catch (error) {
      setFeedback({ ok: false, text: error instanceof Error ? error.message : '操作失败，请重试' })
    } finally {
      setPending(null)
    }
  }

  return (
    <form className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
      onSubmit={event => { event.preventDefault(); void submit('save') }}>
      <h3 className="font-extrabold">{title}</h3>
      <fieldset disabled={!!pending} className={fields === quotaFields ? 'grid grid-cols-2 gap-4' : 'space-y-4'}>
        {fields.map(({ key, label, min, max, secret }) => (
          <div key={key} className={fields === quotaFields && key !== 'ad_reward_turns' && key !== 'ad_daily_max_views' ? 'col-span-2' : ''}>
            <label htmlFor={key} className="mb-1.5 block text-xs font-bold text-[#6B7280]">{label}</label>
            <input id={key} className={inputClass} type={secret ? 'password' : min !== undefined ? 'number' : 'text'}
              min={min} max={max} required={min !== undefined && config[key as keyof AdminConfig] !== undefined}
              autoComplete={secret ? 'new-password' : 'off'}
              placeholder={secret ? value(key + '_masked') || '输入 ' + label : ''}
              value={value(key)} onChange={event => {
                setDraft({ ...draft, [key]: event.target.value })
                setFeedback(null)
                setSaved(false)
              }} />
          </div>
        ))}
      </fieldset>
      {feedback && <p role="status" className={`break-words text-sm ${feedback.ok ? 'text-[#3F9700]' : 'text-red-600'}`}>{feedback.text}</p>}
      <div className="flex flex-wrap gap-3 pt-2">
        <button disabled={!!pending} className="rounded-2xl bg-[#58CC02] px-6 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] disabled:opacity-60">
          {pending === 'save' ? '保存中…' : saved ? '已保存' : '保存'}
        </button>
        {model && (
          <button type="button" disabled={!!pending} onClick={() => submit('test')}
            className="inline-flex items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FAFAF8] px-4 py-3 text-sm font-bold disabled:opacity-60">
            <Play className="h-4 w-4" />
            {pending === 'test' ? '测试中…' : model === 'llm' ? '测试 LLM' : '测试备用 LLM'}
          </button>
        )}
      </div>
    </form>
  )
}

interface AdminUser {
  id: string
  username: string
  auth_type: 'wechat' | 'password'
  status: 'active' | 'disabled'
  daily_turn_limit: number | null
  effective_daily_limit: number
  turns_today: number
  ad_views_today: number
  sessions_count: number
  total_tokens: number
  last_active_at: string | null
  created_at: string
}

interface UserPage {
  page: number
  page_size: number
  total: number
  items: AdminUser[]
}

const filters = { '': '全部', wechat: '微信', password: '账密', disabled: '已禁用' }
const actionClass = 'rounded-xl px-3 py-2 text-xs font-bold hover:bg-[#ECEEE9] disabled:opacity-40'

function UserList({ revision, onSaved }: { revision: number; onSaved: (data: AdminData) => void }) {
  // User creation
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [creatingUser, setCreatingUser] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(1)
  function changePage(next: number) {
    setPage(next)
    listRef.current?.scrollIntoView({ block: 'start' })
  }
  const [result, setResult] = useState<UserPage | null>(null)
  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [actionError, setActionError] = useState('')
  const refreshUsers = () => setReload(n => n + 1)
  const pages = result ? Math.max(1, Math.ceil(result.total / result.page_size)) : 1

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setResult(null)
    setLoadError(false)
    const params = new URLSearchParams({
      q: search.trim(),
      auth_type: filter === 'disabled' ? '' : filter,
      status: filter === 'disabled' ? filter : '',
      page: String(page),
      page_size: '20',
    })
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(adminApiUrl('/api/admin/users?' + params), { signal })
        if (!res.ok) throw new Error()
        const body: UserPage = await res.json()
        if (signal.aborted) return
        const lastPage = Math.max(1, Math.ceil(body.total / body.page_size))
        if (page > lastPage) setPage(lastPage)
        else setResult(body)
      } catch {
        if (!signal.aborted) setLoadError(true)
      }
    }, search ? 250 : 0)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [search, filter, page, reload, revision])

  const handleCreateUser = async () => {
    setCreatingUser(true)
    setTestResult(null)
    try {
      const res = await fetch(adminApiUrl('/api/admin/users'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: newUsername, password: newPassword }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.detail || '创建失败')
      onSaved(body)
      setPage(1)
      refreshUsers()
      setNewUsername('')
      setNewPassword('')
      setTestResult({ ok: true, text: '账号已创建' })
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '创建失败' })
    } finally {
      setCreatingUser(false)
    }
  }

  async function updateUser(user: AdminUser, action: 'quota' | 'status' | 'delete') {
    setActionError('')
    let patch
    if (action === 'quota') {
      const raw = window.prompt(`设置「${user.username}」每日句数，留空恢复全局默认，0 表示不限`, String(user.daily_turn_limit ?? ''))
      if (raw === null) return
      const limit = raw.trim()
      if (limit && (!/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit)))) {
        setActionError('请填写非负整数')
        return
      }
      patch = limit ? { daily_turn_limit: Number(limit) } : { reset_daily_limit: true }
    } else if (action === 'status') {
      const disable = user.status === 'active'
      if (disable && !window.confirm(`确定禁用「${user.username}」吗？`)) return
      patch = { status: disable ? 'disabled' : 'active' }
    } else if (!window.confirm(`确定删除「${user.username}」及其全部练习记录吗？`)) return

    setUpdating(true)
    try {
      const res = await fetch(adminApiUrl('/api/admin/users/' + encodeURIComponent(user.id)), {
        method: action === 'delete' ? 'DELETE' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const error = await res.json()
        throw new Error(typeof error.detail === 'string' ? error.detail : '操作失败，请重试')
      }
      refreshUsers()
      if (action === 'delete') onSaved(await res.json())
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '操作失败，请重试')
    } finally {
      setUpdating(false)
    }
  }

  return (
    <div ref={listRef} className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
      <h3 className="font-extrabold">用户列表</h3>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <input type="search" aria-label="按用户名搜索" placeholder="搜索用户名" className={inputClass}
            value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} />
        </div>
        <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
          {Object.entries(filters).map(([key, label]) => (
            <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setPage(1) }}
              className="rounded-full px-2.5 py-1.5 text-xs font-bold text-[#6B7280] aria-pressed:bg-white aria-pressed:text-[#1F2937]">
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={showCreateUser}
          aria-controls="create-web-user"
          onClick={() => setShowCreateUser(!showCreateUser)}
          className="rounded-xl bg-[#FAFAF8] px-3 py-2 text-sm font-bold text-[#4B5563] hover:bg-[#58CC02]/10"
        >
          {showCreateUser ? '收起' : '+ 新增网页账号'}
        </button>
      </div>
      <div
        id="create-web-user"
        inert={!showCreateUser}
        className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${
          showCreateUser ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden">
          <div className="space-y-3 px-1 pb-2 pt-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="用户名"
                className={inputClass}
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="密码至少 4 位"
                className={inputClass}
              />
              <button
                type="button"
                disabled={creatingUser || !newUsername.trim() || newPassword.length < 4}
                onClick={handleCreateUser}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#58CC02] px-5 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5 disabled:opacity-50"
              >
                <UserPlus className="h-4 w-4" />
                创建账号
              </button>
            </div>

            {testResult && (
              <div
                className={`rounded-2xl px-4 py-3 text-xs font-semibold ${
                  testResult.ok ? 'bg-[#58CC02]/12 text-[#3F9700]' : 'bg-red-50 text-red-600'
                }`}
              >
                {testResult.text}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="divide-y divide-[#F3F4F6]">
        {actionError && <p role="alert" className="py-3 text-sm text-red-600">{actionError}</p>}
        {loadError ? (
          <button className={actionClass} onClick={refreshUsers}>加载失败，点击重试</button>
        ) : !result ? (
          <p className="py-10 text-center text-sm">加载中…</p>
        ) : !result.items.length ? (
          <div className="py-10 text-center text-sm text-[#9CA3AF]">暂无账号</div>
        ) : (
          result.items.map((u) => (
            <div key={u.id} className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="break-all text-sm font-bold text-[#1F2937]">{u.username}</span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    u.auth_type === 'wechat' ? 'bg-[#58CC02]/10 text-[#357D00]' : 'bg-[#F3F4F6] text-[#6B7280]'
                  }`}>
                    {u.auth_type === 'wechat' ? '微信' : '账密'}
                  </span>
                  {u.status === 'disabled' && <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-600">已禁用</span>}
                </div>
                <div className="text-xs leading-5 text-[#6B7280]">
                  今日 {u.turns_today}/{u.effective_daily_limit || '不限'} 句 · 通话 {u.sessions_count} 次 · Token {u.total_tokens.toLocaleString()} · 最近活跃 {u.last_active_at?.slice(0, 10) || '—'}
                </div>
              </div>
              <fieldset disabled={updating} className="flex shrink-0 items-center">
                <button className={actionClass} onClick={() => updateUser(u, 'quota')}>配额</button>
                <button className={actionClass} onClick={() => updateUser(u, 'status')}>
                  {u.status === 'disabled' ? '启用' : '禁用'}
                </button>
                <button aria-label={`删除用户${u.username}`} className={actionClass + ' text-red-500'}
                  onClick={() => updateUser(u, 'delete')}>删除</button>
              </fieldset>
            </div>
          ))
        )}
      </div>
      {result && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#ECEEE9] pt-3 text-xs">
          <span className="mr-auto">共 {result.total} 人</span>
          <button className={actionClass} disabled={page <= 1} onClick={() => changePage(page - 1)}>上一页</button>
          第 {page} / {pages} 页
          <button className={actionClass} disabled={page >= pages} onClick={() => changePage(page + 1)}>下一页</button>
        </div>
      )}
    </div>
  )
}
