import { useCallback, useEffect, useRef, useState } from 'react'
import { LevelDrawer } from './components/LevelDrawer'
import { SettingsDrawer } from './components/SettingsDrawer'
import {
  api,
  saveAccessCode,
  saveUserToken,
  type HomeData,
  type SessionDetail,
  type SessionMeta,
} from './lib/api'
import { SeamlessAudioPlayer } from './lib/audioPlayer'
import { loadLearnerPrefs, saveLearnerPrefs, type LearnerPrefs } from './lib/prefs'
import { AdminPage } from './pages/AdminPage'
import { CallPage } from './pages/CallPage'
import { DrillPage } from './pages/DrillPage'
import { HistoryPage } from './pages/HistoryPage'
import { HomePage } from './pages/HomePage'
import { ReviewPage } from './pages/ReviewPage'

type Screen =
  | { name: 'home' }
  | { name: 'call'; session: SessionMeta }
  | { name: 'drill' }
  | { name: 'review'; sessionId: string }
  | { name: 'history' }

export function App() {
  if (/\/admin\/?$/.test(window.location.pathname)) {
    return (
      <div className="h-full w-full bg-[#FAFAF8]">
        <AdminPage />
      </div>
    )
  }

  return <LearnerApp />
}

function LearnerApp() {
  const [authChecked, setAuthChecked] = useState(false)
  const [authMode, setAuthMode] = useState<'user' | 'code' | 'open'>('open')
  const [authenticated, setAuthenticated] = useState(false)
  const [currentUsername, setCurrentUsername] = useState<string | null>(null)
  const [accessInput, setAccessInput] = useState('')
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [authError, setAuthError] = useState('')

  const [language, setLanguage] = useState('en')
  const [selectedLevel, setSelectedLevel] = useState(1)
  const [selectedScenarioId, setSelectedScenarioId] = useState<string | null>(null)
  const [practiceMode, setPracticeMode] = useState<'ai' | 'drill'>('ai')
  const [homeData, setHomeData] = useState<HomeData | null>(null)
  const [starting, setStarting] = useState(false)

  const [screen, setScreen] = useState<Screen>({ name: 'home' })
  const [levelDrawerOpen, setLevelDrawerOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [prefs, setPrefs] = useState<LearnerPrefs>(() => loadLearnerPrefs())

  // Shared AudioPlayer unlocked synchronously inside Start Call tap gesture for iOS Safari
  const audioPlayerRef = useRef<SeamlessAudioPlayer | null>(null)
  if (!audioPlayerRef.current) {
    audioPlayerRef.current = new SeamlessAudioPlayer()
  }

  useEffect(() => {
    audioPlayerRef.current?.setVolume(prefs.volume)
    audioPlayerRef.current?.setDefaultRate(prefs.playbackRate)
    saveLearnerPrefs(prefs)
  }, [prefs])

  useEffect(() => {
    return () => {
      audioPlayerRef.current?.dispose()
    }
  }, [])

  const loadHome = useCallback(async (lang: string) => {
    const data = await api.getHome(lang)
    setHomeData(data)
    const curLevel = data.progress?.current_level || 1
    setSelectedLevel((prev) => (prev > curLevel ? curLevel : prev))
    setSelectedScenarioId((prev) => {
      if (prev && data.scenarios.some((s) => s.id === prev)) return prev
      return data.scenarios[0]?.id || null
    })
  }, [])

  useEffect(() => {
    api
      .authStatus()
      .then((res) => {
        setAuthMode(res.mode)
        setAuthenticated(res.authenticated)
        setCurrentUsername(res.user?.username || null)
        setAuthChecked(true)
        if (res.authenticated) {
          loadHome(language).catch(() => {})
        }
      })
      .catch(() => setAuthChecked(true))
  }, [language, loadHome])

  const handleUnlock = async () => {
    setAuthError('')
    try {
      await api.verifyCode(accessInput)
      saveAccessCode(accessInput)
      setAuthenticated(true)
      await loadHome(language)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '口令不正确')
    }
  }

  const handleUserLogin = async () => {
    setAuthError('')
    try {
      const res = await api.login(loginUsername, loginPassword)
      saveUserToken(res.token)
      setCurrentUsername(res.user.username)
      setAuthenticated(true)
      setLoginPassword('')
      await loadHome(language)
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : '用户名或密码错误')
    }
  }

  const handleLogout = async () => {
    await api.logout().catch(() => {})
    saveUserToken('')
    setCurrentUsername(null)
    setAuthenticated(false)
    setSettingsOpen(false)
    setScreen({ name: 'home' })
  }

  const handleSelectLanguage = async (code: string) => {
    setLanguage(code)
    const data = await api.getHome(code)
    setHomeData(data)
    setSelectedLevel(data.progress?.current_level || 1)
    setSelectedScenarioId(data.scenarios[0]?.id || null)
  }

  const handleAddCustomTopic = async (title: string) => {
    const created = await api.createScenario({ title, language, level: selectedLevel })
    await loadHome(language)
    setSelectedScenarioId(created.id)
  }

  const handleStartCall = async (override?: { level?: number; mode?: 'practice' | 'exam'; scenarioId?: string | null }) => {
    // Unlock iOS Web Audio synchronously on click!
    audioPlayerRef.current?.unlock()
    if (!override?.mode && practiceMode === 'drill') {
      setScreen({ name: 'drill' })
      return
    }
    setStarting(true)
    try {
      const mode = override?.mode || 'practice'
      const level = override?.level ?? selectedLevel
      const scenarioId = mode === 'exam' ? null : (override?.scenarioId ?? selectedScenarioId)
      const session = await api.createSession({
        language,
        level,
        scenario_id: scenarioId,
        mode,
      })
      setLevelDrawerOpen(false)
      setScreen({ name: 'call', session })
    } finally {
      setStarting(false)
    }
  }

  const handlePracticeAgain = async (prev: SessionDetail['session']) => {
    await handleStartCall({
      level: prev.level,
      mode: prev.mode,
      scenarioId: selectedScenarioId,
    })
  }

  if (!authChecked) {
    return <div className="h-full bg-[#FAFAF8]" />
  }

  if (!authenticated) {
    if (authMode === 'user') {
      return (
        <div className="mx-auto flex min-h-[100dvh] w-full max-w-sm flex-col items-center justify-center px-8">
          <h1 className="text-2xl font-extrabold text-[#1F2937]">BigFace</h1>
          <input
            value={loginUsername}
            onChange={(e) => setLoginUsername(e.target.value)}
            placeholder="用户名"
            className="mt-8 w-full rounded-2xl bg-white px-5 py-3.5 text-base outline-none shadow-[0_2px_10px_rgba(0,0,0,0.04)] focus:ring-2 focus:ring-[#58CC02]/40"
          />
          <input
            type="password"
            value={loginPassword}
            onChange={(e) => setLoginPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleUserLogin()
            }}
            placeholder="密码"
            className="mt-3 w-full rounded-2xl bg-white px-5 py-3.5 text-base outline-none shadow-[0_2px_10px_rgba(0,0,0,0.04)] focus:ring-2 focus:ring-[#58CC02]/40"
          />
          {authError && <p className="mt-3 text-xs text-red-500">{authError}</p>}
          <button
            type="button"
            onClick={handleUserLogin}
            className="mt-5 w-full rounded-2xl bg-[#58CC02] py-3.5 text-base font-bold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5"
          >
            登录
          </button>
        </div>
      )
    }

    return (
      <div className="mx-auto flex h-full w-full max-w-sm flex-col items-center justify-center px-8">
        <h1 className="text-2xl font-extrabold text-[#1F2937]">BigFace</h1>
        <input
          type="password"
          value={accessInput}
          onChange={(e) => setAccessInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleUnlock()
          }}
          placeholder="访问口令"
          className="mt-8 w-full rounded-2xl bg-white px-5 py-3.5 text-center text-base outline-none shadow-[0_2px_10px_rgba(0,0,0,0.04)] focus:ring-2 focus:ring-[#58CC02]/40"
        />
        {authError && <p className="mt-3 text-xs text-red-500">{authError}</p>}
        <button
          type="button"
          onClick={handleUnlock}
          className="mt-5 w-full rounded-2xl bg-[#58CC02] py-3.5 text-base font-bold text-white shadow-[0_4px_0_#46A302] active:translate-y-0.5"
        >
          进入
        </button>
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] w-full bg-[#FAFAF8]">
      {screen.name === 'home' && homeData && (
        <HomePage
          data={homeData}
          selectedLevel={selectedLevel}
          selectedScenarioId={selectedScenarioId}
          practiceMode={practiceMode}
          onChangePracticeMode={setPracticeMode}
          onSelectScenario={setSelectedScenarioId}
          onOpenLevelDrawer={() => setLevelDrawerOpen(true)}
          onOpenHistory={() => setScreen({ name: 'history' })}
          onOpenSettings={() => setSettingsOpen(true)}
          onAddCustomTopic={handleAddCustomTopic}
          onStartCall={() => handleStartCall()}
          starting={starting}
        />
      )}

      {screen.name === 'drill' && (
        <DrillPage
          language={language}
          level={selectedLevel}
          audioPlayer={audioPlayerRef.current}
          autoSubtitle={prefs.autoSubtitle}
          voiceOverride={prefs.voiceOverride}
          onFinish={() => {
            setScreen({ name: 'home' })
            loadHome(language).catch(() => {})
          }}
        />
      )}

      {screen.name === 'call' && (
        <CallPage
          session={screen.session}
          audioPlayer={audioPlayerRef.current}
          autoSubtitle={prefs.autoSubtitle}
          voiceOverride={prefs.voiceOverride}
          onCallEnded={(sessionId) => setScreen({ name: 'review', sessionId })}
        />
      )}

      {screen.name === 'review' && (
        <ReviewPage
          sessionId={screen.sessionId}
          onBackHome={() => {
            setScreen({ name: 'home' })
            loadHome(language).catch(() => {})
          }}
          onPracticeAgain={handlePracticeAgain}
        />
      )}

      {screen.name === 'history' && (
        <HistoryPage
          onBack={() => {
            setScreen({ name: 'home' })
            loadHome(language).catch(() => {})
          }}
          onOpenSession={(sessionId) => setScreen({ name: 'review', sessionId })}
        />
      )}

      {homeData && (
        <LevelDrawer
          open={levelDrawerOpen}
          languages={homeData.languages}
          selectedLanguage={language}
          selectedLevel={selectedLevel}
          onClose={() => setLevelDrawerOpen(false)}
          onSelectLanguage={handleSelectLanguage}
          onSelectLevel={setSelectedLevel}
          onStartExam={(lv) => handleStartCall({ level: lv, mode: 'exam' })}
        />
      )}

      <SettingsDrawer
        open={settingsOpen}
        language={language}
        username={currentUsername}
        prefs={prefs}
        onChange={setPrefs}
        onLogout={currentUsername ? handleLogout : undefined}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  )
}

export default App
