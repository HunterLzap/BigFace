import { useState } from 'react'
import { Check, ChevronDown, Lock, Trophy, X } from 'lucide-react'
import type { LanguageItem } from '../lib/api'

interface LevelDrawerProps {
  open: boolean
  languages: LanguageItem[]
  selectedLanguage: string
  selectedLevel: number
  onClose: () => void
  onSelectLanguage: (code: string) => void
  onSelectLevel: (level: number) => void
  onStartExam: (level: number) => void
}

export function LevelDrawer({
  open,
  languages,
  selectedLanguage,
  selectedLevel,
  onClose,
  onSelectLanguage,
  onSelectLevel,
  onStartExam,
}: LevelDrawerProps) {
  const [langMenuOpen, setLangMenuOpen] = useState(false)

  if (!open) return null

  const activeLang = languages.find((l) => l.code === selectedLanguage) || languages[0]
  if (!activeLang) return null

  const { current_level, completed_slots, slots_per_level, exam_ready } = activeLang.progress

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 backdrop-blur-[2px]">
      <div className="w-full max-w-md rounded-t-3xl bg-[#FAFAF8] px-6 pt-5 pb-8 shadow-2xl safe-bottom max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-bold text-[#1F2937]">语种与等级</h2>
          <button
            type="button"
            onClick={() => {
              setLangMenuOpen(false)
              onClose()
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#6B7280] shadow-xs active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Custom minimalist dropdown matching BigFace UI */}
        <div className="relative mb-6">
          <button
            type="button"
            aria-label="选择语言"
            aria-expanded={langMenuOpen}
            onClick={() => setLangMenuOpen((v) => !v)}
            className={`flex w-full items-center justify-between rounded-2xl bg-white px-4 py-3.5 text-left transition-all shadow-[0_2px_10px_rgba(0,0,0,0.04)] border-2 ${
              langMenuOpen ? 'border-[#58CC02]' : 'border-transparent'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#1F2937]">{activeLang.native_name}</span>
              <span className="text-xs font-medium text-[#9CA3AF]">{activeLang.name}</span>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[#9CA3AF] transition-transform duration-200 ${
                langMenuOpen ? 'rotate-180 text-[#58CC02]' : ''
              }`}
            />
          </button>

          {langMenuOpen && (
            <div className="absolute left-0 right-0 z-20 mt-2 max-h-60 overflow-y-auto rounded-2xl bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.10)] border border-[#ECEEE9]">
              {languages.map((lang) => {
                const active = lang.code === activeLang.code
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => {
                      onSelectLanguage(lang.code)
                      setLangMenuOpen(false)
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition-colors ${
                      active ? 'bg-[#58CC02]/10' : 'hover:bg-[#FAFAF8]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-sm font-bold ${
                          active ? 'text-[#3F9700]' : 'text-[#1F2937]'
                        }`}
                      >
                        {lang.native_name}
                      </span>
                      <span className="text-xs text-[#9CA3AF]">{lang.name}</span>
                    </div>
                    {active && <Check className="h-4 w-4 text-[#58CC02]" />}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* L1-L6 ladder */}
        <div className="space-y-2.5">
          {activeLang.levels.map((lv) => {
            const isUnlocked = lv.level <= current_level
            const isCurrent = lv.level === current_level
            const isSelected = lv.level === selectedLevel

            return (
              <div
                key={lv.level}
                className={`rounded-2xl bg-white p-4 transition-all border-2 ${
                  isSelected
                    ? 'border-[#58CC02]'
                    : isUnlocked
                      ? 'border-transparent'
                      : 'border-transparent opacity-75'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={!isUnlocked}
                    onClick={() => {
                      onSelectLevel(lv.level)
                      setLangMenuOpen(false)
                      onClose()
                    }}
                    className="flex-1 text-left disabled:cursor-default"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-flex h-7 w-9 items-center justify-center rounded-lg text-xs font-bold ${
                          isUnlocked
                            ? 'bg-[#58CC02]/15 text-[#3F9700]'
                            : 'bg-[#F3F4F6] text-[#9CA3AF]'
                        }`}
                      >
                        L{lv.level}
                      </span>
                      <span className="font-semibold text-[#1F2937]">{lv.label}</span>
                      <span className="text-xs text-[#9CA3AF]">{lv.exam_ref}</span>
                    </div>
                  </button>

                  {!isUnlocked ? (
                    <button
                      type="button"
                      onClick={() => {
                        setLangMenuOpen(false)
                        onStartExam(lv.level)
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#F3F4F6] px-3 py-1.5 text-xs font-semibold text-[#4B5563] active:scale-95"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      跳级考
                    </button>
                  ) : isCurrent && lv.level < 6 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setLangMenuOpen(false)
                        onStartExam(lv.level)
                      }}
                      className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold active:scale-95 ${
                        exam_ready
                          ? 'bg-[#58CC02] text-white shadow-[0_2px_0_#46A302]'
                          : 'bg-[#F3F4F6] text-[#4B5563]'
                      }`}
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      晋级考核
                    </button>
                  ) : null}
                </div>

                {/* 3-slot progress indicator for current level */}
                {isCurrent && lv.level < 6 && (
                  <div className="mt-3 flex items-center gap-2">
                    {Array.from({ length: slots_per_level }).map((_, idx) => (
                      <div
                        key={idx}
                        className={`h-2 flex-1 rounded-full transition-colors ${
                          idx < completed_slots ? 'bg-[#58CC02]' : 'bg-[#ECEEE9]'
                        }`}
                      />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
