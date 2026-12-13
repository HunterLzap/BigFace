import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Captions, Check, Mic, Send, X } from 'lucide-react'
import { BreathingOrb, type OrbPhase } from '../components/BreathingOrb'
import { api, type DrillQuestion, type DrillScoreResult } from '../lib/api'
import { SeamlessAudioPlayer } from '../lib/audioPlayer'
import { VoiceRecorder } from '../lib/audioRecorder'

interface DrillPageProps {
  language: string
  level: number
  audioPlayer: SeamlessAudioPlayer
  autoSubtitle: boolean
  voiceOverride: string
  onFinish: () => void
}

export function DrillPage({
  language,
  level,
  audioPlayer,
  autoSubtitle,
  voiceOverride,
  onFinish,
}: DrillPageProps) {
  const [questions, setQuestions] = useState<DrillQuestion[]>([])
  const [index, setIndex] = useState(0)
  const [phase, setPhase] = useState<OrbPhase>('thinking')
  const [audioLevel, setAudioLevel] = useState(0)
  const [showSubtitle, setShowSubtitle] = useState(autoSubtitle)
  const [showZh, setShowZh] = useState(false)
  const [result, setResult] = useState<DrillScoreResult | null>(null)
  const [passedCount, setPassedCount] = useState(0)
  const [errorMsg, setErrorMsg] = useState('')
  const [replayHint, setReplayHint] = useState('')

  const recorderRef = useRef<VoiceRecorder>(new VoiceRecorder())
  const phaseRef = useRef<OrbPhase>('thinking')

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  useEffect(() => {
    audioPlayer.setOnPlayingChange((playing) => {
      if (playing) {
        if (phaseRef.current !== 'recording') setPhase('speaking')
      } else if (phaseRef.current === 'speaking') {
        setPhase('idle')
      }
    })
    return () => audioPlayer.setOnPlayingChange(undefined)
  }, [audioPlayer])

  const playQuestionAudio = useCallback(
    async (q: DrillQuestion) => {
      setPhase('thinking')
      setErrorMsg('')
      audioPlayer.beginNewReply()
      try {
        const buf = await api.fetchDrillAudio(q.id, level, voiceOverride)
        setPhase('speaking')
        await audioPlayer.enqueueAudio(buf)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '语音加载失败')
        setPhase('idle')
      }
    },
    [audioPlayer, level, voiceOverride],
  )

  useEffect(() => {
    let cancelled = false
    api
      .listDrills(language, level)
      .then((res) => {
        if (cancelled) return
        setQuestions(res.questions)
        if (res.questions[0]) {
          playQuestionAudio(res.questions[0])
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : '加载题库失败')
          setPhase('idle')
        }
      })
    return () => {
      cancelled = true
      recorderRef.current.cancel()
      audioPlayer.stop()
    }
  }, [language, level, audioPlayer, playQuestionAudio])

  useEffect(() => {
    let rafId = 0
    const tick = () => {
      if (phaseRef.current === 'recording') {
        setAudioLevel(recorderRef.current.getLevel())
      } else if (phaseRef.current === 'speaking') {
        setAudioLevel(audioPlayer.getLevel())
      } else {
        setAudioLevel(0)
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [audioPlayer])

  const current = questions[index]

  const flashHint = (txt: string) => {
    setReplayHint(txt)
    window.setTimeout(() => setReplayHint(''), 1200)
  }

  const handlePrimaryPress = async () => {
    if (!current) return
    audioPlayer.unlock()
    setErrorMsg('')

    if (phase === 'recording') {
      const recorded = await recorderRef.current.stop()
      if (!recorded) {
        setPhase('idle')
        return
      }
      setPhase('thinking')
      try {
        const scored = await api.scoreDrillAudio(current.id, recorded.blob, recorded.mimeType)
        setResult(scored)
        if (scored.passed) {
          setPassedCount((c) => c + 1)
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '识别失败')
      } finally {
        setPhase('idle')
      }
      return
    }

    audioPlayer.stop()
    setResult(null)
    setShowZh(false)
    if (!autoSubtitle) setShowSubtitle(false)
    try {
      await recorderRef.current.start()
      setPhase('recording')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '无法开启麦克风')
      setPhase('idle')
    }
  }

  const handleNext = async () => {
    if (index + 1 < questions.length) {
      const nextIdx = index + 1
      setIndex(nextIdx)
      setResult(null)
      setShowZh(false)
      setShowSubtitle(autoSubtitle)
      playQuestionAudio(questions[nextIdx])
    } else {
      await api.completeDrill({ language, level, passed_count: passedCount }).catch(() => {})
      onFinish()
    }
  }

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between px-5 pt-4 pb-6 safe-top safe-bottom">
      <header className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={onFinish}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2">
          <span className="text-base font-bold text-[#1F2937]">日常快练</span>
          <span className="rounded-full bg-[#ECEEE9] px-2.5 py-0.5 text-xs font-bold text-[#4B5563]">
            {questions.length ? `${index + 1} / ${questions.length}` : ''}
          </span>
        </div>
        <div className="w-10" />
      </header>

      <main className="my-auto flex flex-col items-center justify-center">
        <BreathingOrb
          phase={phase}
          audioLevel={audioLevel}
          canReplay={audioPlayer.hasLastReply()}
          onTapReplay={() => {
            if (audioPlayer.replayLast()) {
              setPhase('speaking')
              flashHint('重播')
            }
          }}
          onLongPressSlowReplay={() => {
            if (audioPlayer.replayLast(0.8)) {
              setPhase('speaking')
              flashHint('0.8x')
            }
          }}
        />

        <div className="mt-5 h-5 text-xs font-semibold text-[#9CA3AF]">
          {replayHint || (errorMsg ? <span className="text-red-500">{errorMsg}</span> : '')}
        </div>

        {/* Single-sentence question caption */}
        {showSubtitle && current && (
          <button
            type="button"
            onClick={() => setShowZh((v) => !v)}
            className="mt-2 max-w-xs rounded-2xl bg-white px-5 py-3.5 text-center shadow-[0_4px_16px_rgba(0,0,0,0.05)] active:scale-[0.98]"
          >
            <p className="text-base font-medium text-[#1F2937]">{current.prompt}</p>
            {showZh && (
              <p className="mt-2 border-t border-[#F3F4F6] pt-2 text-sm text-[#6B7280]">
                {current.prompt_zh}
              </p>
            )}
          </button>
        )}

        {/* Instant 0-token local score card */}
        {result && (
          <div className="mt-4 w-full max-w-xs rounded-3xl bg-white p-4 shadow-[0_4px_18px_rgba(0,0,0,0.05)]">
            <div className="flex items-center justify-between">
              <span
                className={`text-sm font-bold ${
                  result.passed ? 'text-[#58CC02]' : 'text-[#D97706]'
                }`}
              >
                {result.feedback_zh}
              </span>
              <span className="text-xl font-black text-[#1F2937]">{result.score}</span>
            </div>
            <p className="mt-2 text-sm font-semibold text-[#1F2937]">{result.sample_answer}</p>
          </div>
        )}
      </main>

      <footer className="pb-4">
        <div className="flex items-center justify-center gap-8">
          {phase === 'recording' ? (
            <button
              type="button"
              aria-label="取消录音"
              onClick={() => {
                recorderRef.current.cancel()
                setPhase('idle')
              }}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ECEEE9] text-[#4B5563] active:scale-95"
            >
              <X className="h-6 w-6" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="查看原句"
              disabled={!current}
              onClick={() => setShowSubtitle((v) => !v)}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-30 ${
                showSubtitle
                  ? 'bg-[#1F2937] text-white'
                  : 'bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.05)]'
              }`}
            >
              <Captions className="h-6 w-6" />
            </button>
          )}

          <button
            type="button"
            aria-label={phase === 'recording' ? '发送语音' : '点击说话'}
            onClick={handlePrimaryPress}
            className={`flex h-20 w-20 items-center justify-center rounded-full text-white transition-all active:translate-y-0.5 ${
              phase === 'recording'
                ? 'bg-[#1F2937] shadow-[0_6px_0_#111827]'
                : 'bg-[#58CC02] shadow-[0_6px_0_#46A302]'
            }`}
          >
            {phase === 'recording' ? (
              <Send className="h-8 w-8 translate-x-0.5" />
            ) : (
              <Mic className="h-9 w-9" />
            )}
          </button>

          <button
            type="button"
            aria-label={index + 1 < questions.length ? '下一题' : '完成'}
            onClick={handleNext}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-[#1F2937] shadow-[0_2px_10px_rgba(0,0,0,0.05)] active:scale-95"
          >
            {index + 1 < questions.length ? (
              <ArrowRight className="h-6 w-6" />
            ) : (
              <Check className="h-6 w-6 text-[#58CC02]" />
            )}
          </button>
        </div>
      </footer>
    </div>
  )
}
