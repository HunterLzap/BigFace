import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AudioLines,
  BookOpen,
  Check,
  ChevronDown,
  Cpu,
  ListOrdered,
  LogOut,
  Mic,
  Play,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
  Users,
  Volume2,
} from 'lucide-react'

import {
  ADMIN_INPUT_CLASS,
  adminApiUrl,
  type AdminConfig,
  type AdminData,
  type NavSection,
} from '../lib/admin'
import { AdminOverview } from './AdminOverview'
import { AdminTopics } from './AdminTopics'
import { AdminUsers } from './AdminUsers'

interface DetectedVoice {
  id: string
  label: string
  locale: string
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

const TTS_PROTOCOLS = [
  { value: 'edge', label: 'Edge' },
  { value: 'mimo', label: 'Chat Audio' },
  { value: 'openai', label: 'Speech' },
] as const

const navItemClass = (active: boolean) =>
  `flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
    active ? 'bg-[#58CC02]/12 text-[#3F9700]' : 'text-[#4B5563] hover:bg-[#FAFAF8]'
  }`

export function AdminPage() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [password, setPassword] = useState('')
  const [authError, setAuthError] = useState('')

  const [section, setSection] = useState<NavSection>('overview')
  const [modelsOpen, setModelsOpen] = useState(true)

  const [data, setData] = useState<AdminData | null>(null)
  const [refreshingOverview, setRefreshingOverview] = useState(false)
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

