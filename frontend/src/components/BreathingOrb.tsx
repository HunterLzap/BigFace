import { useRef } from 'react'

export type OrbPhase = 'idle' | 'recording' | 'thinking' | 'speaking'

interface BreathingOrbProps {
  phase: OrbPhase
  audioLevel: number
  canReplay: boolean
  onTapReplay: () => void
  onLongPressSlowReplay: () => void
}

export function BreathingOrb({
  phase,
  audioLevel,
  canReplay,
  onTapReplay,
  onLongPressSlowReplay,
}: BreathingOrbProps) {
  const pressTimerRef = useRef<number | null>(null)
  const longPressedRef = useRef(false)

  const handlePointerDown = () => {
    if (!canReplay || phase === 'recording' || phase === 'thinking') return
    longPressedRef.current = false
    pressTimerRef.current = window.setTimeout(() => {
      longPressedRef.current = true
      onLongPressSlowReplay()
    }, 450)
  }

  const handlePointerUp = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
    if (!canReplay || phase === 'recording' || phase === 'thinking') return
    if (!longPressedRef.current) {
      onTapReplay()
    }
  }

  const handlePointerCancel = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current)
      pressTimerRef.current = null
    }
  }

  const dynamicScale =
    phase === 'recording' || phase === 'speaking' ? 1 + audioLevel * 0.22 : 1

  const outerScale =
    phase === 'recording' || phase === 'speaking' ? 1.12 + audioLevel * 0.34 : 1.12

  const gradientClass =
    phase === 'recording'
      ? 'from-[#58CC02] via-[#7AE02B] to-[#3FB300] shadow-[0_24px_60px_rgba(88,204,2,0.35)]'
      : phase === 'speaking'
        ? 'from-[#38BDF8] via-[#60A5FA] to-[#22C55E] shadow-[0_24px_60px_rgba(56,189,248,0.32)]'
        : phase === 'thinking'
          ? 'from-[#A3E635] via-[#86EFAC] to-[#67E8F9] shadow-[0_20px_50px_rgba(134,239,172,0.28)]'
          : 'from-[#86EFAC] via-[#6EE7B7] to-[#7DD3FC] shadow-[0_20px_50px_rgba(110,231,183,0.28)]'

  const haloColor =
    phase === 'recording'
      ? 'bg-[#58CC02]/15'
      : phase === 'speaking'
        ? 'bg-[#38BDF8]/15'
        : 'bg-[#58CC02]/10'

  return (
    <div className="relative flex items-center justify-center select-none">
      {/* Soft breathing outer halo */}
      <div
        className={`absolute h-52 w-52 rounded-full transition-transform duration-150 ease-out ${haloColor}`}
        style={{ transform: `scale(${outerScale})` }}
      />

      {/* Core interactive orb */}
      <button
        type="button"
        aria-label="语音呼吸球"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerCancel}
        onPointerCancel={handlePointerCancel}
        onContextMenu={(e) => e.preventDefault()}
        className={`relative h-44 w-44 rounded-full bg-gradient-to-br transition-all duration-150 ease-out focus:outline-none active:scale-95 ${gradientClass} ${
          phase === 'idle' ? 'animate-orb-idle' : ''
        } ${phase === 'thinking' ? 'animate-orb-thinking' : ''}`}
        style={
          phase === 'recording' || phase === 'speaking'
            ? { transform: `scale(${dynamicScale})` }
            : undefined
        }
      >
        <div className="pointer-events-none absolute inset-4 rounded-full bg-white/25 blur-md" />
      </button>
    </div>
  )
}
