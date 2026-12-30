const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test, beforeEach } = require('node:test')
const api = require('../miniprogram/utils/api')
const { API_BASE } = require('../miniprogram/config')
const { watchRewardedAd, quotaState } = require('../miniprogram/utils/ad')

const pages = {}
const storage = new Map()
const redirects = []
const switchedTabs = []
const notices = []
const deny = ({ success }) => success({ statusCode: 401, data: { detail: '微信登录失败' } })
global.wx = {
  getStorageSync: key => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request: deny,
  downloadFile: deny,
  uploadFile: deny,
  login: ({ success }) => success({ code: 'wx-code' }),
  showToast: ({ title }) => notices.push(title),
  reLaunch: ({ url }) => redirects.push(url),
  navigateTo: ({ url }) => redirects.push(url),
  redirectTo: ({ url }) => redirects.push(url),
  setNavigationBarTitle() {},
  switchTab: ({ url }) => switchedTabs.push(url),
  connectSocket: () => ({
    onOpen() {}, onMessage(callback) { this.receive = callback }, onError() {},
    onClose(callback) { this.closeWith = callback },
  }),
}

for (const name of ['home', 'call', 'history', 'review', 'drill', 'profile', 'phrases']) {
  global.Page = definition => { pages[name] = definition }
  require(`../miniprogram/pages/${name}/${name}`)
}

function page(name) {
  return {
    ...pages[name],
    data: structuredClone(pages[name].data),
    setData(update) { Object.assign(this.data, update) },
  }
}

beforeEach(() => {
  storage.clear()
  wx.request = deny
  wx.downloadFile = deny
  wx.uploadFile = deny
  wx.login = ({ success }) => success({ code: 'wx-code' })
  delete wx.createRewardedVideoAd
  redirects.length = switchedTabs.length = notices.length = 0
  api.saveAuth('old', 'learner')
})

test('普通请求保留后端提示，音频与头像上传使用登录提示，均清除凭证', async () => {
  for (const [request, message] of [
    [api.authStatus, '微信登录失败'],
    [api.downloadDrillAudio, '请重新登录'],
    [api.uploadDrillAudio, '请重新登录'],
    [api.uploadAvatar, '请重新登录'],
  ]) {
    api.saveAuth('old', 'learner')
    await assert.rejects(request('q', 'audio'), { code: 'UNAUTHORIZED', message })
    assert.equal(api.getToken(), '')
    assert.equal(api.getUsername(), '')
    assert.equal(api.getUser(), null)
  }
})

