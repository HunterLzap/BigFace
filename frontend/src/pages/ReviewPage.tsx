import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp, RotateCcw, Trophy } from 'lucide-react'
import { api, type ReviewData, type SessionDetail } from '../lib/api'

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
  const [showTranscript, setShowTranscript] = useState(false)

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
          {/* Exam verdict badge if exam mode */}
          {review?.exam && (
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

          {/* Concise summary */}
          {review?.summary_zh && (
            <p className="text-lg font-bold leading-relaxed text-[#1F2937]">{review.summary_zh}</p>
          )}

          {/* 3-5 curated phrasing upgrades */}
          {review?.highlights && review.highlights.length > 0 && (
            <div className="space-y-4">
              {review.highlights.map((item, idx) => (
                <div
                  key={`${item.turn_index}-${idx}`}
                  className="rounded-3xl bg-white p-5 shadow-[0_2px_12px_rgba(0,0,0,0.03)]"
                >
                  <p className="text-sm text-[#9CA3AF] line-through decoration-[#D1D5DB]">
                    {item.original}
                  </p>
                  <p className="mt-2 text-base font-bold text-[#1F2937]">{item.better}</p>
                  {item.reason_zh && (
                    <p className="mt-2.5 text-xs font-medium text-[#58CC02]">{item.reason_zh}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Collapsible full transcript */}
          {detail && detail.turns.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowTranscript((v) => !v)}
                className="flex w-full items-center justify-between rounded-2xl bg-white px-5 py-3.5 text-sm font-semibold text-[#4B5563]"
              >
                <span>完整对话 ({detail.turns.length})</span>
                {showTranscript ? (
                  <ChevronUp className="h-4 w-4 text-[#9CA3AF]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#9CA3AF]" />
                )}
              </button>

              {showTranscript && (
                <div className="mt-3 space-y-3">
                  {detail.turns.map((t) => (
                    <div
                      key={t.turn_index}
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                        t.role === 'user'
                          ? 'ml-8 bg-[#1F2937] text-white'
                          : 'mr-8 bg-white text-[#1F2937]'
                      }`}
                    >
                      <p>{t.transcript}</p>
                      {t.translation_zh && (
                        <p className="mt-1.5 text-xs opacity-70">{t.translation_zh}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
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
