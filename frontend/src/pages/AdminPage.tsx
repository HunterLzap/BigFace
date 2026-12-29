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

interface AdminConfig {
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

interface AdminUser {
  id: string
  username: string
  auth_type?: 'wechat' | 'password'
  created_at: string
  sessions_count: number
}

interface AdminData {
  config: AdminConfig
  usage: AdminUsage
  voices: ClonedVoice[]
  users: AdminUser[]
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

  const [wechatSaving, setWechatSaving] = useState(false)
  const [wechatSaved, setWechatSaved] = useState(false)
  const [wechatError, setWechatError] = useState('')

  useEffect(() => {
    if (!savedNotice) return
    const timer = window.setTimeout(() => setSavedNotice(false), 1800)
    return () => window.clearTimeout(timer)
  }, [savedNotice])

  useEffect(() => {
    if (!wechatSaved) return
    const timer = window.setTimeout(() => setWechatSaved(false), 1800)
    return () => window.clearTimeout(timer)
  }, [wechatSaved])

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
  // User creation
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [creatingUser, setCreatingUser] = useState(false)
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
      llm_base_url: res.config.llm_base_url || '',
      llm_api_key: '',
      llm_model: res.config.llm_model || '',
      asr_base_url: res.config.asr_base_url || '',
      asr_api_key: '',
      asr_model: res.config.asr_model || '',
      tts_provider: res.config.tts_provider || 'edge',
      tts_base_url: res.config.tts_base_url || '',
      tts_api_key: '',
      tts_model: res.config.tts_model || '',
      tts_voice: res.config.tts_voice || '',
      wechat_app_id: res.config.wechat_app_id || '',
      wechat_app_secret: '',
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
    setWechatSaved(false)
    setWechatError('')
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