test('api 工具层保存资料、头像地址拼接、昵称兜底与选中语种同步', () => {
  api.saveAuth('tok-1', { id: 'u1', username: 'wx_12345678', nickname: '', avatar_url: '/api/avatars/a.png' })
  assert.equal(api.getToken(), 'tok-1')
  assert.equal(api.getUsername(), 'wx_12345678')
  assert.deepEqual(api.getUser(), { id: 'u1', username: 'wx_12345678', nickname: '', avatar_url: '/api/avatars/a.png' })
  assert.equal(api.getDisplayName(api.getUser()), '微信学习者')
  assert.equal(api.getDisplayName({ nickname: '  小新  ', username: 'wx_12345678' }), '小新')
  assert.equal(api.avatarFullUrl('/api/avatars/a.png'), `${API_BASE}/api/avatars/a.png`)
  assert.equal(api.avatarFullUrl('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png')
  assert.equal(api.avatarFullUrl(''), '')
  api.saveSelectedLanguage('ja')
  assert.equal(api.getSelectedLanguage(), 'ja')
  api.saveSelectedLanguage('')
  assert.equal(api.getSelectedLanguage(), '')
})

test('我的页拉取音色失效后恢复游客状态', async () => {
  const profile = page('profile')
  profile.setData({ authenticated: true, displayName: '小新', user: { id: 'u1', username: 'wx_1', nickname: '小新', avatar_url: '' } })
  await profile.loadVoices('en')
  assert.equal(profile.data.authenticated, false)
  assert.equal(profile.data.user, null)
  assert.equal(profile.data.displayName, '微信学习者')
})

for (const code of [4401, 4403, 4404]) {
  test(`通话关闭 ${code} 后停止重连，仅登录失效时清除凭证并返回首页`, () => {
    const call = page('call')
    call._connectSocket()
    call.socketTask.closeWith({ code })
    assert.equal(call.closedManually, true)
    assert.ok(!call.reconnectTimer)
    assert.equal(api.getToken(), code === 4401 ? '' : 'old')
    assert.deepEqual(redirects, code === 4401 ? ['/pages/home/home'] : [])
    if (code === 4401) assert.deepEqual(notices, ['登录状态已失效，请重新登录'])
    else assert.equal(call.data.errorMsg, '会话已失效')
  })
}

for (const method of ['onTranslate', 'toggleHints']) {
  test(`${method} 登录失效后停止重连并返回首页`, async () => {
    const call = page('call')
    call.setData({ lastTurnIndex: 0 })
    await call[method]()
    assert.equal(call.closedManually, true)
    assert.deepEqual(redirects, ['/pages/home/home'])
  })
}

for (const [name, method] of [['review', 'onLoad'], ['drill', 'onNext']]) {
  test(`${name} 登录失效后提示并返回首页`, async () => {
    await page(name)[method]({ session_id: 's' })
    assert.deepEqual(notices, ['登录已失效，请重新登录'])
    assert.deepEqual(redirects, ['/pages/home/home'])
  })
}

test('记录页一级 Tab 支持游客引导态、401 优雅降级与原地微信登录', async () => {
  // 1) 无 token 且未登录：安静停留在游客引导态，不报错也不跳转首页
  api.saveAuth('', '')
  wx.request = ({ url, success }) => {
    if (url.endsWith('/api/auth/status')) {
      return success({ statusCode: 200, data: { authenticated: false, user: null } })
    }
    assert.fail('未登录时不应拉取记录接口')
  }
  const history = page('history')
  await history.loadData()
  assert.equal(history.data.authenticated, false)
  assert.equal(history.data.loading, false)
  assert.deepEqual(notices, [])
  assert.deepEqual(redirects, [])

  // 2) 原地微信登录：登录成功后立即加载记录与表达本
  wx.request = ({ url, method, data, success }) => {
    if (url.endsWith('/api/auth/wechat')) {
      assert.equal(method, 'POST')
      assert.deepEqual(data, { code: 'wx-code' })
      return success({
        statusCode: 200,
        data: { token: 'new-tok', user: { id: 'u1', username: 'wx_001', nickname: '小宇', avatar_url: '' } },
      })
    }
    if (url.endsWith('/api/sessions')) {
      return success({
        statusCode: 200,
        data: { sessions: [{ id: 's1', level: 2, user_turns: 4, scenario_title: '咖啡点单', started_at: '2026-05-01 10:00:00' }] },
      })
    }
    if (url.endsWith('/api/expressions')) {
      return success({
        statusCode: 200,
        data: { expressions: [{ better: 'Could I grab a latte?', original: 'Give me latte', reason_zh: '更礼貌自然' }] },
      })
    }
    assert.fail(`unexpected url: ${url}`)
  }
  await history.onWechatLogin()
  assert.equal(history.data.authenticated, true)
  assert.equal(history.data.loading, false)
  assert.equal(history.data.timelineGroups.length, 1)
  assert.equal(history.data.expressions.length, 1)
  assert.equal(api.getToken(), 'new-tok')

  // 3) 已登录时 401：不强制跳首页，优雅切回未登录态并提示重新登录
  wx.request = deny
  await history.loadData()
  assert.equal(history.data.authenticated, false)
  assert.deepEqual(history.data.timelineGroups, [])
  assert.deepEqual(history.data.expressions, [])
  assert.deepEqual(redirects, [])
  assert.deepEqual(notices, ['登录已失效，请重新登录'])
})

const quota = { total_limit: 20, remaining: 12, unlimited: false, ad_enabled: true, can_watch_ad: true, ad_unit_id: 'video', ad_reward_turns: 5 }
const bonus = { ...quota, remaining: 17, total_limit: 25, can_watch_ad: false }
const exhausted = { code: 'QUOTA_EXCEEDED', quota: { ...quota, remaining: 0 } }

test('创建会话区分额度、限流和停用，仅停用清除登录凭证', async () => {
  for (const [statusCode, detail, expected] of [
    [429, exhausted, { ...exhausted, message: '今日对话额度已用完' }],
    [429, '今日对话额度已用完', { code: 'QUOTA_EXCEEDED', quota: null }],
    [429, { message: '请求过于频繁' }, { message: '请求过于频繁' }],
    [403, '该账号已被停用', { code: 'FORBIDDEN', message: '该账号已被停用' }],
  ]) {
    wx.request = ({ success }) => success({ statusCode, data: { detail } })
    await assert.rejects(api.createSession({}), expected)
    assert.equal(api.getToken(), statusCode === 403 ? '' : 'old')
  }
  const home = page('home')
  home.setData({ authenticated: true })
  await home.onStart()
  assert.deepEqual(notices, ['该账号已被停用'])
  assert.equal(api.getToken(), '')
  assert.equal(home.data.authenticated, false)
})

test('广告关闭、未配置、达到上限或版本不支持时不展示视频', async () => {
  for (const patch of [{ ad_enabled: false }, { ad_enabled: 'true' }, { ad_unit_id: '' },
    { ad_unit_id: '  ' }, { can_watch_ad: false }]) {
    assert.equal(quotaState({ ...quota, ...patch }).canWatchAd, false)
  }
  assert.equal((await watchRewardedAd('video')).message, '当前微信版本暂不支持视频奖励')
})

function mockVideo(id, outcome) {
  const requests = []
  const ad = {
    onClose(fn) { this.close = fn },
    onError(fn) { this.error = fn },
    offClose(fn) { assert.equal(this.close, fn); this.close = null },
    offError(fn) { assert.equal(this.error, fn); this.error = null },
    async show() {
      if (outcome === 'error') return this.error({ errMsg: 'internal' })
      const close = this.close
      close({ isEnded: outcome === 'complete' })
      close({ isEnded: true })
    },
  }
  wx.createRewardedVideoAd = ({ adUnitId }) => {
    assert.equal(adUnitId, id)
    return ad
  }
  wx.request = ({ url, method, data, success }) => {
    const pathPart = url.slice(API_BASE.length)
    requests.push([method, pathPart, data])
    const response = pathPart.endsWith('/prepare')
      ? { ticket: 'once', ad_unit_id: id, reward_turns: 5 }
      : { ok: true, quota: bonus, reward_turns: 5 }
    success({ statusCode: 200, data: response })
  }
  return { ad, requests }
}

for (const [outcome, message] of [
  ['complete', ''], ['early', '完整观看视频后即可领取额度'], ['error', '视频加载失败，请稍后重试'],
]) {
  test('视频回调清理与领奖次数 ' + outcome, async () => {
    const { ad, requests } = mockVideo(outcome, outcome)
    const result = await watchRewardedAd(outcome)
    const expected = [['POST', '/api/quota/ad/prepare', undefined]]
    if (outcome === 'error') assert.deepEqual(result, { rewarded: false, code: 'AD_ERROR', message })
    else if (message) assert.deepEqual(result, { rewarded: false, message })
    else {
      expected.push(['POST', '/api/quota/ad/claim', { ticket: 'once' }])
      assert.deepEqual(result, { rewarded: true, quota: bonus, rewardTurns: 5 })
    }
    assert.deepEqual(requests, expected)
    assert.equal(ad.close, null)
    assert.equal(ad.error, null)
  })
}

test('首次展示失败后重新加载，同一广告位复用实例，换广告位销毁旧实例', async () => {
  const { ad } = mockVideo('retry', 'complete')
  const show = ad.show.bind(ad)
  let loaded = 0
  ad.show = async () => {
    if (!loaded) {
      ad.error({ errMsg: 'not ready' })
      throw new Error()
    }
    return show()
  }
  ad.load = async () => { loaded++ }
  assert.equal((await watchRewardedAd('retry')).rewarded, true)
  wx.createRewardedVideoAd = () => assert.fail('重复创建')
  assert.equal((await watchRewardedAd('retry')).rewarded, true)
  assert.equal(loaded, 1)
  let destroyed = false
  ad.destroy = () => { destroyed = true }
  mockVideo('next', 'early')
  await watchRewardedAd('retry')
  assert.equal(destroyed, true)
})

test('视频重载失败或播放中报错均清理监听器且不领奖', async () => {
  for (const id of ['load-failed', 'playback-failed']) {
    const { ad, requests } = mockVideo(id, 'complete')
    ad.show = async () => {
      if (id === 'load-failed') throw new Error()
      setImmediate(() => ad.error())
    }
    ad.load = async () => { throw new Error() }
    assert.equal((await watchRewardedAd(id)).code, 'AD_ERROR')
    assert.equal(requests.length, 1)
    assert.equal(ad.close, null)
    assert.equal(ad.error, null)
  }
})

test('广告预备和领奖保留接口错误码及中文提示', async () => {
  for (const stage of ['prepare', 'claim']) {
    for (const [statusCode, detail, code] of [
      [401, '登录已失效', 'UNAUTHORIZED'], [403, '该账号已被停用', 'FORBIDDEN'],
      [429, '今日广告次数已用完', ''],
    ]) {
      const id = stage + statusCode
      mockVideo(id, 'complete')
      const request = wx.request
      wx.request = options => options.url.endsWith('/' + stage)
        ? options.success({ statusCode, data: { detail } }) : request(options)
      assert.deepEqual(await watchRewardedAd(id), { rewarded: false, code, message: detail })
    }
  }
})

test('广告预备登录失效时首页打开登录抽屉，通话页停止重连并返回首页', async () => {
  wx.createRewardedVideoAd = () => assert.fail('不应播放')
  const home = page('home')
  const call = page('call')
  for (const current of [home, call]) {
    api.saveAuth('old', 'learner')
    current.setData({ authenticated: true, quotaOpen: true, ...quotaState(quota) })
    await current.onWatchAd()
    assert.equal(api.getToken(), '')
    assert.equal(current.data.watchingAd, false)
  }
  assert.equal(home.data.authenticated, false)
  assert.equal(home.data.loginOpen, true)
  assert.equal(home.data.quotaOpen, false)
  assert.equal(call.closedManually, true)
  assert.deepEqual(redirects, ['/pages/home/home'])
})

test('首页广告接口停用时清态并展示后端提示', async () => {
  wx.createRewardedVideoAd = () => assert.fail('不应播放')
  wx.request = ({ success }) => success({ statusCode: 403, data: { detail: '该账号已被停用' } })
  const home = page('home')
  home.setData({ authenticated: true, quotaOpen: true, ...quotaState(quota) })
  await home.onWatchAd()
  assert.equal(home.data.authenticated, false)
  assert.equal(home.data.quotaOpen, false)
  assert.equal(api.getToken(), '')
  assert.deepEqual(notices, ['该账号已被停用'])
})

test('首页耗尽后领奖，重复点击只续接一次原等级考试', async t => {
  const home = page('home')
  home.setData({ authenticated: true })
  const create = t.mock.method(api, 'createSession', async payload => {
    if (!home.data.quota) throw exhausted
    return { ...payload, session_id: 'resumed', scenario_title: '口语' }
  })
  mockVideo('video', 'complete')
  await home._launchSession(3, 'exam')
  assert.equal(home.data.quotaOpen, true)
  assert.equal(home.data.canWatchAd, true)
  await Promise.all([home.onWatchAd(), home.onWatchAd()])
  assert.equal(create.mock.callCount(), 2)
  assert.deepEqual(create.mock.calls[1].arguments, create.mock.calls[0].arguments)
  assert.equal(home.data.quotaOpen, false)
  assert.deepEqual(home.data.quota, bonus)
  assert.match(redirects[0], /level=3&mode=exam/)
})

test('首页未开通广告时可直接快练，退出后清空额度和续接动作', async () => {
  const home = page('home')
  home.setData({ authenticated: true })
  wx.request = ({ success }) => success({ statusCode: 429, data: { detail: {
    ...exhausted, quota: { ...quota, ad_unit_id: '' },
  } } })
  await home.onStart()
  assert.equal(home.data.quotaOpen, true)
  assert.equal(home.data.canWatchAd, false)
  await home.goDrill()
  assert.equal(home.pendingQuotaAction, null)
  assert.match(redirects[0], /^\/pages\/drill\/drill\?language=en&level=1$/)
  home.resetGuest()
  assert.equal(home.data.quota, null)
  assert.equal(home.data.quotaOpen, false)
})

test('首页跳记录和我的页使用 switchTab，并同步我的页选中的语种与等级', async () => {
  const home = page('home')
  home.goHistory()
  home.goProfile()
  assert.deepEqual(switchedTabs, ['/pages/history/history', '/pages/profile/profile'])
  assert.deepEqual(redirects, [])

  api.saveSelectedLanguage('ja')
  wx.request = ({ url, success }) => {
    if (url.endsWith('/api/topics/featured?language=ja&level=3&limit=6')) {
      return success({ statusCode: 200, data: { topics: [] } })
    }
    if (url.endsWith('/api/auth/status')) {
      return success({ statusCode: 200, data: { authenticated: true, user: { id: 'u1', username: 'wx_1', nickname: '', avatar_url: '/api/avatars/u1.png' } } })
    }
    if (url.includes('/api/home?language=ja')) {
      return success({
        statusCode: 200,
        data: {
          guest: false,
          language: 'ja',
          user: { id: 'u1', username: 'wx_1', nickname: '', avatar_url: '/api/avatars/u1.png' },
          quota,
          stats: { streak_days: 2, today_sentences: 3, learned_sentences: 4 },
          languages: [
            { code: 'en', name: '英语', native_name: 'English', progress: { current_level: 1, completed_slots: 0, slots_per_level: 3, exam_ready: false }, levels: [] },
            { code: 'ja', name: '日语', native_name: '日本語', progress: { current_level: 3, completed_slots: 1, slots_per_level: 3, exam_ready: false }, levels: [] },
          ],
        },
      })
    }
    assert.fail(`unexpected url: ${url}`)
  }
  await home.checkAuthAndLoad(api.getSelectedLanguage())
  assert.equal(home.data.language, 'ja')
  assert.equal(home.data.selectedLevel, 3)
  assert.equal(home.data.displayName, '微信学习者')
  assert.equal(home.data.avatarSrc, `${API_BASE}/api/avatars/u1.png`)
})

test('通话额度耗尽取消录音，领奖后留在通话页等待用户开麦', async () => {
  const call = page('call')
  let stops = 0
  call.recorder = { stop() { stops++ } }
  call.setData({ phase: 'recording' })
  call._connectSocket()
  call.socketTask.receive({ data: JSON.stringify({ type: 'quota_exceeded', quota }) })
  assert.equal(stops, 1)
  assert.equal(call.recordCancelled, true)
  assert.equal(call.data.phase, 'idle')
  assert.equal(call.data.quotaOpen, true)
  assert.deepEqual(call.data.quota, quota)
  mockVideo('updated', 'complete')
  await call.onWatchAd()
  assert.deepEqual(call.data.quota, bonus)
  assert.equal(call.data.quotaOpen, false)
  assert.equal(call.data.phase, 'idle')
  assert.deepEqual(redirects, [])
})

test('我的页完整流程：微信一键登录、选头像上传、改昵称、主动看广告、切语种与退出登录', async () => {
  api.saveAuth('', '')
  const homePayload = {
    guest: false,
    language: 'en',
    user: { id: 'u1', username: 'wx_deadbeef', nickname: '', avatar_url: '' },
    quota,
    stats: { streak_days: 5, today_sentences: 12, learned_sentences: 34 },
    languages: [
      { code: 'en', name: '英语', native_name: 'English', progress: { current_level: 1, completed_slots: 0 } },
      { code: 'ja', name: '日语', native_name: '日本語', progress: { current_level: 2, completed_slots: 1 } },
      { code: 'fr', name: '法语', native_name: 'Français', progress: { current_level: 1, completed_slots: 0 } },
    ],
  }

  wx.request = ({ url, method, data, success }) => {
    if (url.endsWith('/api/auth/wechat')) {
      assert.equal(method, 'POST')
      return success({ statusCode: 200, data: { token: 'profile-tok', user: homePayload.user } })
    }
    if (url.includes('/api/home')) {
      return success({ statusCode: 200, data: homePayload })
    }
    if (url.includes('/api/voices')) {
      return success({ statusCode: 200, data: { voices: [{ id: '', label: '默认自动' }, { id: 'en-US-AvaNeural', label: 'Ava (US · 女)' }] } })
    }
    if (url.endsWith('/api/user/profile')) {
      assert.equal(method, 'PATCH')
      assert.deepEqual(data, { nickname: '大白' })
      return success({ statusCode: 200, data: { ok: true, user: { ...homePayload.user, nickname: '大白', avatar_url: '/api/avatars/u1.png' } } })
    }
    if (url.endsWith('/api/auth/logout')) {
      assert.equal(method, 'POST')
      return success({ statusCode: 200, data: { ok: true } })
    }
    assert.fail(`unexpected request: ${method} ${url}`)
  }

  wx.uploadFile = ({ url, filePath, name, header, success }) => {
    assert.equal(url, `${API_BASE}/api/user/avatar`)
    assert.equal(filePath, 'wxfile://tmp_avatar.png')
    assert.equal(name, 'file')
    assert.equal(header['X-User-Token'], 'profile-tok')
    success({
      statusCode: 200,
      data: JSON.stringify({
        ok: true,
        avatar_url: '/api/avatars/u1.png',
        user: { ...homePayload.user, avatar_url: '/api/avatars/u1.png' },
      }),
    })
  }

  const profile = page('profile')
  // 1) 未登录微信一键登录
  await profile.onWechatLogin()
  assert.equal(profile.data.authenticated, true)
  assert.equal(profile.data.displayName, '微信学习者')
  assert.equal(profile.data.canWatchAd, true)
  assert.deepEqual(profile.data.learningLanguages.map(l => l.code), ['en', 'ja'])
  assert.deepEqual(profile.data.voiceLabels, ['默认自动', 'Ava (US · 女)'])

  // 2) 选头像上传
  await profile.onChooseAvatar({ detail: { avatarUrl: 'wxfile://tmp_avatar.png' } })
  assert.equal(profile.data.avatarSrc, `${API_BASE}/api/avatars/u1.png`)
  assert.equal(notices.at(-1), '头像已更新')

  // 3) 改昵称保存
  profile.openNicknameDrawer()
  assert.equal(profile.data.nicknameDrawerOpen, true)
  profile.onNicknameInput({ detail: { value: '  大白  ' } })
  await profile.onSaveNickname()
  assert.equal(profile.data.nicknameDrawerOpen, false)
  assert.equal(profile.data.displayName, '大白')
  assert.equal(profile.data.avatarInitial, '大')
  assert.equal(notices.at(-1), '昵称已更新')

  // 4) 主动看视频领额度
  const origReq = wx.request
  mockVideo('video', 'complete')
  await profile.onWatchAd()
  assert.deepEqual(profile.data.quota, bonus)
  assert.equal(profile.data.canWatchAd, false)
  assert.equal(notices.at(-1), '已领取 +5 句')
  wx.request = origReq

  // 5) 点击语种胶囊保存并 switchTab 回首页
  profile.onSelectLanguage({ currentTarget: { dataset: { code: 'ja' } } })
  assert.equal(api.getSelectedLanguage(), 'ja')
  assert.deepEqual(switchedTabs, ['/pages/home/home'])

  // 6) 退出登录
  await profile.onLogout()
  assert.equal(profile.data.authenticated, false)
  assert.equal(profile.data.user, null)
  assert.equal(profile.data.quota, null)
  assert.equal(api.getToken(), '')
  assert.equal(api.getUser(), null)
  assert.equal(notices.at(-1), '已退出登录')
})

test('静态检查：tabBar 配置、6 张 81x81 PNG 图标、禁止对 tab 页误用 navigateTo 与零技术黑话', () => {
  const miniRoot = path.join(__dirname, '..', 'miniprogram')
  const appJson = JSON.parse(fs.readFileSync(path.join(miniRoot, 'app.json'), 'utf8'))
  assert.deepEqual([...appJson.pages].sort(), Object.keys(pages).map(name => `pages/${name}/${name}`).sort())
  for (const route of appJson.pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      assert.ok(fs.existsSync(path.join(miniRoot, route + '.' + ext)), route + '.' + ext)
    }
  }

  // 1) tabBar 3 个页面完整且都在 pages 列表内
  assert.ok(appJson.tabBar && Array.isArray(appJson.tabBar.list))
  assert.equal(appJson.tabBar.list.length, 3)
  assert.deepEqual(
    appJson.tabBar.list.map(item => [item.pagePath, item.text]),
    [
      ['pages/home/home', '练习'],
      ['pages/history/history', '记录'],
      ['pages/profile/profile', '我的'],
    ]
  )

  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const tabPages = new Set()
  for (const item of appJson.tabBar.list) {
    tabPages.add(item.pagePath)
    assert.ok(appJson.pages.includes(item.pagePath), `pages 缺少 ${item.pagePath}`)
    for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
      assert.ok(fs.existsSync(path.join(miniRoot, `${item.pagePath}${ext}`)), `缺少页面文件 ${item.pagePath}${ext}`)
    }
    for (const iconRel of [item.iconPath, item.selectedIconPath]) {
      const iconPath = path.join(miniRoot, iconRel)
      assert.ok(fs.existsSync(iconPath), `缺少图标 ${iconRel}`)
      const buf = fs.readFileSync(iconPath)
      assert.ok(buf.length >= 24, `图标文件过小 ${iconRel}`)
      assert.ok(buf.subarray(0, 8).equals(pngSig), `不是合法 PNG: ${iconRel}`)
      assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `缺少 IHDR: ${iconRel}`)
      assert.equal(buf.readUInt32BE(16), 81, `图标宽度非 81: ${iconRel}`)
      assert.equal(buf.readUInt32BE(20), 81, `图标高度非 81: ${iconRel}`)
    }
  }

  // 2) 遍历全部 miniprogram/**/*.js 确认无对 tabBar 页误用 wx.navigateTo
  function walk(dir, ext) {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) out.push(...walk(full, ext))
      else if (entry.name.endsWith(ext)) out.push(full)
    }
    return out
  }

  for (const jsFile of walk(miniRoot, '.js')) {
    const src = fs.readFileSync(jsFile, 'utf8')
    for (const tabPath of tabPages) {
      const badRe = new RegExp(`navigateTo\\s*\\(\\s*\\{[\\s\\S]{0,120}${tabPath.replace(/\//g, '\\/')}`)
      assert.ok(!badRe.test(src), `${path.relative(miniRoot, jsFile)} 误用 navigateTo 跳转到 tabBar 页 ${tabPath}`)
    }
  }

  // 3) 遍历全部 WXML 确认不暴露底层技术术语
  const forbiddenTerms = /\b(openid|adUnitId|errMsg|token|ticket|llm|asr|tts|ws|401|403|503|topic_id|stuck_lines)\b/i
  for (const wxmlFile of walk(miniRoot, '.wxml')) {
    const content = fs.readFileSync(wxmlFile, 'utf8')
    assert.ok(!forbiddenTerms.test(content), `${path.relative(miniRoot, wxmlFile)} 包含禁止暴露的技术术语`)
  }
})

