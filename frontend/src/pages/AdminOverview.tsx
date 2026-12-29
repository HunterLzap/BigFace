import { useState } from 'react'

interface Counts {
  new_users: number
  active_users: number
  sessions: number
  turns: number
  tokens: number
  ad_views: number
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
  daily_7d: Array<Counts & { date: string }>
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
    auth_type: string
    status: string
    sessions_count: number
    turns_today: number
    total_tokens: number
  }>
}

function Metrics({ values }: { values: Record<string, number | string | undefined> }) {
  return (
    <dl className="grid grid-cols-2 gap-5 sm:grid-cols-4">
      {Object.entries(values).map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs font-semibold text-[#6B7280]">{label}</dt>
          <dd className="mt-1 break-all text-lg font-extrabold tabular-nums lg:text-xl">
            {value?.toLocaleString() ?? '—'}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function DataTable({ columns, rows }: { columns: string[]; rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead className="text-xs text-[#6B7280]">
          <tr>{columns.map(c => <th key={c} className="py-3 pl-5 first:pl-0 first:text-left">{c}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row[0]} className="border-t border-[#F3F4F6]">
              {row.map((value, i) => (
                <td key={columns[i]} className="py-3 pl-5 first:pl-0 first:text-left">{value.toLocaleString()}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="py-6 text-center text-sm">暂无数据</p>}
    </div>
  )
}

const tabs = ['近 7 天趋势', '模型健康', '语种与排行']

export function AdminOverview({ dashboard, usage }: {
  dashboard?: AdminDashboard
  usage: { sessions_count: number; total_tokens: number; cache_hit_rate: number }
}) {
  const [tab, setTab] = useState(tabs[0])
  const today = dashboard?.overview
  const health = dashboard?.upstream_today
  const languages = dashboard?.languages ?? []
  const totals = {
    sessions: languages.reduce((sum, item) => sum + item.sessions, 0),
    turns: languages.reduce((sum, item) => sum + item.turns, 0),
  }

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-extrabold">概览</h2>
      <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <Metrics values={{
          累计用户: today?.total_users, 累计通话: usage.sessions_count,
          '累计 Token': usage.total_tokens, 缓存命中率: usage.cache_hit_rate + '%',
        }} />
        <div className="my-5 border-t border-[#ECEEE9]" />
        <Metrics values={{
          今日新增: today?.new_users_today, 今日活跃: today?.active_users_today,
          今日对话句数: today?.turns_today, 今日广告解锁: today?.ad_views_today,
        }} />
      </div>
      <div className="space-y-5 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <div className="inline-flex flex-wrap rounded-2xl bg-[#ECEEE9] p-1">
          {tabs.map(label => (
            <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}
              className="rounded-xl px-2 py-2 text-xs font-bold text-[#6B7280] aria-pressed:bg-white aria-pressed:text-[#1F2937] sm:px-4">
              {label}
            </button>
          ))}
        </div>
        {!dashboard && <p className="text-sm">暂无数据</p>}
        {tab === tabs[0] && dashboard && (
          <DataTable columns={['日期', '新增', '活跃', '通话', '句数', '广告', 'Token']}
            rows={dashboard.daily_7d.map(d => [d.date, d.new_users, d.active_users, d.sessions, d.turns, d.ad_views, d.tokens])} />
        )}
        {tab === tabs[1] && health && (
          <Metrics values={{
            今日请求数: health.llm_total, 成功率: health.llm_total ? health.llm_success_rate + '%' : '—',
            限流次数: health.llm_rate_limited, 备用触发次数: health.llm_fallback,
            平均耗时: health.llm_total ? health.llm_avg_latency_ms + ' ms' : '—',
          }} />
        )}
        {tab === tabs[2] && dashboard && (
          <>
            <div className="grid grid-cols-[1fr_2fr_2fr] items-center gap-4 text-sm">
              <strong>语种</strong><strong>通话</strong><strong>句数</strong>
              {languages.map(item => (
                <div key={item.code} className="contents">
                  <span>{item.name || item.code}</span>
                  {(['sessions', 'turns'] as const).map(key => (
                    <div key={key} className="tabular-nums">
                      {item[key].toLocaleString()}
                      <div className="mt-1 h-1.5 rounded-full bg-[#ECEEE9]">
                        <div className="h-full rounded-full bg-[#58CC02]"
                          style={{ width: 100 * item[key] / (totals[key] || 1) + '%' }} />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {!languages.length && <p className="text-center text-sm">暂无数据</p>}
            <h3 className="pt-3 font-bold">Token 消耗前 10 名</h3>
            <DataTable columns={['用户名', '来源', '今日句数', '累计 Token']}
              rows={dashboard.top_users.slice(0, 10).map(u => [
                u.username, u.auth_type === 'wechat' ? '微信' : '账密', u.turns_today, u.total_tokens,
              ])} />
          </>
        )}
      </div>
    </div>
  )
}
