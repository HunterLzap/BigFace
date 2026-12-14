import { useEffect, useRef, useState } from 'react'
import { Captions, Lightbulb, Mic, PhoneOff, Send, Shuffle, X } from 'lucide-react'
import { BreathingOrb, type OrbPhase } from '../components/BreathingOrb'
import { api, type ReplyHint, type SessionMeta } from '../lib/api'
import { SeamlessAudioPlayer } from '../lib/audioPlayer'
import { VoiceRecorder } from '../lib/audioRecorder'
import { CallSocketClient } from '../lib/callSocket'

interface CallPageProps {
  session: SessionMeta
  audioPlayer: SeamlessAudioPlayer
  autoSubtitle: boolean
  voiceOverride: string
  onCallEnded: (sessionId: string) => void
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function CallPage({ session, audioPlayer, autoSubtitle, voiceOverride, onCallEnded }: CallPageProps) {
  const [phase, setPhase] = useState<OrbPhase>('thinking')
  const [title, setTitle] = useState(session.scenario_title)
  const [audioLevel, setAudioLevel] = useState(0)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [connected, setConnected] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [replayHint, setReplayHint] = useState('')

  const isExam = session.mode === 'exam'

  // Subtitle, translation & reply hints (disabled in exam mode)
  const [showSubtitle, setShowSubtitle] = useState(autoSubtitle && !isExam)
  const [lastTurnIndex, setLastTurnIndex] = useState<number | null>(null)
  const [lastSentence, setLastSentence] = useState('')
  const [translationZh, setTranslationZh] = useState('')
  const [translating, setTranslating] = useState(false)
  const [showHints, setShowHints] = useState(false)
  const [hints, setHints] = useState<ReplyHint[]>([])
  const [loadingHints, setLoadingHints] = useState(false)

  const socketRef = useRef<CallSocketClient | null>(null)
  const recorderRef = useRef<VoiceRecorder>(new VoiceRecorder())
  const phaseRef = useRef<OrbPhase>('thinking')
  const endedRef = useRef(false)

  useEffect(() => {
    phaseRef.current = phase
  }, [phase])

  // Call duration timer
  useEffect(() => {
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000)
    return () => window.clearInterval(id)
  }, [])

  // Real-time audio amplitude loop for BreathingOrb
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

  // Keep orb speaking state synced with actual Web Audio playback completion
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

  // Connect WebSocket
  useEffect(() => {
    const client = new CallSocketClient(
      session.session_id,
      (ev) => {
        if (ev.type === 'state') {
          if (phaseRef.current === 'recording') return
          if (ev.state === 'idle' && audioPlayer.isPlaying()) return
          setPhase(ev.state)
        } else if (ev.type === 'assistant_turn_start') {
          audioPlayer.beginNewReply()
          setLastTurnIndex(ev.turn_index)
          setLastSentence(ev.text || '')
          setTranslationZh('')
          setShowHints(false)
          setHints([])
          setErrorMsg('')
        } else if (ev.type === 'transcript_delta') {
          setLastSentence((prev) => prev + ev.delta)
        } else if (ev.type === 'turn_done') {
          if (ev.text) setLastSentence(ev.text)
          if (ev.turn_index !== undefined && ev.turn_index !== null) {
            setLastTurnIndex(ev.turn_index)
          }
        } else if (ev.type === 'session_meta') {
          if (ev.scenario_title) setTitle(ev.scenario_title)
        } else if (ev.type === 'reconnected') {
          if (ev.last_text) setLastSentence(ev.last_text)
          if (ev.last_turn_index !== null) setLastTurnIndex(ev.last_turn_index)
        } else if (ev.type === 'call_ended') {
          if (!endedRef.current) {
            endedRef.current = true
            onCallEnded(session.session_id)
          }
        } else if (ev.type === 'error') {
          setErrorMsg(ev.message)
          setPhase('idle')
        }
      },
      (audioBuf) => {
        setPhase('speaking')
        audioPlayer.enqueueAudio(audioBuf).catch(() => {})
      },
      (isConn) => setConnected(isConn),
      voiceOverride,
    )

    socketRef.current = client
    client.connect()

    return () => {
      recorderRef.current.cancel()
      audioPlayer.stop()
      client.close()
    }
  }, [session.session_id, audioPlayer, voiceOverride, onCallEnded])