const tap = dataset => ({ currentTarget: { dataset } })

test('我的表达本入口先登录再跳转，同步连续练习天数和收藏数', async t => {
  api.saveAuth('', '')
  const profile = page('profile')
  t.mock.method(api, 'wechatLogin', async () => ({ token: 'new', user: { id: 'u' } }))
  t.mock.method(api, 'getHome', async () => ({
    streak_days: 4, saved_phrases_count: 12, stats: { streak_days: 0 },
  }))
  t.mock.method(api, 'listVoices', async () => ({ voices: [] }))
  await profile.openPhrases()
  assert.equal(profile.data.stats.streak_days, 4)
  assert.equal(profile.data.savedCount, 12)
  assert.deepEqual(redirects, ['/pages/phrases/phrases'])
})

test('250 条表达按 offset 分页，筛选包含第二页语种', async () => {
  const items = Array.from({ length: 250 }, (_, id) => ({ id, language: id === 249 ? 'ja' : 'en' }))
  const calls = []
  wx.request = ({ url, success }) => {
    const query = new URL(url).searchParams
    const limit = Number(query.get('limit'))
    const offset = Number(query.get('offset'))
    calls.push([limit, offset])
    if (limit > 200) return success({ statusCode: 422 })
    success({ statusCode: 200, data: { items: items.slice(offset, offset + limit), total: items.length } })
  }
  const book = page('phrases')
  await book.onLoad()
  assert.deepEqual(calls, [[200, 0], [200, 200]])
  assert.deepEqual(book.data.items, items)
  book.filterLanguage(tap({ code: 'ja' }))
  assert.deepEqual(book.data.items, [items[249]])
})

