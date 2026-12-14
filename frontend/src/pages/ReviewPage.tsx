import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp, RotateCcw, Trophy } from 'lucide-react'
import { api, type ReviewData, type ReviewHighlight, type SessionDetail } from '../lib/api'

interface ReviewPageProps {
  sessionId: string
  onBackHome: () => void
  onPracticeAgain: (detail: SessionDetail['session']) => void
}

export function ReviewPage({ sessionId, onBackHome, onPracticeAgain }: ReviewPageProps) {
  const [detail, setDetail] = useState<SessionDetail | null>(null)
  const [review, setReview] = useState<ReviewData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [expandedTurns, setExpandedTurns] = useState<Record<number, boolean>>({})

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')

    const load = async () => {
      try {
        const d = await api.getSession(sessionId)
        if (cancelled) return
        setDetail(d)
        if (d.session.review) {
          setReview(d.session.review)
          setLoading(false)
          return
        }
        const r = await api.getOrCreateReview(sessionId)
        if (cancelled) return
        setReview(r.review)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '复盘生成失败')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    load()
    return () => {
      cancelled = true
    }
  }, [sessionId])

  const highlightMap = useMemo(() => {
    const map = new Map<number, ReviewHighlight>()
    for (const h of review?.highlights || []) {
      if (h && h.turn_index !== undefined && h.turn_index !== null) {
        map.set(Number(h.turn_index), h)
      }
    }
    return map
  }, [review])

  const toggleCorrection = (turnIndex: number) => {
    setExpandedTurns((prev) => ({ ...prev, [turnIndex]: !prev[turnIndex] }))
  }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col px-6 safe-top safe-bottom">
      <header className="flex items-center justify-between pt-2 pb-6">
        <button
          type="button"
          onClick={onBackHome}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="text-base font-bold text-[#1F2937]">
          {detail?.session.scenario_title || '复盘'}
        </span>
        <div className="w-10" />
      </header>

      {loading ? (
        <div className="my-auto flex flex-col items-center justify-center py-20">
          <div className="h-12 w-12 rounded-full bg-[#58CC02]/20 animate-orb-thinking" />
          <p className="mt-4 text-sm font-medium text-[#6B7280]">整理复盘中...</p>
        </div>
      ) : error ? (
        <div className="my-auto rounded-3xl bg-white p-6 text-center">
          <p className="text-sm text-red-500">{error}</p>
          <button
            type="button"
            onClick={onBackHome}
            className="mt-5 rounded-2xl bg-[#1F2937] px-6 py-2.5 text-sm font-bold text-white"
          >
            返回首页
          </button>
        </div>
      ) : (
        <main className="flex-1 space-y-6 pb-8">
          {/* Full conversation expanded by default */}
          {detail && detail.turns.length > 0 && (
            <div className="space-y-4">
              {detail.turns.map((t) => {
                const corr = t.role === 'user' ? (t.correction || highlightMap.get(t.turn_index) || null) : null
                const isExpanded = Boolean(expandedTurns[t.turn_index])
                if (t.role === 'user') {
                  return (
                    <div key={t.turn_index} className="flex flex-col items-end">
                      <div className="max-w-[86%] overflow-hidden rounded-2xl bg-[#1F2937] text-sm leading-relaxed text-white">
                        <div className="px-4 py-3">
                          <p>{t.transcript}</p>
                        </div>
                        {corr && (
                          <button
                            type="button"
                            onClick={() => toggleCorrection(t.turn_index)}
                            className="w-full border-t border-white/10 bg-[#2B3544] px-4 py-2.5 text-left"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-xs font-bold text-[#8CE83A]">表达与读法优化</span>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5 text-[#8CE83A]" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 text-[#8CE83A]" />
                              )}
                            </div>
                            {isExpanded && (
                              <div className="mt-2.5 border-t border-white/10 pt-2.5">
                                {corr.original && (
                                  <p className="text-xs text-[#9CA3AF] line-through">{corr.original}</p>
                                )}
                                <p className="mt-1 text-sm font-bold text-white">{corr.better}</p>
                                {corr.reason_zh && (
                                  <p className="mt-1.5 text-xs text-[#D1D5DB]">{corr.reason_zh}</p>
                                )}
                                {corr.pronunciation_tip && (
                                  <div className="mt-2 flex items-start gap-2 rounded-xl bg-[#58CC02]/15 px-3 py-2">
                                    <span className="mt-0.5 shrink-0 text-[11px] font-extrabold text-[#8CE83A]">
                                      读法
                                    </span>
                                    <span className="text-xs text-[#E5F9D2]">{corr.pronunciation_tip}</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                }
                return (
                  <div key={t.turn_index} className="flex flex-col items-start">
                    <div className="max-w-[86%] rounded-2xl bg-white px-4 py-3 text-sm leading-relaxed text-[#1F2937] shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                      <p>{t.transcript}</p>
                      {t.translation_zh && (
                        <p className="mt-1.5 text-xs opacity-70">{t.translation_zh}</p>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Overall detailed evaluation placed at the bottom */}
          {review && (review.exam || review.summary_zh || (review.details && review.details.length > 0)) && (
            <section className="space-y-4 pt-2">
              {review.exam && (
                <div
                  className={`rounded-3xl p-5 ${
                    review.exam.passed
                      ? 'bg-[#58CC02]/12 text-[#2E7D00]'
                      : 'bg-[#FEF3C7] text-[#92400E]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-lg font-extrabold">
                      <Trophy className="h-5 w-5" />
                      <span>{review.exam.passed ? '考核通过' : '差一点'}</span>
                    </div>
                    <span className="text-2xl font-black">{review.exam.overall_score}</span>
                  </div>
                  {review.exam.verdict_zh && (
                    <p className="mt-2 text-sm font-medium opacity-90">{review.exam.verdict_zh}</p>
                  )}
                </div>
              )}

              {(review.summary_zh || (review.details && review.details.length > 0)) && (
                <div className="rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)]">
                  <p className="mb-1.5 text-xs font-bold text-[#9CA3AF]">整体评价</p>
                  {review.summary_zh && (
                    <p className="text-base font-bold leading-relaxed text-[#1F2937]">
                      {review.summary_zh}
                    </p>
                  )}
                  {review.details && review.details.length > 0 && (
                    <div className="mt-4 space-y-3 border-t border-[#F3F4F6] pt-4">
                      {review.details.map((pt, idx) => (
                        <div key={idx}>
                          <p className="text-xs font-extrabold text-[#3F9700]">{pt.label}</p>
                          <p className="mt-1 text-xs leading-relaxed text-[#4B5563]">{pt.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </main>
      )}

      {!loading && detail && (
        <footer className="pb-2 pt-2">
          <button
            type="button"
            onClick={() => onPracticeAgain(detail.session)}
            className="flex w-full items-center justify-center gap-2 rounded-3xl bg-[#58CC02] py-4 text-base font-extrabold text-white shadow-[0_5px_0_#46A302] active:translate-y-0.5 active:shadow-[0_2px_0_#46A302]"
          >
            <RotateCcw className="h-5 w-5" />
            再来一轮
          </button>
        </footer>
      )}
    </div>
  )
}