  const flashReplayHint = (label: string) => {
    setReplayHint(label)
    window.setTimeout(() => setReplayHint(''), 1200)
  }

  const handleTapReplay = () => {
    if (audioPlayer.replayLast()) {
      setPhase('speaking')
      flashReplayHint('重播')
    }
  }

  const handleSlowReplay = () => {
    if (audioPlayer.replayLast(0.8)) {
      setPhase('speaking')
      flashReplayHint('0.8x')
    }
  }

  const handlePrimaryPress = async () => {
    audioPlayer.unlock()
    setErrorMsg('')

    // If currently recording -> stop and send
    if (phase === 'recording') {
      const recorded = await recorderRef.current.stop()
      if (!recorded) {
        setPhase('idle')
        return
      }
      setPhase('thinking')
      try {
        await socketRef.current?.sendAudio(recorded.blob, recorded.mimeType)
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : '发送失败')
        setPhase('idle')
      }
      return
    }

    // If AI is speaking or thinking -> interrupt and start recording
    if (phase === 'speaking' || phase === 'thinking') {
      audioPlayer.stop()
      socketRef.current?.sendInterrupt()
    }

    // Auto-hide subtitle & hints when learner starts speaking next turn
    if (!autoSubtitle) {
      setShowSubtitle(false)
    }
    setTranslationZh('')
    setShowHints(false)