test('复盘收藏被拒绝时提示后端文案并返回首页', async () => {
  const review = page('review')
  review.setData({ turns: [{ correction: { better: 'Which way?' } }] })
  wx.request = ({ success }) => success({ statusCode: 403, data: { detail: '当前账号无法收藏' } })
  await review.savePhrase(tap({ index: 0 }))
  assert.deepEqual(notices, ['当前账号无法收藏'])
  assert.deepEqual(redirects, ['/pages/home/home'])
  assert.equal(review.data.turns[0].saving, false)
})

test('精选场景按语种等级刷新，游客登录续接和登录直达均指定原场景', async () => {
  api.saveAuth('', '')
  const home = page('home')
  const requests = []
  const sessions = []
  wx.request = ({ url, data, success }) => {
    const ok = data => success({ statusCode: 200, data })
    if (url.includes('/topics/featured')) {
      requests.push(url.split('?')[1])
      return ok({ topics: [{ id: 'coffee', title: '点咖啡', who: '店员' }] })
    }
    if (url.endsWith('/auth/wechat')) return ok({ token: 'new', user: { id: 'u' } })
    if (url.includes('/home?')) return ok({
      language: url.split('=')[1], guest: !api.getToken(), streak_days: 2, today_turns: 3, daily_goal_turns: 5,
      languages: ['en', 'ja'].map(code => ({ code, progress: { current_level: 2 } })),
    })
    sessions.push(data)
    return ok({ ...data, session_id: 's', scenario_title: '点咖啡' })
  }
  await home.loadHome('en')
  await home.startTopic(tap({ id: 'coffee' }))
  assert.equal(home.data.loginOpen, true)
  assert.equal(sessions.length, 0)
  await home.onWechatLogin()
  assert.equal(home.data.featuredTopics[0].id, 'coffee')
  assert.deepEqual([home.data.todayTurns, home.data.dailyGoal, home.data.streakDays], [3, 5, 2])
  await home.onLangPickerChange({ detail: { value: 1 } })
  await home.selectLevel(tap({ level: 1 }))
  await home.startTopic(tap({ id: 'tea' }))
  assert.deepEqual(requests.slice(-2), ['language=ja&level=2&limit=6', 'language=ja&level=1&limit=6'])
  assert.deepEqual(sessions.map(s => [s.language, s.level, s.topic_id]), [['en', 1, 'coffee'], ['ja', 1, 'tea']])
  assert.equal(redirects.filter(url => url.startsWith('/pages/call/call?')).length, 2)
})

