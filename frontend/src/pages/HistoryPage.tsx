import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Trophy } from 'lucide-react'
import { api, type LearnedExpression, type SessionListItem } from '../lib/api'

interface HistoryPageProps {
  onBack: () => void
  onOpenSession: (sessionId: string) => void
}

function parseUtcDate(str: string): Date | null {
  if (!str) return null
  const m = String(str).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!m) {
    const fallback = new Date(str)
    return Number.isNaN(fallback.getTime()) ? null : fallback
  }
  return new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0)),
  )
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function HistoryPage({ onBack, onOpenSession }: HistoryPageProps) {
  const [tab, setTab] = useState<'sessions' | 'expressions'>('sessions')
  const [sessions, setSessions] = useState<SessionListItem[]>([])
  const [expressions, setExpressions] = useState<LearnedExpression[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
    Promise.all([api.listSessions(), api.listExpressions()])
      .then(([sRes, eRes]) => {
        setSessions(sRes.sessions)
        setExpressions(eRes.expressions)
      })
      .finally(() => setLoading(false))
  }, [])

  const timelineGroups = useMemo(() => {
    const now = new Date()
    const todayKey = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
    const yd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    const yesterdayKey = `${yd.getFullYear()}-${pad2(yd.getMonth() + 1)}-${pad2(yd.getDate())}`

    const groups: { dateKey: string; dateLabel: string; items: (SessionListItem & { timeText: string })[] }[] = []
    const map = new Map<string, (typeof groups)[number]>()

    for (const s of sessions) {
      const dt = parseUtcDate(s.started_at)
      let dateKey = 'unknown'
      let dateLabel = '更早'
      let timeText = ''
      if (dt) {
        const y = dt.getFullYear()
        const mo = dt.getMonth() + 1
        const d = dt.getDate()
        dateKey = `${y}-${pad2(mo)}-${pad2(d)}`
        timeText = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`
        if (dateKey === todayKey) dateLabel = '今天'
        else if (dateKey === yesterdayKey) dateLabel = '昨天'
        else if (y === now.getFullYear()) dateLabel = `${mo}月${d}日`
        else dateLabel = `${y}年${mo}月${d}日`
      }
      let g = map.get(dateKey)
      if (!g) {
        g = { dateKey, dateLabel, items: [] }
        map.set(dateKey, g)
        groups.push(g)
      }
      g.items.push({ ...s, timeText })
    }
    return groups
  }, [sessions])

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-6 safe-top safe-bottom">
      <header className="flex items-center justify-between pt-2 pb-5">
        <button
          type="button"
          onClick={onBack}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="flex rounded-full bg-[#ECEEE9] p-1">
          <button
            type="button"
            onClick={() => setTab('sessions')}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
              tab === 'sessions' ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
            }`}
          >
            记录
          </button>
          <button
            type="button"
            onClick={() => setTab('expressions')}
            className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
              tab === 'expressions' ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
            }`}
          >
            新学表达
          </button>
        </div>

        <div className="w-10" />
      </header>

      {loading ? (
        <div className="py-20 text-center text-sm text-[#9CA3AF]">加载中...</div>
      ) : tab === 'sessions' ? (
        <main className="space-y-6 pb-8">
          {timelineGroups.length === 0 ? (
            <p className="py-20 text-center text-sm text-[#9CA3AF]">还没有对话记录</p>
          ) : (
            timelineGroups.map((group) => (
              <section key={group.dateKey}>
                <h2 className="mb-3 pl-1 text-xs font-extrabold text-[#6B7280]">{group.dateLabel}</h2>
                <div className="space-y-0">
                  {group.items.map((s, idx) => (
                    <div key={s.id} className="flex items-stretch">
                      <div className="mr-3 flex w-4 flex-col items-center">
                        <span className="mt-4 h-2.5 w-2.5 shrink-0 rounded-full bg-[#58CC02]" />
                        {idx < group.items.length - 1 && (
                          <span className="mt-1 w-0.5 flex-1 bg-[#E5E7EB]" />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenSession(s.id)}
                        className="mb-3 flex-1 rounded-3xl bg-white p-4 text-left shadow-[0_2px_10px_rgba(0,0,0,0.03)] active:scale-[0.99]"
                      >
                        <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                          <span className="font-bold">{s.timeText}</span>
                          <div className="flex items-center gap-2">
                            <span className="rounded-md bg-[#F3F4F6] px-2 py-0.5 font-bold text-[#6B7280]">
                              L{s.level}
                            </span>
                            {s.mode === 'exam' && s.exam_passed && (
                              <Trophy className="h-3.5 w-3.5 text-[#58CC02]" />
                            )}
                            <span>{s.user_turns} 句</span>
                          </div>
                        </div>
                        <p className="mt-1.5 text-base font-bold text-[#1F2937]">{s.scenario_title}</p>
                        {s.topic_preview && (
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#6B7280]">
                            {s.topic_preview}
                          </p>
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </main>
      ) : (
        <main className="space-y-3 pb-8">
          {expressions.length === 0 ? (
            <p className="py-20 text-center text-sm text-[#9CA3AF]">完成复盘后会收录地道表达</p>
          ) : (
            expressions.map((ex, idx) => (
              <div
                key={`${ex.session_id}-${idx}`}
                className="rounded-3xl bg-white p-5 shadow-[0_2px_10px_rgba(0,0,0,0.03)]"
              >
                <p className="text-base font-bold text-[#1F2937]">{ex.better}</p>
                {ex.original && (
                  <p className="mt-1.5 text-xs text-[#9CA3AF] line-through">{ex.original}</p>
                )}
                {ex.reason_zh && (
                  <p className="mt-2 text-xs font-medium text-[#58CC02]">{ex.reason_zh}</p>
                )}
              </div>
            ))
          )}
        </main>
      )}
    </div>
  )
}
