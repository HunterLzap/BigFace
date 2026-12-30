import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

import { adminApiUrl } from '../lib/admin'

interface TopicLanguage {
  code: string
  name: string
}

interface TopicLevelRow {
  level: number
  cefr: string
  label: string
  counts: Record<string, number>
  total: number
}

interface AdminTopicsData {
  total: number
  target_per_cell: number
  cells_ready: number
  cells_total: number
  languages: TopicLanguage[]
  levels: TopicLevelRow[]
}

function cellTone(count: number, target: number): string {
  if (count >= target) {
    return 'bg-[#58CC02]/14 text-[#357D00]'
  }
  if (count > 0) {
    return 'bg-amber-50 text-amber-700'
  }
  return 'bg-[#F9FAFB] text-[#9CA3AF]'
}

export function AdminTopics() {
  const [data, setData] = useState<AdminTopicsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)

  const loadTopics = useCallback(async () => {
    setLoading(true)
    setError(false)
    try {
      const res = await fetch(adminApiUrl('/api/admin/topics'), {
        credentials: 'same-origin',
      })
      if (!res.ok) throw new Error()
      setData(await res.json())
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadTopics()
  }, [loadTopics])

  const target = data?.target_per_cell || 30

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-extrabold text-[#1F2937]">题库</h2>
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadTopics()}
          className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-bold text-[#4B5563] transition-colors hover:bg-[#F3F4F6] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </button>
      </div>

      {error ? (
        <div className="rounded-3xl bg-white p-10 text-center shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          <p className="text-sm text-[#6B7280]">加载失败</p>
          <button
            type="button"
            onClick={() => void loadTopics()}
            className="mt-3 rounded-xl bg-[#FAFAF8] px-4 py-2 text-xs font-bold text-[#1F2937] hover:bg-[#ECEEE9]"
          >
            重试
          </button>
        </div>
      ) : !data ? (
        <div className="rounded-3xl bg-white p-12 text-center text-sm text-[#9CA3AF] shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
          加载中…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
              <div className="text-xs font-semibold text-[#6B7280]">总话题数</div>
              <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#1F2937]">
                {data.total.toLocaleString()}
              </div>
            </div>
            <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
              <div className="text-xs font-semibold text-[#6B7280]">满格覆盖</div>
              <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#1F2937]">
                {data.cells_ready}
                <span className="text-base font-bold text-[#9CA3AF]"> / {data.cells_total}</span>
              </div>
            </div>
            <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
              <div className="text-xs font-semibold text-[#6B7280]">支持语种</div>
              <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#1F2937]">
                {data.languages.length}
              </div>
            </div>
          </div>

          <div className="rounded-3xl bg-white p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
            <h3 className="mb-4 font-extrabold text-[#1F2937]">语种 × 等级覆盖矩阵</h3>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-center text-xs">
                <thead>
                  <tr className="border-b border-[#F3F4F6] text-[#6B7280]">
                    <th className="py-3 pr-4 text-left font-bold">语种</th>
                    {data.levels.map((lvl) => (
                      <th key={lvl.level} className="px-2 py-3 font-bold whitespace-nowrap">
                        <div>L{lvl.level}</div>
                        <div className="mt-0.5 text-[11px] font-semibold text-[#9CA3AF]">
                          {lvl.cefr}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 pl-4 text-right font-bold whitespace-nowrap">合计</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6]">
                  {data.languages.map((lang) => {
                    const langTotal = data.levels.reduce(
                      (sum, lvl) => sum + (lvl.counts[lang.code] ?? 0),
                      0,
                    )
                    return (
                      <tr key={lang.code} className="hover:bg-[#FAFAF8]">
                        <td className="py-3 pr-4 text-left text-sm font-bold text-[#1F2937] whitespace-nowrap">
                          {lang.name}
                        </td>
                        {data.levels.map((lvl) => {
                          const count = lvl.counts[lang.code] ?? 0
                          return (
                            <td key={lvl.level} className="px-2 py-2.5">
                              <span
                                className={`inline-flex min-w-11 items-center justify-center rounded-xl px-2.5 py-1 text-xs font-bold tabular-nums ${cellTone(count, target)}`}
                              >
                                {count}
                              </span>
                            </td>
                          )
                        })}
                        <td className="py-3 pl-4 text-right text-sm font-extrabold tabular-nums text-[#374151]">
                          {langTotal.toLocaleString()}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-[#ECEEE9] font-extrabold text-[#374151]">
                    <td className="pt-3.5 pr-4 text-left text-xs text-[#6B7280]">合计</td>
                    {data.levels.map((lvl) => (
                      <td key={lvl.level} className="px-2 pt-3.5 tabular-nums">
                        {lvl.total.toLocaleString()}
                      </td>
                    ))}
                    <td className="pt-3.5 pl-4 text-right text-sm tabular-nums text-[#1F2937]">
                      {data.total.toLocaleString()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