function connectedCall() {
  const call = page('call')
  call.setData({ sessionId: 's', lastTurnIndex: 0 })
  call.player = { beginNewReply() {}, stop() {} }
  call._connectSocket()
  call.receive = event => call.socketTask.receive({ data: JSON.stringify(event) })
  return call
}

test('原文即时回显，回复及新录音清空原文，慢放只在可重听时触发', () => {
  const call = connectedCall()
  const rates = []
  call.player.replayLast = rate => { rates.push(rate); return true }
  call.receive({ type: 'user_transcript', text: 'Hi' })
  assert.equal(call.data.userTranscript, 'Hi')
  call.receive({ type: 'assistant_turn_start', text: 'Hello', turn_index: 1 })
  assert.equal(call.data.userTranscript, '')
  call.onSlowReplay()
  call.setData({ phase: 'idle' })
  call.onSlowReplay()
  assert.equal(call.data.replayHint, '0.8x')
  call.receive({ type: 'user_transcript', text: 'Again' })
  call.recorder = { start() {}, stop() {} }
  call._startActualRecord()
  assert.equal(call.data.userTranscript, '')
  call.onSlowReplay()
  assert.deepEqual(rates, [0.8])
  call.player.dispose = () => {}
  call.onUnload()
})

test('救场句跨轮缓存，主动换建议和空题库才请求智能提示', async t => {
  const call = connectedCall()
  const lines = [{ text: 'Hi', zh: '你好' }, { text: 'Bye', zh: '再见' }]
  const lookup = t.mock.method(api, 'getStuckLines', async () => ({ stuck_lines: lines }))
  const hints = t.mock.method(api, 'getTurnHints', async () => ({ hints: [{ text: 'Hello' }] }))
  await call.toggleHints()
  assert.deepEqual(call.data.hints, lines)
  assert.equal(hints.mock.callCount(), 0)
  await call.changeHints()
  assert.equal(call.data.hints[0].text, 'Hello')
  call.receive({ type: 'assistant_turn_start', turn_index: 2 })
  await call.toggleHints()
  assert.equal(lookup.mock.callCount(), 1)
  assert.equal(hints.mock.callCount(), 1)
  call.receive({ type: 'session_meta', topic_id: 'other' })
  lookup.mock.mockImplementation(async () => ({ stuck_lines: [] }))
  await call.toggleHints()
  assert.equal(lookup.mock.callCount(), 2)
  assert.deepEqual(hints.mock.calls[1].arguments, ['s', 2])
  assert.equal(call.data.showingLines, false)
})

