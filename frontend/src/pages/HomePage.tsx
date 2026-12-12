import { useState } from 'react'
import { ChevronDown, Clock, Plus, Settings } from 'lucide-react'
import type { HomeData, ScenarioItem } from '../lib/api'

interface HomePageProps {
  data: HomeData
  selectedLevel: number
  selectedScenarioId: string | null
  practiceMode: 'ai' | 'drill'
  onChangePracticeMode: (mode: 'ai' | 'drill') => void
  onSelectScenario: (id: string) => void
  onOpenLevelDrawer: () => void
  onOpenHistory: () => void
  onOpenSettings: () => void
  onAddCustomTopic: (title: string) => Promise<void>
  onStartCall: () => void
  starting: boolean
}

export function HomePage({
  data,
  selectedLevel,
  selectedScenarioId,
  practiceMode,
  onChangePracticeMode,
  onSelectScenario,
  onOpenLevelDrawer,
  onOpenHistory,
  onOpenSettings,
  onAddCustomTopic,
  onStartCall,
  starting,
}: HomePageProps) {
  const [addingTopic, setAddingTopic] = useState(false)
  const [customTitle, setCustomTitle] = useState('')
  const [submittingTopic, setSubmittingTopic] = useState(false)

  const currentLang = data.languages.find((l) => l.code === data.language) || data.languages[0]

  const handleCreateTopic = async () => {
    const trimmed = customTitle.trim()
    if (!trimmed) return
    setSubmittingTopic(true)
    try {
      await onAddCustomTopic(trimmed)
      setCustomTitle('')
      setAddingTopic(false)
    } finally {
      setSubmittingTopic(false)
    }
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-md flex-col justify-between px-6 safe-top safe-bottom">
      {/* Top bar + single subtle stats line */}
      <div>
        <header className="flex items-center justify-between pt-2">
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

        {/* Minimal borderless stats line */}
        <button
          type="button"
          onClick={onOpenHistory}
          className="mt-5 flex w-full items-center justify-center gap-2.5 text-xs font-medium text-[#6B7280] active:opacity-70"
        >
          <span>连续 {data.stats.streak_days} 天</span>
          <span className="text-[#D1D5DB]">·</span>
          <span>今日 {data.stats.today_sentences} 句</span>
          <span className="text-[#D1D5DB]">·</span>
          <span>新学 {data.stats.learned_sentences} 句</span>
        </button>
      </div>

      {/* Center breathing space + topic pills */}
      <main className="my-auto py-8">
        <h1 className="text-center text-3xl font-extrabold tracking-tight text-[#1F2937]">
          聊点什么
        </h1>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
          {data.scenarios.map((sc: ScenarioItem) => {
            const active = sc.id === selectedScenarioId
            return (
              <button
                key={sc.id}
                type="button"
                onClick={() => onSelectScenario(sc.id)}
                className={`rounded-full px-5 py-2.5 text-sm font-semibold transition-all active:scale-95 ${
                  active
                    ? 'bg-[#1F2937] text-white shadow-sm'
                    : 'bg-white text-[#4B5563] shadow-[0_2px_8px_rgba(0,0,0,0.04)]'
                }`}
              >
                {sc.title}
              </button>
            )
          })}

          <button
            type="button"
            onClick={() => setAddingTopic((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full bg-[#ECEEE9] px-4 py-2.5 text-sm font-semibold text-[#4B5563] active:scale-95"
          >
            <Plus className="h-4 w-4" />
            自定义
          </button>
        </div>

        {addingTopic && (
          <div className="mt-5 flex items-center gap-2">
            <input
              autoFocus
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreateTopic()
              }}
              placeholder="输入想聊的话题"
              className="flex-1 rounded-2xl bg-white px-4 py-3 text-sm outline-none shadow-[0_2px_10px_rgba(0,0,0,0.04)] focus:ring-2 focus:ring-[#58CC02]/40"
            />
            <button
              type="button"
              disabled={submittingTopic || !customTitle.trim()}
              onClick={handleCreateTopic}
              className="rounded-2xl bg-[#1F2937] px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
            >
              确定
            </button>
          </div>
        )}
      </main>

      {/* Single primary CTA + minimal mode switch */}
      <footer className="pb-2">
        <div className="mb-4 flex justify-center">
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
      </footer>
    </div>
  )
}