  const handleWechatSave = async () => {
    setWechatSaving(true)
    setWechatSaved(false)
    setWechatError('')
    try {
      await saveSettings(['wechat_app_id', 'wechat_app_secret'])
      setWechatSaved(true)
    } catch {
      setWechatError('微信配置保存失败，请重试')
    } finally {
      setWechatSaving(false)
    }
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

  const handleTestLLM = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch(adminApiUrl('/api/admin/test/llm'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          base_url: form.llm_base_url || '',
          api_key: form.llm_api_key || '',
          model: form.llm_model || '',
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.detail || '测试失败')
      setTestResult({ ok: true, text: `正常 · ${body.latency_ms}ms · ${body.reply}` })
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '测试失败' })
    } finally {
      setTesting(false)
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
      applyData(body)
      setNewUsername('')
      setNewPassword('')
      setTestResult({ ok: true, text: '账号已创建' })
    } catch (err) {
      setTestResult({ ok: false, text: err instanceof Error ? err.message : '创建失败' })
    } finally {
      setCreatingUser(false)
    }
  }

  const handleDeleteUser = async (u: AdminUser) => {
    if (!window.confirm(`确定删除「${u.username}」及其全部练习记录吗？`)) return
    const res = await fetch(adminApiUrl(`/api/admin/users/${u.id}`), {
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

  const inputClass =
    'w-full rounded-2xl bg-[#FAFAF8] px-4 py-3 text-sm text-[#1F2937] outline-none border border-[#ECEEE9] focus:border-[#58CC02] focus:bg-white transition-colors'

  const filteredVoices = detectedVoices.filter((v) => {
    if (!voiceFilter.trim()) return true
    const q = voiceFilter.toLowerCase()
    return v.label.toLowerCase().includes(q) || v.id.toLowerCase().includes(q)
  })

  return (
    <div className="flex min-h-screen w-full bg-[#FAFAF8] text-[#1F2937]">
      {/* Classic Left Sidebar */}
      <aside className="flex w-60 shrink-0 flex-col border-r border-[#ECEEE9] bg-white px-4 py-6">
        <div className="px-3 pb-6">
          <div className="text-lg font-extrabold tracking-tight text-[#1F2937]">BigFace</div>
        </div>

        <nav className="flex-1 space-y-1 text-sm font-semibold">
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
          <div className="pt-2">
            <button
              type="button"
              onClick={() => setModelsOpen((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-bold text-[#9CA3AF] hover:text-[#4B5563]"
            >
              <span>模型</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${modelsOpen ? '' : '-rotate-90'}`}
              />
            </button>

            {modelsOpen && (
              <div className="mt-1 space-y-1 pl-2">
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
            )}
          </div>

          <div className="pt-2 space-y-1">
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
      <main className="flex-1 overflow-y-auto px-10 py-9">
        <div className={section === 'logs' ? 'mx-auto max-w-5xl' : 'mx-auto max-w-2xl'}>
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
                                  : 'bg-red-50 text-red-600'
                              }`}
                            >
                              {row.status === 'ok' ? '成功' : '失败'}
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

          {section === 'overview' && data && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">概览</h2>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                  <div className="text-xs font-semibold text-[#9CA3AF]">累计 Token</div>
                  <div className="mt-2 text-2xl font-extrabold text-[#1F2937]">
                    {data.usage.total_tokens.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                  <div className="text-xs font-semibold text-[#9CA3AF]">缓存命中率</div>
                  <div className="mt-2 text-2xl font-extrabold text-[#58CC02]">
                    {data.usage.cache_hit_rate}%
                  </div>
                </div>
                <div className="rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                  <div className="text-xs font-semibold text-[#9CA3AF]">缓存 Token</div>
                  <div className="mt-2 text-2xl font-extrabold text-[#1F2937]">
                    {data.usage.cached_tokens.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                  <div className="text-xs font-semibold text-[#9CA3AF]">通话 / 句数</div>
                  <div className="mt-2 text-2xl font-extrabold text-[#1F2937]">
                    {data.usage.sessions_count} / {data.usage.user_turns_count}
                  </div>
                </div>
              </div>

              <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div className="text-sm font-bold text-[#1F2937] mb-4">当前生效模型</div>
                <div className="divide-y divide-[#F3F4F6] text-sm">
                  <div className="flex items-center justify-between py-3">
                    <span className="font-semibold text-[#6B7280]">LLM</span>
                    <span className="font-bold text-[#1F2937]">
                      {data.config.llm_model || '-'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <span className="font-semibold text-[#6B7280]">ASR</span>
                    <span className="font-bold text-[#1F2937]">
                      {data.config.asr_model || '-'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-3">
                    <span className="font-semibold text-[#6B7280]">TTS</span>
                    <span className="font-bold text-[#1F2937]">
                      {data.config.tts_provider} {data.config.tts_voice ? `· ${data.config.tts_voice}` : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'llm' && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">LLM</h2>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Base URL</label>
                  <input
                    value={form.llm_base_url || ''}
                    onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })}
                    placeholder="https://api.deepseek.com/v1"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Model</label>
                  <input
                    value={form.llm_model || ''}
                    onChange={(e) => setForm({ ...form, llm_model: e.target.value })}
                    placeholder="deepseek-chat"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">API Key</label>
                  <input
                    type="password"
                    value={form.llm_api_key || ''}
                    onChange={(e) => setForm({ ...form, llm_api_key: e.target.value })}
                    placeholder={data?.config.llm_has_key ? data.config.llm_api_key_masked : 'sk-...'}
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
                    onClick={() => handleSave(['llm_base_url', 'llm_model', 'llm_api_key'])}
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
                    onClick={handleTestLLM}
                    className="inline-flex items-center gap-2 rounded-2xl bg-[#FAFAF8] border border-[#E5E7EB] px-5 py-3 text-sm font-bold text-[#1F2937] hover:bg-[#F3F4F6] disabled:opacity-60"
                  >
                    <Play className="h-4 w-4" />
                    {testing ? '测试中...' : '测试 LLM'}
                  </button>
                </div>
              </div>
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

          {section === 'users' && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">用户</h2>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <h3 className="text-base font-extrabold text-[#1F2937]">微信小程序登录</h3>
                <div>
                  <label htmlFor="wechat_app_id" className="mb-1.5 block text-xs font-bold text-[#6B7280]">AppID</label>
                  <input
                    id="wechat_app_id"
                    value={form.wechat_app_id || ''}
                    onChange={(e) => setForm({ ...form, wechat_app_id: e.target.value })}
                    placeholder="wx..."
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="wechat_app_secret" className="mb-1.5 block text-xs font-bold text-[#6B7280]">AppSecret</label>
                  <input
                    id="wechat_app_secret"
                    type="password"
                    value={form.wechat_app_secret || ''}
                    onChange={(e) => setForm({ ...form, wechat_app_secret: e.target.value })}
                    placeholder={data?.config.wechat_has_secret ? data.config.wechat_app_secret_masked : '输入 AppSecret'}
                    className={inputClass}
                  />
                </div>
                {wechatError && <p role="alert" className="text-sm text-red-600">{wechatError}</p>}
                <button
                  type="button"
                  disabled={wechatSaving}
                  onClick={handleWechatSave}
                  className="inline-flex items-center gap-2 rounded-2xl bg-[#58CC02] px-6 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5 disabled:opacity-60"
                >
                  {wechatSaved ? (
                    <>
                      <Check className="h-4 w-4" />
                      已保存
                    </>
                  ) : (
                    '保存'
                  )}
                </button>
              </div>

              <div className="rounded-3xl bg-white p-6 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-extrabold text-[#1F2937]">用户列表</h3>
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
                  {!data || data.users.length === 0 ? (
                    <div className="py-10 text-center text-sm text-[#9CA3AF]">暂无账号</div>
                  ) : (
                    data.users.map((u) => (
                      <div key={u.id} className="flex items-center justify-between gap-3 py-3.5">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="break-all text-sm font-bold text-[#1F2937]">{u.username}</span>
                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                              u.auth_type === 'wechat' ? 'bg-[#58CC02]/10 text-[#357D00]' : 'bg-[#F3F4F6] text-[#6B7280]'
                            }`}>
                              {u.auth_type === 'wechat' ? '微信' : '账密'}
                            </span>
                          </div>
                          <div className="text-xs text-[#6B7280]">通话 {u.sessions_count} 次 · {u.created_at.slice(0, 10)}</div>
                        </div>
                        <button
                          type="button"
                          aria-label={`删除用户${u.username}`}
                          onClick={() => handleDeleteUser(u)}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[#9CA3AF] hover:bg-red-50 hover:text-red-500"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