test('换话题后丢弃上一话题迟到的救场句', async t => {
  const call = connectedCall()
  let resolve
  t.mock.method(api, 'getStuckLines', () => new Promise(done => { resolve = done }))
  const pending = call.toggleHints()
  call.receive({ type: 'session_meta', topic_id: 'next' })
  resolve({ stuck_lines: [{ text: 'old' }] })
  await pending
  assert.deepEqual(call.data.hints, [])
  assert.equal(call.data.loadingHints, false)
})

test('全站上限保留中文提示与登录状态，仍可挂断看复盘', async () => {
  const detail = { code: 'GLOBAL_BUDGET_EXCEEDED', message: '今日服务已达上限' }
  wx.request = ({ success }) => success({ statusCode: 503, data: { detail } })
  await assert.rejects(api.createSession({}), detail)
  const call = connectedCall()
  call.receive({ type: 'error', ...detail })
  assert.equal(call.data.errorMsg, detail.message)
  assert.equal(call.data.budgetBlocked, true)
  assert.equal(api.getToken(), 'old')
  call.onHangUp()
  assert.deepEqual(redirects, ['/pages/review/review?session_id=s'])
})

test('复盘收藏防连点与重复提交，练习及考核分享都回首页', async t => {
  const review = page('review')
  t.mock.method(api, 'getSession', async () => ({
    session: { language: 'en', scenario_title: '问路', review: {} },
    turns: [{ role: 'user', transcript: 'Where?', correction: { better: 'Which way?', reason_zh: '问方向' } }],
  }))
  await review.onLoad({ session_id: 's' })
  const save = t.mock.method(api, 'savePhrase', async () => ({ already_saved: true }))
  const click = () => review.savePhrase(tap({ index: 0 }))
  await Promise.all([click(), click()])
  await click()
  assert.equal(save.mock.callCount(), 1)
  assert.deepEqual(save.mock.calls[0].arguments[0], {
    language: 'en', original: 'Where?', better_expression: 'Which way?', note: '问方向', source_session_id: 's',
  })
  assert.equal(review.data.turns[0].saved, true)
  assert.match(review.onShareAppMessage().title, /问路/)
  review.setData({ review: { exam: { passed: true, overall_score: 92 } } })
  assert.match(review.onShareAppMessage().title, /通过.*92/)
  assert.equal(review.onShareAppMessage().path, '/pages/home/home')
})

