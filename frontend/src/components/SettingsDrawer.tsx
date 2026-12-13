import { useState } from 'react'
import { RefreshCw, Volume2, X } from 'lucide-react'
import { api } from '../lib/api'
import type { LearnerPrefs } from '../lib/prefs'

const CLIENT_VERSION = '0.2.0'

interface SettingsDrawerProps {
  open: boolean
  prefs: LearnerPrefs
  onChange: (next: LearnerPrefs) => void
  onClose: () => void
}

const SPEED_OPTIONS: { value: LearnerPrefs['playbackRate']; label: string }[] = [
  { value: 0.85, label: '偏慢' },
  { value: 1.0, label: '标准' },
  { value: 1.15, label: '偏快' },
]

export function SettingsDrawer({ open, prefs, onChange, onClose }: SettingsDrawerProps) {
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'latest' | 'available'>('idle')

  if (!open) return null

  const handleCheckUpdate = async () => {
    setUpdateStatus('checking')
    try {
      const res = await api.health()
      if (res.version && res.version !== CLIENT_VERSION) {
        setUpdateStatus('available')
      } else {
        setUpdateStatus('latest')
      }
    } catch {
      setUpdateStatus('idle')
    }
  }

  const handleApplyUpdate = () => {
    const url = new URL(window.location.href)
    url.searchParams.set('_v', String(Date.now()))
    window.location.replace(url.toString())
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-t-3xl bg-[#FAFAF8] px-6 pt-5 pb-9 shadow-2xl safe-bottom">
        <div className="flex items-center justify-between mb-7">
          <h2 className="text-lg font-bold text-[#1F2937]">体验设置</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#6B7280] shadow-xs active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5">
          {/* Volume */}
          <section className="rounded-3xl bg-white p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#1F2937]">
                <Volume2 className="h-4 w-4 text-[#58CC02]" />
                <span>音量</span>
              </div>
              <span className="tabular-nums text-xs font-bold text-[#6B7280]">
                {Math.round(prefs.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(prefs.volume * 100)}
              onChange={(e) =>
                onChange({ ...prefs, volume: Number(e.target.value) / 100 })
              }
              className="w-full accent-[#58CC02]"
            />
          </section>

          {/* Playback Speed */}
          <section className="rounded-3xl bg-white p-5">
            <div className="text-sm font-bold text-[#1F2937] mb-3.5">语速</div>
            <div className="grid grid-cols-3 gap-2.5">
              {SPEED_OPTIONS.map((opt) => {
                const active = prefs.playbackRate === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onChange({ ...prefs, playbackRate: opt.value })}
                    className={`rounded-2xl py-2.5 text-sm font-bold transition-all active:scale-95 ${
                      active
                        ? 'bg-[#58CC02] text-white shadow-[0_3px_0_#46A302]'
                        : 'bg-[#FAFAF8] text-[#4B5563]'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </section>

          {/* Default Subtitle Toggle */}
          <section className="flex items-center justify-between rounded-3xl bg-white p-5">
            <span className="text-sm font-bold text-[#1F2937]">练习时默认显示原句</span>
            <button
              type="button"
              role="switch"
              aria-checked={prefs.autoSubtitle}
              onClick={() => onChange({ ...prefs, autoSubtitle: !prefs.autoSubtitle })}
              className={`relative h-7 w-12 rounded-full transition-colors ${
                prefs.autoSubtitle ? 'bg-[#58CC02]' : 'bg-[#E5E7EB]'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                  prefs.autoSubtitle ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </section>

          {/* Lightweight OTA update check */}
          <section className="flex items-center justify-between rounded-3xl bg-white px-5 py-4">
            <span className="text-sm font-bold text-[#1F2937]">版本 {CLIENT_VERSION}</span>
            {updateStatus === 'available' ? (
              <button
                type="button"
                onClick={handleApplyUpdate}
                className="rounded-xl bg-[#58CC02] px-3.5 py-1.5 text-xs font-bold text-white active:scale-95"
              >
                立即更新
              </button>
            ) : (
              <button
                type="button"
                disabled={updateStatus === 'checking'}
                onClick={handleCheckUpdate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FAFAF8] px-3.5 py-1.5 text-xs font-bold text-[#4B5563] active:scale-95 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${updateStatus === 'checking' ? 'animate-spin' : ''}`}
                />
                {updateStatus === 'latest' ? '已是最新' : '检查更新'}
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