  const handleRefreshOverview = async () => {
    setRefreshingOverview(true)
    try {
      await loadSettings()
    } catch {
      // keep existing snapshot on transient refresh failure
    } finally {
      setRefreshingOverview(false)
    }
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
    if (next === 'llm' || next === 'asr' || next === 'tts') {
      setModelsOpen(true)
    }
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
      if (res.status === 429) {
        const body = await res.json().catch(() => null)
        setAuthError(typeof body?.detail === 'string' ? body.detail : '登录过于频繁，请稍后再试')
      } else {
        setAuthError('口令不正确')
      }
      return
    }
    setAuthenticated(true)
    await loadSettings().catch(() => {})
  }

  const handleLogout = async () => {
    try {
      await fetch(adminApiUrl('/api/admin/auth/logout'), {
        method: 'POST',
        credentials: 'same-origin',
      })
    } finally {
      setAuthenticated(false)
      setData(null)
      setPassword('')
      setAuthError('')
      setSection('overview')
    }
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

  const workspaceWidth =
    section === 'logs' || section === 'topics'
      ? 'mx-auto max-w-5xl'
      : section === 'users' || section === 'overview' || section === 'system'
        ? 'mx-auto max-w-4xl'
        : 'mx-auto max-w-2xl'

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#FAFAF8] text-[#1F2937] md:flex-row">
      {/* Left Sidebar */}
      <aside className="flex shrink-0 flex-row items-center gap-2 border-b border-[#ECEEE9] bg-white px-3 py-2 md:sticky md:top-0 md:h-screen md:w-52 md:flex-col md:items-stretch md:border-b-0 md:border-r md:px-4 md:py-6 lg:w-60">
        <div className="hidden px-3 pb-6 md:block">
          <div className="text-lg font-extrabold tracking-tight text-[#1F2937]">BigFace</div>
        </div>

        <nav className="flex flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap text-sm font-semibold md:block md:space-y-1 md:overflow-y-auto [&_svg]:max-md:hidden [&_button]:max-md:w-auto">
          {/* 运营 */}
          <div className="hidden px-3 pb-1 text-[11px] font-bold text-[#9CA3AF] md:block">
            运营
          </div>

          <button
            type="button"
            onClick={() => switchSection('overview')}
            className={navItemClass(section === 'overview')}
          >
            <Activity className="h-4 w-4" />
            <span>概览</span>
          </button>

          <button
            type="button"
            onClick={() => switchSection('users')}
            className={navItemClass(section === 'users')}
          >
            <Users className="h-4 w-4" />
            <span>用户</span>
          </button>

          <button
            type="button"
            onClick={() => switchSection('topics')}
            className={navItemClass(section === 'topics')}
          >
            <BookOpen className="h-4 w-4" />
            <span>题库</span>
          </button>

          <button
            type="button"
            onClick={() => switchSection('logs')}
            className={navItemClass(section === 'logs')}
          >
            <ListOrdered className="h-4 w-4" />
            <span>调用记录</span>
          </button>

          {/* 配置 */}
          <div className="hidden px-3 pb-1 pt-5 text-[11px] font-bold text-[#9CA3AF] md:block">
            配置
          </div>

          {/* Models Group with Submenu */}
          <div className="max-md:contents">
            <button
              type="button"
              onClick={() => setModelsOpen((v) => !v)}
              className="hidden w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-bold text-[#6B7280] hover:bg-[#FAFAF8] md:flex"
            >
              <span>模型</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${modelsOpen ? '' : '-rotate-90'}`}
              />
            </button>

            <div
              className={`max-md:contents md:mt-1 md:space-y-1 md:pl-2 ${modelsOpen ? '' : 'md:hidden'}`}
            >
              <button
                type="button"
                onClick={() => switchSection('llm')}
                className={navItemClass(section === 'llm')}
              >
                <Cpu className="h-4 w-4" />
                <span>LLM</span>
              </button>
              <button
                type="button"
                onClick={() => switchSection('asr')}
                className={navItemClass(section === 'asr')}
              >
                <Mic className="h-4 w-4" />
                <span>ASR</span>
              </button>
              <button
                type="button"
                onClick={() => switchSection('tts')}
                className={navItemClass(section === 'tts')}
              >
                <Volume2 className="h-4 w-4" />
                <span>TTS</span>
              </button>
            </div>
          </div>

          <div className="max-md:contents md:space-y-1 md:pt-1">
            <button
              type="button"
              onClick={() => switchSection('voices')}
              className={navItemClass(section === 'voices')}
            >
              <AudioLines className="h-4 w-4" />
              <span>音色库</span>
            </button>

            <button
              type="button"
              onClick={() => switchSection('system')}
              className={navItemClass(section === 'system')}
            >
              <Settings className="h-4 w-4" />
              <span>系统设置</span>
            </button>
          </div>
        </nav>

        <div className="shrink-0 md:mt-auto md:border-t md:border-[#F3F4F6] md:pt-4">
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-[#6B7280] transition-colors hover:bg-red-50 hover:text-red-600"
          >
            <LogOut className="hidden h-4 w-4 md:block" />
            <span>退出登录</span>
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <main className="min-w-0 flex-1 overflow-y-auto px-3 py-5 sm:px-6 lg:px-10 lg:py-9">
        <div className={workspaceWidth}>
          {section === 'overview' && data && (
            <AdminOverview
              usage={data.usage}
              dashboard={data.dashboard}
              onNavigate={switchSection}
              onRefresh={() => void handleRefreshOverview()}
              refreshing={refreshingOverview}
            />
          )}

          {section === 'users' && data && (
            <AdminUsers revision={userRevision} onSaved={setData} />
          )}

          {section === 'topics' && <AdminTopics />}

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
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-bold text-[#4B5563] hover:bg-[#F3F4F6]"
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
                              {row.status === 'ok'
                                ? '成功'
                                : row.status === 'fallback'
                                  ? '降级'
                                  : '失败'}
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
                          <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums text-[#58CC02]">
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

          {section === 'llm' && data && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold">LLM</h2>
              <SettingsCard
                title="主对话模型"
                fields={mainFields}
                config={data.config}
                onSaved={setData}
                model="llm"
              />
              <SettingsCard
                title="备用对话模型"
                fields={fallbackFields}
                config={data.config}
                onSaved={setData}
                model="fallback_llm"
              />
            </div>
          )}

          {section === 'asr' && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">ASR</h2>

              <div className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Base URL</label>
                  <input
                    value={form.asr_base_url || ''}
                    onChange={(e) => setForm({ ...form, asr_base_url: e.target.value })}
                    placeholder="https://api.siliconflow.cn/v1"
                    className={ADMIN_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Model</label>
                  <input
                    value={form.asr_model || ''}
                    onChange={(e) => setForm({ ...form, asr_model: e.target.value })}
                    placeholder="FunAudioLLM/SenseVoiceSmall"
                    className={ADMIN_INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">API Key</label>
                  <input
                    type="password"
                    value={form.asr_api_key || ''}
                    onChange={(e) => setForm({ ...form, asr_api_key: e.target.value })}
                    placeholder={data?.config.asr_has_key ? data.config.asr_api_key_masked : 'sk-...'}
                    className={ADMIN_INPUT_CLASS}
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
                    className="inline-flex items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FAFAF8] px-5 py-3 text-sm font-bold text-[#1F2937] hover:bg-[#F3F4F6] disabled:opacity-60"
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

              <div className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                {(form.tts_provider || 'edge') !== 'edge' && (
                  <>
                    <span className="inline-block rounded-full bg-[#58CC02]/14 px-3 py-1 text-xs font-bold text-[#357D00]">
                      异常时自动回退内置语音
                    </span>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">
                        Base URL
                      </label>
                      <input
                        value={form.tts_base_url || ''}
                        onChange={(e) => setForm({ ...form, tts_base_url: e.target.value })}
                        placeholder="https://..."
                        className={ADMIN_INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">Model</label>
                      <input
                        value={form.tts_model || ''}
                        onChange={(e) => setForm({ ...form, tts_model: e.target.value })}
                        placeholder="model-id"
                        className={ADMIN_INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-bold text-[#6B7280]">
                        API Key
                      </label>
                      <input
                        type="password"
                        value={form.tts_api_key || ''}
                        onChange={(e) => setForm({ ...form, tts_api_key: e.target.value })}
                        placeholder={
                          data?.config.tts_has_key ? data.config.tts_api_key_masked : 'sk-...'
                        }
                        className={ADMIN_INPUT_CLASS}
                      />
                    </div>
                  </>
                )}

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
                    className={ADMIN_INPUT_CLASS}
                  />

                  {detectedVoices.length > 0 && (
                    <div className="mt-3 rounded-2xl border border-[#ECEEE9] bg-[#FAFAF8] p-3">
                      <input
                        value={voiceFilter}
                        onChange={(e) => setVoiceFilter(e.target.value)}
                        placeholder="筛选音色"
                        className="mb-2.5 w-full rounded-xl border border-[#ECEEE9] bg-white px-3 py-2 text-xs outline-none"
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
                    className="inline-flex items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FAFAF8] px-5 py-3 text-sm font-bold text-[#1F2937] hover:bg-[#F3F4F6] disabled:opacity-60"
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

              <div className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <div className="flex items-center gap-3">
                  <input
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    placeholder="音色名称"
                    className={ADMIN_INPUT_CLASS}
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

          {section === 'system' && data && (
            <div className="space-y-6">
              <h2 className="text-xl font-extrabold text-[#1F2937]">系统设置</h2>
              <div className="grid items-start gap-6 lg:grid-cols-2">
                <SettingsCard
                  title="微信小程序登录"
                  fields={wechatFields}
                  config={data.config}
                  onSaved={setData}
                />
                <SettingsCard
                  title="对话额度与激励广告"
                  fields={quotaFields}
                  tokensToday={data.dashboard?.overview.tokens_today}
                  config={data.config}
                  onSaved={(result) => {
                    setData(result)
                    setUserRevision((n) => n + 1)
                  }}
                />
              </div>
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
const fallbackFields = mainFields.slice(0, 3).map((field) => ({
  ...field,
  key: 'fallback_' + field.key,
}))
const wechatFields: Field[] = [
  { key: 'wechat_app_id', label: 'AppID' },
  { key: 'wechat_app_secret', label: 'AppSecret', secret: true },
]
const quotaFields: Field[] = [
  { key: 'default_daily_turn_limit', label: '每日免费句数', min: 0, max: 10000 },
  { key: 'global_daily_token_limit', label: '全站每日 Token 上限', min: 0 },
  { key: 'ad_unit_id', label: '激励视频广告位 ID' },
  { key: 'ad_reward_turns', label: '单次奖励句数', min: 1, max: 200 },
  { key: 'ad_daily_max_views', label: '每日广告上限', min: 0, max: 50 },
]

function SettingsCard({
  title,
  fields,
  config,
  onSaved,
  model,
  tokensToday,
}: {
  title: string
  fields: Field[]
  config: AdminConfig
  onSaved: (data: AdminData) => void
  tokensToday?: number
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
        if (
          model === 'fallback_llm' &&
          (!payload.base_url ||
            !payload.model ||
            (!payload.api_key && !config.fallback_llm_has_key))
        ) {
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
      const res = await fetch(
        adminApiUrl(action === 'save' ? '/api/admin/settings' : '/api/admin/test/llm'),
        {
          method: action === 'save' ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify(payload),
        },
      )
      const body = await res.json()
      if (!res.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : '操作失败，请重试')
      }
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
    <form
      className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
      onSubmit={(event) => {
        event.preventDefault()
        void submit('save')
      }}
    >
      <h3 className="font-extrabold">{title}</h3>
      <fieldset
        disabled={!!pending}
        className={fields === quotaFields ? 'grid grid-cols-2 gap-4' : 'space-y-4'}
      >
        {fields.map(({ key, label, min, max, secret }) => (
          <div
            key={key}
            className={
              fields === quotaFields &&
              key !== 'ad_reward_turns' &&
              key !== 'ad_daily_max_views'
                ? 'col-span-2'
                : ''
            }
          >
            <label htmlFor={key} className="mb-1.5 block text-xs font-bold text-[#6B7280]">
              {label}
              {key === 'global_daily_token_limit' && (
                <span className="ml-2 font-normal">
                  0 表示不限{tokensToday != null && ` · 今日已消耗 ${tokensToday.toLocaleString()}`}
                </span>
              )}
            </label>
            <input
              id={key}
              className={ADMIN_INPUT_CLASS}
              type={secret ? 'password' : min !== undefined ? 'number' : 'text'}
              min={min}
              max={max}
              required={min !== undefined && config[key as keyof AdminConfig] !== undefined}
              autoComplete={secret ? 'new-password' : 'off'}
              placeholder={secret ? value(key + '_masked') || '输入 ' + label : ''}
              value={value(key)}
              onChange={(event) => {
                setDraft({ ...draft, [key]: event.target.value })
                setFeedback(null)
                setSaved(false)
              }}
            />
          </div>
        ))}
      </fieldset>
      {feedback && (
        <p
          role="status"
          className={`break-words text-sm ${feedback.ok ? 'text-[#3F9700]' : 'text-red-600'}`}
        >
          {feedback.text}
        </p>
      )}
      <div className="flex flex-wrap gap-3 pt-2">
        <button
          disabled={!!pending}
          className="rounded-2xl bg-[#58CC02] px-6 py-3 text-sm font-extrabold text-white shadow-[0_4px_0_#46A302] disabled:opacity-60"
        >
          {pending === 'save' ? '保存中…' : saved ? '已保存' : '保存'}
        </button>
        {model && (
          <button
            type="button"
            disabled={!!pending}
            onClick={() => submit('test')}
            className="inline-flex items-center gap-2 rounded-2xl border border-[#E5E7EB] bg-[#FAFAF8] px-4 py-3 text-sm font-bold disabled:opacity-60"
          >
            <Play className="h-4 w-4" />
            {pending === 'test' ? '测试中…' : model === 'llm' ? '测试 LLM' : '测试备用 LLM'}
          </button>
        )}
      </div>
    </form>
  )
}
