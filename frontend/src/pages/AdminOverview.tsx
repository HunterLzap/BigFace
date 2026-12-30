import { useState } from 'react'
import { RefreshCw } from 'lucide-react'

import type { AdminDashboard, NavSection } from '../lib/admin'

export type { AdminDashboard }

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

function DataTable({
  columns,
  rows,
}: {
  columns: string[]
  rows: Array<{ key: string; cells: (string | number)[] }>
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead className="text-xs text-[#6B7280]">
          <tr>
            {columns.map((c) => (
              <th key={c} className="py-3 pl-5 first:pl-0 first:text-left">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-[#F3F4F6]">
              {row.cells.map((value, i) => (
                <td key={columns[i]} className="py-3 pl-5 first:pl-0 first:text-left">
                  {value.toLocaleString()}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="py-6 text-center text-sm text-[#9CA3AF]">暂无数据</p>}
    </div>
  )
}

const tabs = ['近 7 天趋势', '模型健康', '语种与排行'] as const

export function AdminOverview({
  dashboard,
  usage,
  onNavigate,
  onRefresh,
  refreshing = false,
}: {
  dashboard?: AdminDashboard
  usage: { sessions_count: number; total_tokens: number; cache_hit_rate: number }
  onNavigate: (section: NavSection) => void
  onRefresh: () => void
  refreshing?: boolean
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0])
  const today = dashboard?.overview
  const health = dashboard?.upstream_today ?? dashboard?.upstream
  const speech = dashboard?.upstream ?? health
  const status = dashboard?.system_status
  const languages = dashboard?.languages ?? []
  const totals = {
    sessions: languages.reduce((sum, item) => sum + item.sessions, 0),
    turns: languages.reduce((sum, item) => sum + item.turns, 0),
  }

  const statusItems: Array<{ label: string; ready: boolean; target: NavSection }> = status
    ? [
        { label: '主模型', ready: status.llm_ready, target: 'llm' },
        { label: '备用模型', ready: status.fallback_llm_ready, target: 'llm' },
        { label: '语音识别', ready: status.asr_ready, target: 'asr' },
        { label: '语音合成', ready: status.tts_ready, target: 'tts' },
        { label: '微信登录', ready: status.wechat_ready, target: 'system' },
        { label: '激励广告', ready: status.ad_ready, target: 'system' },
        {
          label: `题库 ${status.topic_bank_total.toLocaleString()} 条`,
          ready: status.topic_bank_total > 0,
          target: 'topics',
        },
      ]
    : []

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold text-[#1F2937]">概览</h2>
        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-bold text-[#4B5563] transition-colors hover:bg-[#F3F4F6] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {statusItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2.5 rounded-3xl bg-white px-5 py-4 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <span className="mr-1 text-xs font-bold text-[#6B7280]">服务状态</span>
          {statusItems.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.target)}
              className="inline-flex items-center gap-2 rounded-full border border-[#ECEEE9] bg-[#FAFAF8] px-3 py-1.5 text-xs font-semibold text-[#374151] transition-colors hover:border-[#58CC02]/40 hover:bg-[#58CC02]/8"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  item.ready ? 'bg-[#58CC02]' : 'bg-[#D1D5DB]'
                }`}
              />
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <Metrics
          values={{
            累计用户: today?.total_users,
            累计通话: usage.sessions_count,
            '累计 Token': usage.total_tokens,
            缓存命中率: usage.cache_hit_rate + '%',
          }}
        />
        <div className="my-5 border-t border-[#ECEEE9]" />
        <Metrics
          values={{
            今日新增: today?.new_users_today,
            今日活跃: today?.active_users_today,
            今日对话句数: today?.turns_today,
            今日广告解锁: today?.ad_views_today,
          }}
        />
      </div>

      <div className="space-y-5 rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
        <div className="inline-flex flex-wrap rounded-2xl bg-[#ECEEE9] p-1">
          {tabs.map((label) => (
            <button
              key={label}
              type="button"
              aria-pressed={tab === label}
              onClick={() => setTab(label)}
              className="rounded-xl px-2 py-2 text-xs font-bold text-[#6B7280] aria-pressed:bg-white aria-pressed:text-[#1F2937] sm:px-4"
            >
              {label}
            </button>
          ))}
        </div>

        {!dashboard && <p className="text-sm text-[#9CA3AF]">暂无数据</p>}

        {tab === tabs[0] && dashboard && (
          <DataTable
            columns={['日期', '新增', '活跃', '通话', '句数', '广告', 'Token']}
            rows={dashboard.daily_7d.map((d) => ({
              key: d.date,
              cells: [d.date, d.new_users, d.active_users, d.sessions, d.turns, d.ad_views, d.tokens],
            }))}
          />
        )}

        {tab === tabs[1] && health && (
          <Metrics
            values={{
              今日模型请求数: health.llm_total,
              模型成功率: health.llm_total ? health.llm_success_rate + '%' : '—',
              限流次数: health.llm_rate_limited,
              备用触发次数: health.llm_fallback,
              平均耗时: health.llm_total ? health.llm_avg_latency_ms + ' ms' : '—',
              语音合成请求数: speech?.tts_total,
              语音合成成功率: speech?.tts_total !== 0 && speech?.tts_success_rate != null
                ? speech.tts_success_rate + '%'
                : '—',
              语音回退次数: speech?.tts_fallback,
            }}
          />
        )}

        {tab === tabs[2] && dashboard && (
          <>
            <div className="grid grid-cols-[1fr_2fr_2fr] items-center gap-4 text-sm">
              <strong>语种</strong>
              <strong>通话</strong>
              <strong>句数</strong>
              {languages.map((item) => (
                <div key={item.code} className="contents">
                  <span>{item.name || item.code}</span>
                  {(['sessions', 'turns'] as const).map((key) => (
                    <div key={key} className="tabular-nums">
                      {item[key].toLocaleString()}
                      <div className="mt-1 h-1.5 rounded-full bg-[#ECEEE9]">
                        <div
                          className="h-full rounded-full bg-[#58CC02]"
                          style={{ width: (100 * item[key]) / (totals[key] || 1) + '%' }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {!languages.length && <p className="text-center text-sm text-[#9CA3AF]">暂无数据</p>}
            <h3 className="pt-3 font-bold">Token 消耗前 10 名</h3>
            <DataTable
              columns={['用户', '来源', '今日句数', '累计 Token']}
              rows={dashboard.top_users.slice(0, 10).map((u) => ({
                key: u.id,
                cells: [
                  u.nickname || u.username,
                  u.auth_type === 'wechat' ? '微信' : '账密',
                  u.turns_today,
                  u.total_tokens,
                ],
              }))}
            />
          </>
        )}
      </div>
    </div>
  )
}
