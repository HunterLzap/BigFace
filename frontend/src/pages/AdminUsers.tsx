import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, UserPlus, X } from 'lucide-react'

import { ADMIN_INPUT_CLASS, adminApiUrl, type AdminData } from '../lib/admin'

export interface AdminUser {
  id: string
  username: string
  nickname?: string | null
  avatar_url?: string | null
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

interface UserDetailResponse {
  user: AdminUser
  quota: {
    used_today: number
    base_limit: number
    bonus_today: number
    total_limit: number
    remaining: number
    unlimited: boolean
    ad_views_today: number
    ad_daily_max_views: number
  }
  progress: Array<{
    code: string
    name: string
    current_level: number
    completed_slots: number
    slots_per_level: number
  }>
  recent_sessions: Array<{
    id: string
    scenario_title: string
    language: string
    language_name: string
    level: number
    mode: string
    status: string
    user_turns: number
    total_tokens: number
    started_at: string
  }>
}

const filters = { '': '全部', wechat: '微信', password: '账密', disabled: '已禁用' } as const
const actionClass =
  'rounded-xl px-3 py-2 text-xs font-bold text-[#4B5563] hover:bg-[#ECEEE9] disabled:opacity-40 transition-colors'

function UserAvatar({
  user,
  size = 'sm',
}: {
  user: Pick<AdminUser, 'username' | 'nickname' | 'avatar_url' | 'auth_type'>
  size?: 'sm' | 'md'
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const displayName = user.nickname || user.username
  const initial = (displayName.trim().slice(0, 1) || '?').toUpperCase()
  const dim = size === 'md' ? 'h-11 w-11 text-base' : 'h-9 w-9 text-sm'

  useEffect(() => {
    setImgFailed(false)
  }, [user.avatar_url])

  if (user.avatar_url && !imgFailed) {
    return (
      <img
        src={adminApiUrl(user.avatar_url)}
        alt=""
        onError={() => setImgFailed(true)}
        className={`${dim} shrink-0 rounded-full object-cover bg-[#F3F4F6]`}
      />
    )
  }

  return (
    <div
      aria-hidden="true"
      className={`${dim} flex shrink-0 items-center justify-center rounded-full font-extrabold ${
        user.auth_type === 'wechat'
          ? 'bg-[#58CC02]/14 text-[#357D00]'
          : 'bg-[#F3F4F6] text-[#6B7280]'
      }`}
    >
      {initial}
    </div>
  )
}

function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '—'
  return raw.replace('T', ' ').slice(0, 16)
}

export function AdminUsers({
  revision,
  onSaved,
}: {
  revision: number
  onSaved: (data: AdminData) => void
}) {
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [creatingUser, setCreatingUser] = useState(false)
  const [createResult, setCreateResult] = useState<{ ok: boolean; text: string } | null>(null)

  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const listRef = useRef<HTMLDivElement>(null)
  const [result, setResult] = useState<UserPage | null>(null)
  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState(false)

  // Selected user for detail drawer
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)

  const refreshUsers = useCallback(() => setReload((n) => n + 1), [])
  const pages = result ? Math.max(1, Math.ceil(result.total / result.page_size)) : 1

