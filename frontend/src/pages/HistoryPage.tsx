import { useEffect, useState } from 'react'
import { ArrowLeft, Trophy } from 'lucide-react'
import { api, type LearnedExpression, type SessionListItem } from '../lib/api'

interface HistoryPageProps {
  onBack: () => void
  onOpenSession: (sessionId: string) => void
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
        <main className="space-y-3 pb-8">
          {sessions.length === 0 ? (
            <p className="py-20 text-center text-sm text-[#9CA3AF]">还没有对话记录</p>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onOpenSession(s.id)}
                className="w-full rounded-3xl bg-white p-5 text-left shadow-[0_2px_10px_rgba(0,0,0,0.03)] active:scale-[0.99]"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#1F2937]">{s.scenario_title}</span>
                    <span className="rounded-md bg-[#F3F4F6] px-2 py-0.5 text-xs font-bold text-[#6B7280]">
                      L{s.level}
                    </span>
                    {s.mode === 'exam' && s.exam_passed && (
                      <Trophy className="h-4 w-4 text-[#58CC02]" />
                    )}
                  </div>
                  <span className="text-xs text-[#9CA3AF]">{s.user_turns} 句</span>
                </div>
                {s.summary_zh && (
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#6B7280]">
                    {s.summary_zh}
                  </p>
                )}
              </button>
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