test('表达本筛选、鉴权播放、确认删除及卸载销毁', async () => {
  const book = page('phrases')
  const calls = []
  wx.request = ({ url, method, success }) => {
    calls.push([method, url.slice(API_BASE.length)])
    success({ statusCode: 200, data: { items: [{ id: 'a', language: 'ja' }, { id: 'b', language: 'en' }] } })
  }
  await book.onLoad()
  assert.equal(book.data.languages.length, 2)
  book.filterLanguage(tap({ code: 'ja' }))
  assert.deepEqual(book.data.items.map(item => item.id), ['a'])
  let destroyed = 0
  let played
  let auth
  wx.downloadFile = ({ header, success }) => {
    auth = header
    success({ statusCode: 200, tempFilePath: 'wxfile://audio' })
  }
  wx.createInnerAudioContext = () => ({
    onError() {}, onEnded() {}, play() { played = this.src }, destroy() { destroyed++ },
  })
  await book.playPhrase(tap({ id: 'a' }))
  assert.deepEqual(auth, { 'X-User-Token': 'old' })
  assert.equal(played, 'wxfile://audio')
  wx.showModal = ({ success }) => success({ confirm: false })
  await book.deletePhrase(tap({ id: 'a' }))
  assert.equal(calls.length, 1)
  wx.showModal = ({ success }) => success({ confirm: true })
  await book.deletePhrase(tap({ id: 'a' }))
  assert.deepEqual(calls, [['GET', '/api/phrases?language=&limit=200&offset=0'], ['DELETE', '/api/phrases/a']])
  assert.equal(book.data.language, '')
  assert.equal(book.data.items[0].id, 'b')
  await book.playPhrase(tap({ id: 'b' }))
  book.onUnload()
  assert.equal(destroyed, 2)
})

for (const statusCode of [401, 403]) {
  test(`表达本列表、下载及删除遇到 ${statusCode} 清理登录态并回首页`, async () => {
    wx.request = wx.downloadFile = ({ success }) => success({ statusCode })
    wx.showModal = ({ success }) => success({ confirm: true })
    for (const method of ['onLoad', 'playPhrase', 'deletePhrase']) {
      api.saveAuth('old', 'learner')
      await page('phrases')[method](tap({ id: 'a' }))
      assert.equal(api.getToken(), '')
      assert.equal(redirects.pop(), '/pages/home/home')
    }
  })
}
