export interface LearnerPrefs {
  volume: number // 0.0 - 1.0
  playbackRate: 0.85 | 1.0 | 1.15
  autoSubtitle: boolean
  voiceOverride: string
}

const PREFS_KEY = 'bigface_learner_prefs'

export const DEFAULT_PREFS: LearnerPrefs = {
  volume: 1.0,
  playbackRate: 1.0,
  autoSubtitle: false,
  voiceOverride: '',
}

export function loadLearnerPrefs(): LearnerPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw)
    const rate = parsed.playbackRate === 0.85 || parsed.playbackRate === 1.15 ? parsed.playbackRate : 1.0
    const volume = typeof parsed.volume === 'number' ? Math.max(0, Math.min(1, parsed.volume)) : 1.0
    return {
      volume,
      playbackRate: rate,
      autoSubtitle: Boolean(parsed.autoSubtitle),
      voiceOverride: typeof parsed.voiceOverride === 'string' ? parsed.voiceOverride : '',
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function saveLearnerPrefs(prefs: LearnerPrefs): void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
}