  function changePage(next: number) {
    setPage(next)
    listRef.current?.scrollIntoView({ block: 'start' })
  }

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
    const timer = window.setTimeout(
      async () => {
        try {
          const res = await fetch(adminApiUrl('/api/admin/users?' + params), {
            credentials: 'same-origin',
            signal,
          })
          if (!res.ok) throw new Error()
          const body: UserPage = await res.json()
          if (signal.aborted) return
          const lastPage = Math.max(1, Math.ceil(body.total / body.page_size))
          if (page > lastPage) setPage(lastPage)
          else setResult(body)
        } catch {
          if (!signal.aborted) setLoadError(true)
        }
      },
      search ? 250 : 0,
    )
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [search, filter, page, reload, revision])

  const handleCreateUser = async () => {
    setCreatingUser(true)
    setCreateResult(null)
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
      setCreateResult({ ok: true, text: '账号已创建' })
    } catch (err) {
      setCreateResult({ ok: false, text: err instanceof Error ? err.message : '创建失败' })
    } finally {
      setCreatingUser(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold text-[#1F2937]">用户</h2>
        {result && (
          <span className="text-xs font-semibold text-[#9CA3AF]">共 {result.total} 人</span>
        )}
      </div>

      <div
        ref={listRef}
        className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
      >
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-44 flex-1">
            <input
              type="search"
              aria-label="搜索用户"
              placeholder="搜索用户名或昵称"
              className={ADMIN_INPUT_CLASS}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
            />
          </div>

          <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
            {Object.entries(filters).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => {
                  setFilter(key)
                  setPage(1)
                }}
                className="rounded-full px-3 py-1.5 text-xs font-bold text-[#6B7280] aria-pressed:bg-white aria-pressed:text-[#1F2937]"
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            aria-expanded={showCreateUser}
            aria-controls="create-web-user"
            onClick={() => setShowCreateUser((v) => !v)}
            className="rounded-xl bg-[#FAFAF8] px-3.5 py-2.5 text-xs font-bold text-[#4B5563] transition-colors hover:bg-[#58CC02]/12 hover:text-[#357D00]"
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
                  className={ADMIN_INPUT_CLASS}
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="密码至少 4 位"
                  className={ADMIN_INPUT_CLASS}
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

              {createResult && (
                <div
                  className={`rounded-2xl px-4 py-3 text-xs font-semibold ${
                    createResult.ok
                      ? 'bg-[#58CC02]/12 text-[#3F9700]'
                      : 'bg-red-50 text-red-600'
                  }`}
                >
                  {createResult.text}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#F3F4F6]">
          {loadError ? (
            <div className="py-10 text-center">
              <button type="button" className={actionClass} onClick={refreshUsers}>
                加载失败，点击重试
              </button>
            </div>
          ) : !result ? (
            <p className="py-10 text-center text-sm text-[#9CA3AF]">加载中…</p>
          ) : !result.items.length ? (
            <div className="py-10 text-center text-sm text-[#9CA3AF]">暂无账号</div>
          ) : (
            result.items.map((u) => {
              const primaryName = u.nickname || u.username
              const showSecondaryUsername = Boolean(u.nickname && u.nickname !== u.username)
              return (
                <div
                  key={u.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedUserId(u.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setSelectedUserId(u.id)
                    }
                  }}
                  className="-mx-2 flex cursor-pointer items-center justify-between gap-4 rounded-2xl px-2 py-3.5 transition-colors hover:bg-[#FAFAF8]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar user={u} size="sm" />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-bold text-[#1F2937]">
                          {primaryName}
                        </span>
                        {showSecondaryUsername && (
                          <span className="truncate text-xs text-[#9CA3AF]">{u.username}</span>
                        )}
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                            u.auth_type === 'wechat'
                              ? 'bg-[#58CC02]/12 text-[#357D00]'
                              : 'bg-[#F3F4F6] text-[#6B7280]'
                          }`}
                        >
                          {u.auth_type === 'wechat' ? '微信' : '账密'}
                        </span>
                        {u.status === 'disabled' && (
                          <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                            已禁用
                          </span>
                        )}
                      </div>
                      <div className="text-xs leading-5 text-[#6B7280] tabular-nums">
                        今日 {u.turns_today}/{u.effective_daily_limit || '不限'} 句 · 通话{' '}
                        {u.sessions_count} 次 · Token {u.total_tokens.toLocaleString()} · 最近活跃{' '}
                        {u.last_active_at?.slice(0, 10) || '—'}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setSelectedUserId(u.id)
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold text-[#4B5563] transition-colors hover:bg-[#ECEEE9]"
                  >
                    <span>详情</span>
                    <ChevronRight className="h-3.5 w-3.5 text-[#9CA3AF]" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        {result && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#ECEEE9] pt-3 text-xs text-[#6B7280]">
            <span className="mr-auto">共 {result.total} 人</span>
            <button
              type="button"
              className={actionClass}
              disabled={page <= 1}
              onClick={() => changePage(page - 1)}
            >
              上一页
            </button>
            <span className="tabular-nums">
              第 {page} / {pages} 页
            </span>
            <button
              type="button"
              className={actionClass}
              disabled={page >= pages}
              onClick={() => changePage(page + 1)}
            >
              下一页
            </button>
          </div>
        )}
      </div>

      {selectedUserId && (
        <UserDetailDrawer
          userId={selectedUserId}
          onClose={() => setSelectedUserId(null)}
          onUpdated={refreshUsers}
          onDeleted={(adminData) => {
            setSelectedUserId(null)
            onSaved(adminData)
            refreshUsers()
          }}
        />
      )}
    </div>
  )
}

function UserDetailDrawer({
  userId,
  onClose,
  onUpdated,
  onDeleted,
}: {
  userId: string
  onClose: () => void
  onUpdated: () => void
  onDeleted: (data: AdminData) => void
}) {
  const [detail, setDetail] = useState<UserDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  const [quotaInput, setQuotaInput] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const loadDetail = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch(adminApiUrl('/api/admin/users/' + encodeURIComponent(userId)), {
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error()
      const body: UserDetailResponse = await res.json()
      setDetail(body)
      setQuotaInput(body.user.daily_turn_limit === null ? '' : String(body.user.daily_turn_limit))
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    setFeedback(null)
    void loadDetail()
  }, [loadDetail])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const patchUser = async (payload: Record<string, unknown>, successText: string) => {
    setPending(true)
    setFeedback(null)
    try {
      const res = await fetch(adminApiUrl('/api/admin/users/' + encodeURIComponent(userId)), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : '操作失败，请重试')
      }
      await loadDetail()
      onUpdated()
      setFeedback({ ok: true, text: successText })
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : '操作失败，请重试' })
    } finally {
      setPending(false)
    }
  }

  const handleSaveQuota = async () => {
    const trimmed = quotaInput.trim()
    if (!trimmed) {
      await patchUser({ reset_daily_limit: true }, '已恢复全局默认配额')
      return
    }
    if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(Number(trimmed))) {
      setFeedback({ ok: false, text: '请输入非负整数' })
      return
    }
    await patchUser({ daily_turn_limit: Number(trimmed) }, '个人配额已保存')
  }

  const handleResetQuota = async () => {
    await patchUser({ reset_daily_limit: true }, '已恢复全局默认配额')
  }

  const handleToggleStatus = async () => {
    if (!detail) return
    const user = detail.user
    const disable = user.status === 'active'
    const label = user.nickname || user.username
    if (disable && !window.confirm(`确定禁用「${label}」吗？`)) return
    await patchUser({ status: disable ? 'disabled' : 'active' }, disable ? '已禁用账号' : '已启用账号')
  }

  const handleDeleteUser = async () => {
    if (!detail) return
    const user = detail.user
    const label = user.nickname || user.username
    if (!window.confirm(`确定删除「${label}」及其全部练习记录吗？`)) return

    setPending(true)
    setFeedback(null)
    try {
      const res = await fetch(adminApiUrl('/api/admin/users/' + encodeURIComponent(userId)), {
        method: 'DELETE',
        credentials: 'same-origin',
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(typeof body.detail === 'string' ? body.detail : '删除失败，请重试')
      }
      onDeleted(body)
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : '删除失败，请重试' })
      setPending(false)
    }
  }

  const activeSessionLangs = new Set((detail?.recent_sessions ?? []).map((s) => s.language))
  const practicedProgress = (detail?.progress ?? []).filter(
    (p) => p.current_level > 1 || p.completed_slots > 0 || activeSessionLangs.has(p.code),
  )

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="用户详情"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-lg flex-col bg-[#FAFAF8] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#ECEEE9] bg-white px-6 py-5">
          {detail ? (
            <div className="flex min-w-0 items-center gap-3.5">
              <UserAvatar user={detail.user} size="md" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="truncate text-base font-extrabold text-[#1F2937]">
                    {detail.user.nickname || detail.user.username}
                  </h3>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      detail.user.auth_type === 'wechat'
                        ? 'bg-[#58CC02]/12 text-[#357D00]'
                        : 'bg-[#F3F4F6] text-[#6B7280]'
                    }`}
                  >
                    {detail.user.auth_type === 'wechat' ? '微信' : '账密'}
                  </span>
                  {detail.user.status === 'disabled' && (
                    <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-600">
                      已禁用
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate text-xs text-[#9CA3AF]">
                  {detail.user.nickname && detail.user.nickname !== detail.user.username
                    ? `${detail.user.username} · ${detail.user.id}`
                    : detail.user.id}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-base font-extrabold text-[#1F2937]">用户详情</div>
          )}

          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#1F2937]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {loadError ? (
            <div className="rounded-3xl bg-white p-8 text-center shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
              <p className="text-sm text-[#6B7280]">加载失败</p>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="mt-3 rounded-xl bg-[#FAFAF8] px-4 py-2 text-xs font-bold text-[#1F2937] hover:bg-[#ECEEE9]"
              >
                重试
              </button>
            </div>
          ) : loading || !detail ? (
            <div className="rounded-3xl bg-white p-10 text-center text-sm text-[#9CA3AF] shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
              加载中…
            </div>
          ) : (
            <>
              {/* Quota & Account Controls */}
              <section className="space-y-4 rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <h4 className="text-sm font-extrabold text-[#1F2937]">额度与账号</h4>

                <dl className="grid grid-cols-2 gap-4 rounded-2xl bg-[#FAFAF8] p-4 sm:grid-cols-4">
                  <div>
                    <dt className="text-[11px] font-semibold text-[#6B7280]">今日已用</dt>
                    <dd className="mt-1 text-base font-extrabold tabular-nums text-[#1F2937]">
                      {detail.quota.used_today}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-[#6B7280]">今日剩余</dt>
                    <dd className="mt-1 text-base font-extrabold tabular-nums text-[#357D00]">
                      {detail.quota.unlimited ? '不限' : detail.quota.remaining}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-[#6B7280]">今日总额</dt>
                    <dd className="mt-1 text-base font-extrabold tabular-nums text-[#1F2937]">
                      {detail.quota.unlimited ? '不限' : detail.quota.total_limit}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold text-[#6B7280]">今日广告</dt>
                    <dd className="mt-1 text-base font-extrabold tabular-nums text-[#1F2937]">
                      {detail.quota.ad_views_today}/{detail.quota.ad_daily_max_views}
                    </dd>
                  </div>
                </dl>

                <div>
                  <label
                    htmlFor="user-daily-quota"
                    className="mb-1.5 block text-xs font-bold text-[#6B7280]"
                  >
                    个人每日句数
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      id="user-daily-quota"
                      type="number"
                      min={0}
                      step={1}
                      disabled={pending}
                      value={quotaInput}
                      onChange={(e) => {
                        setQuotaInput(e.target.value)
                        setFeedback(null)
                      }}
                      placeholder="0 表示不限"
                      className="min-w-32 flex-1 rounded-2xl border border-[#ECEEE9] bg-[#FAFAF8] px-4 py-2.5 text-sm text-[#1F2937] outline-none transition-colors focus:border-[#58CC02] focus:bg-white"
                    />
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void handleSaveQuota()}
                      className="rounded-2xl bg-[#58CC02] px-4 py-2.5 text-xs font-extrabold text-white shadow-[0_3px_0_#46A302] active:translate-y-0.5 disabled:opacity-50"
                    >
                      保存配额
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void handleResetQuota()}
                      className="rounded-2xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-xs font-bold text-[#4B5563] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50"
                    >
                      恢复全局默认
                    </button>
                  </div>
                </div>

                {feedback && (
                  <p
                    role="status"
                    className={`rounded-2xl px-3.5 py-2.5 text-xs font-semibold ${
                      feedback.ok
                        ? 'bg-[#58CC02]/12 text-[#3F9700]'
                        : 'bg-red-50 text-red-600'
                    }`}
                  >
                    {feedback.text}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F3F4F6] pt-3.5">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void handleToggleStatus()}
                    className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-bold text-[#374151] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50"
                  >
                    {detail.user.status === 'disabled' ? '启用账号' : '禁用账号'}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void handleDeleteUser()}
                    className="rounded-xl px-4 py-2 text-xs font-bold text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                  >
                    删除账号
                  </button>
                </div>
              </section>

              {/* Language Progress */}
              <section className="space-y-3 rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <h4 className="text-sm font-extrabold text-[#1F2937]">语种进度</h4>
                {practicedProgress.length === 0 ? (
                  <p className="py-2 text-xs text-[#9CA3AF]">暂无已练语种</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {practicedProgress.map((item) => (
                      <div
                        key={item.code}
                        className="inline-flex items-center gap-2 rounded-full border border-[#ECEEE9] bg-[#FAFAF8] px-3 py-1.5 text-xs"
                      >
                        <span className="font-bold text-[#1F2937]">{item.name}</span>
                        <span className="rounded-full bg-[#58CC02]/14 px-2 py-0.5 font-extrabold text-[#357D00]">
                          L{item.current_level}
                        </span>
                        <span className="tabular-nums text-[#6B7280]">
                          {item.completed_slots}/{item.slots_per_level}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Recent Sessions */}
              <section className="space-y-3 rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                <h4 className="text-sm font-extrabold text-[#1F2937]">最近对话记录</h4>
                {detail.recent_sessions.length === 0 ? (
                  <p className="py-2 text-xs text-[#9CA3AF]">暂无对话记录</p>
                ) : (
                  <div className="divide-y divide-[#F3F4F6]">
                    {detail.recent_sessions.map((s) => (
                      <div key={s.id} className="space-y-1 py-3 first:pt-1 last:pb-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-bold text-[#1F2937]">
                            {s.scenario_title}
                          </span>
                          <span className="shrink-0 rounded-full bg-[#FAFAF8] px-2.5 py-0.5 text-[11px] font-bold text-[#4B5563]">
                            {s.language_name || s.language} · L{s.level}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280] tabular-nums">
                          <span>{s.user_turns} 句</span>
                          <span>{s.total_tokens.toLocaleString()} Token</span>
                          <span className="ml-auto text-[#9CA3AF]">
                            {formatDateTime(s.started_at)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
