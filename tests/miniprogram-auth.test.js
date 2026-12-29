const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')
const api = require('../miniprogram/utils/api')
const { API_BASE } = require('../miniprogram/config')
const { watchRewardedAd, quotaState } = require('../miniprogram/utils/ad')

const pages = {}
const storage = new Map()
const redirects = []
const notices = []
const deny = ({ success }) => success({ statusCode: 401, data: { detail: '微信登录失败' } })
global.wx = {
  getStorageSync: key => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: key => storage.delete(key),
  request: deny,
  downloadFile: deny,
  uploadFile: deny,
  showToast: ({ title }) => notices.push(title),
  reLaunch: ({ url }) => redirects.push(url),
  navigateTo: ({ url }) => redirects.push(url),
  connectSocket: () => ({
    onOpen() {}, onMessage(callback) { this.receive = callback }, onError() {},
    onClose(callback) { this.closeWith = callback },
  }),
}

for (const name of ['home', 'call', 'history', 'review', 'drill']) {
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
  wx.request = deny
  delete wx.createRewardedVideoAd
  redirects.length = notices.length = 0
  api.saveAuth('old', 'learner')
})

test('普通请求保留后端提示，音频请求使用登录提示，均清除凭证', async () => {
  for (const [request, message] of [
    [api.authStatus, '微信登录失败'],
    [api.downloadDrillAudio, '请重新登录'],
    [api.uploadDrillAudio, '请重新登录'],
  ]) {
    api.saveAuth('old', 'learner')
    await assert.rejects(request('q', 'audio'), { code: 'UNAUTHORIZED', message })
    assert.equal(api.getToken(), '')
    assert.equal(api.getUsername(), '')
  }
})

test('设置请求失效后首页恢复游客状态', async () => {
  const home = page('home')
  home.setData({ authenticated: true, username: 'learner' })
  await home.openSettings()
  assert.equal(home.data.authenticated, false)
  assert.equal(home.data.username, '')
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

for (const [name, method] of [['history', 'loadData'], ['review', 'onLoad'], ['drill', 'onNext']]) {
  test(`${name} 登录失效后提示并返回首页`, async () => {
    await page(name)[method]({ session_id: 's' })
    assert.deepEqual(notices, ['登录已失效，请重新登录'])
    assert.deepEqual(redirects, ['/pages/home/home'])
  })
}

const quota = { ad_enabled: true, can_watch_ad: true, ad_unit_id: 'video', ad_reward_turns: 5 }
const bonus = { ...quota, remaining: 5, can_watch_ad: false }
const exhausted = { code: 'QUOTA_EXCEEDED', quota }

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
    const path = url.slice(API_BASE.length)
    requests.push([method, path, data])
    const response = path.endsWith('/prepare')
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
