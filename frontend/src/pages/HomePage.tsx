import { ChevronDown, Clock, Settings } from 'lucide-react'
import type { HomeData } from '../lib/api'

interface HomePageProps {
  data: HomeData
  selectedLevel: number
  practiceMode: 'ai' | 'drill'
  onChangePracticeMode: (mode: 'ai' | 'drill') => void
  onOpenLevelDrawer: () => void
  onOpenHistory: () => void
  onOpenSettings: () => void
  onStartCall: () => void
  starting: boolean
}

export function HomePage({
  data,
  selectedLevel,
  practiceMode,
  onChangePracticeMode,
  onOpenLevelDrawer,
  onOpenHistory,
  onOpenSettings,
  onStartCall,
  starting,
}: HomePageProps) {
  const currentLang = data.languages.find((l) => l.code === data.language) || data.languages[0]

  return (
    <div className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between px-5 pt-4 pb-8 safe-top safe-bottom">
      <div>
        <header className="flex items-center justify-between">
          <button
            type="button"
            onClick={onOpenLevelDrawer}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold text-[#1F2937] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
          >
            <span>{currentLang?.native_name || 'English'}</span>
            <span className="text-[#58CC02]">L{selectedLevel}</span>
            <ChevronDown className="h-4 w-4 text-[#9CA3AF]" />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="历史与表达"
              onClick={onOpenHistory}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
            >
              <Clock className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="设置"
              onClick={onOpenSettings}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#4B5563] shadow-[0_2px_10px_rgba(0,0,0,0.04)] active:scale-95"
            >
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </header>

        <button
          type="button"
          onClick={onOpenHistory}
          className="mt-4 flex w-full items-center justify-center gap-2.5 text-xs font-medium text-[#6B7280] active:opacity-70"
        >
          <span>连续 {data.stats.streak_days} 天</span>
          <span className="text-[#D1D5DB]">·</span>
          <span>今日 {data.stats.today_sentences} 句</span>
          <span className="text-[#D1D5DB]">·</span>
          <span>新学 {data.stats.learned_sentences} 句</span>
        </button>
      </div>

      {/* Minimal focal center */}
      <main className="my-auto flex flex-col items-center justify-center py-8">
        <div className="mb-6 flex h-28 w-28 items-center justify-center rounded-full bg-[#58CC02]/12">
          <div className="h-18 w-18 rounded-full bg-gradient-to-br from-[#6CE00B] to-[#46A302] shadow-[0_10px_28px_rgba(88,204,2,0.28)]" />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight text-[#1F2937]">
          {currentLang?.native_name || 'English'}
        </h1>
        <p className="mt-1.5 text-sm font-bold text-[#58CC02]">Level {selectedLevel}</p>
      </main>

      {/* Bottom CTA */}
      <div>
        <div className="mb-3.5 flex justify-center">
          <div className="inline-flex rounded-full bg-[#ECEEE9] p-1">
            <button
              type="button"
              onClick={() => onChangePracticeMode('ai')}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
                practiceMode === 'ai' ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
              }`}
            >
              AI 对话
            </button>
            <button
              type="button"
              onClick={() => onChangePracticeMode('drill')}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-all ${
                practiceMode === 'drill' ? 'bg-white text-[#1F2937] shadow-xs' : 'text-[#6B7280]'
              }`}
            >
              日常快练
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={starting}
          onClick={onStartCall}
          className="w-full rounded-3xl bg-[#58CC02] py-4 text-lg font-extrabold tracking-wide text-white shadow-[0_5px_0_#46A302] transition-all active:translate-y-0.5 active:shadow-[0_2px_0_#46A302] disabled:opacity-60"
        >
          {starting ? '接通中...' : practiceMode === 'drill' ? '开始快练' : '开始对话'}
        </button>
      </div>
    </div>
  )
}