    try {
      await recorderRef.current.start()
      setPhase('recording')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '无法开启麦克风')
      setPhase('idle')
    }
  }

  const handleCancelRecording = () => {
    recorderRef.current.cancel()
    setPhase('idle')
  }

  const handleTranslateSentence = async () => {
    if (isExam || lastTurnIndex === null || translating || translationZh) return
    setTranslating(true)
    try {
      const res = await api.translateTurn(session.session_id, lastTurnIndex)
      setTranslationZh(res.translation_zh)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '翻译失败')
    } finally {
      setTranslating(false)
    }
  }

  const handleToggleHints = async () => {
    if (isExam || lastTurnIndex === null) return
    if (showHints) {
      setShowHints(false)
      return
    }
    setShowHints(true)
    if (hints.length > 0 || loadingHints) return
    setLoadingHints(true)
    try {
      const res = await api.hintTurn(session.session_id, lastTurnIndex)
      setHints(res.hints)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '提示加载失败')
      setShowHints(false)
    } finally {
      setLoadingHints(false)
    }
  }

  const handleSwitchTopic = () => {
    if (isExam) return
    audioPlayer.unlock()
    audioPlayer.stop()
    recorderRef.current.cancel()
    setShowHints(false)
    setHints([])
    setTranslationZh('')
    setPhase('thinking')
    socketRef.current?.sendSwitchTopic()
  }

  const handleHangUp = () => {
    recorderRef.current.cancel()
    audioPlayer.stop()
    socketRef.current?.sendEndCall()
    if (!endedRef.current) {
      endedRef.current = true
      onCallEnded(session.session_id)
    }
  }

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between px-5 pt-4 pb-6 safe-top safe-bottom">
      {/* Minimal header */}
      <header className="flex items-center justify-between pt-2">
        <div className="flex items-center gap-2">
          <span className="text-base font-bold text-[#1F2937]">{title}</span>
          <span className="rounded-full bg-[#ECEEE9] px-2.5 py-0.5 text-xs font-bold text-[#4B5563]">
            L{session.level}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {!isExam && (
            <button
              type="button"
              aria-label="换话题"
              onClick={handleSwitchTopic}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#6B7280] shadow-[0_2px_8px_rgba(0,0,0,0.04)] active:scale-95"
            >
              <Shuffle className="h-4 w-4" />
            </button>
          )}
          <span className="tabular-nums text-sm font-semibold text-[#9CA3AF]">
            {connected ? formatDuration(elapsedSec) : '重连中'}
          </span>
        </div>
      </header>

      {/* Center focal breathing orb + optional single-sentence subtitle */}
      <main className="my-auto flex flex-col items-center justify-center">
        <BreathingOrb
          phase={phase}
          audioLevel={audioLevel}
          canReplay={audioPlayer.hasLastReply()}
          onTapReplay={handleTapReplay}
          onLongPressSlowReplay={handleSlowReplay}
        />

        <div className="mt-6 h-5 text-xs font-semibold text-[#9CA3AF]">
          {replayHint || (errorMsg ? <span className="text-red-500">{errorMsg}</span> : '')}
        </div>

        {/* Single-sentence on-demand caption (hidden by default; disabled in exam) */}
        {!isExam && showSubtitle && lastSentence && (
          <button
            type="button"
            onClick={handleTranslateSentence}
            className="mt-3 max-w-xs rounded-2xl bg-white px-5 py-3.5 text-center shadow-[0_4px_16px_rgba(0,0,0,0.05)] active:scale-[0.98]"
          >
            <p className="text-base leading-relaxed font-medium text-[#1F2937]">{lastSentence}</p>
            {translating && <p className="mt-2 text-xs text-[#9CA3AF]">...</p>}
            {translationZh && (
              <p className="mt-2 border-t border-[#F3F4F6] pt-2 text-sm text-[#6B7280]">
                {translationZh}
              </p>
            )}
          </button>
        )}
        {/* On-demand reply hints when learner is stuck (disabled in exam) */}
        {!isExam && showHints && (
          <div className="mt-3 w-full max-w-xs space-y-2">
            {loadingHints ? (
              <div className="rounded-2xl bg-white px-4 py-3 text-center text-xs text-[#9CA3AF]">
                ...
              </div>
            ) : (
              hints.map((h, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-white px-4 py-3 shadow-[0_4px_14px_rgba(0,0,0,0.04)]"
                >
                  <p className="text-sm font-bold text-[#1F2937]">{h.text}</p>
                  {h.zh && <p className="mt-0.5 text-xs text-[#6B7280]">{h.zh}</p>}
                </div>
              ))
            )}
          </div>
        )}
      </main>

      {/* Bottom minimalist controls */}
      <footer className="pb-4">
        <div className="flex items-center justify-center gap-5">
          {/* Left group: Subtitle + Reply Hint (or cancel while recording) */}
          {phase === 'recording' ? (
            <button
              type="button"
              aria-label="取消录音"
              onClick={handleCancelRecording}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ECEEE9] text-[#4B5563] active:scale-95"
            >
              <X className="h-6 w-6" />
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="查看原句"
                disabled={isExam || !lastSentence}
                onClick={() => setShowSubtitle((v) => !v)}
                className={`flex h-13 w-13 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-30 ${
                  showSubtitle
                    ? 'bg-[#1F2937] text-white'
                    : 'bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.05)]'
                }`}
              >
                <Captions className="h-5 w-5" />
              </button>
              {!isExam && (
                <button
                  type="button"
                  aria-label="接话提示"
                  disabled={lastTurnIndex === null}
                  onClick={handleToggleHints}
                  className={`flex h-13 w-13 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-30 ${
                    showHints
                      ? 'bg-[#58CC02] text-white'
                      : 'bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.05)]'
                  }`}
                >
                  <Lightbulb className="h-5 w-5" />
                </button>
              )}
            </div>
          )}

          {/* Center primary action: Tap to speak / Tap to send */}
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

          {/* Right button: Hang up */}
          <button
            type="button"
            aria-label="挂断"
            onClick={handleHangUp}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FEE2E2] text-[#EF4444] active:scale-95"
          >
            <PhoneOff className="h-6 w-6" />
          </button>
        </div>
      </footer>
    </div>
  )
}
