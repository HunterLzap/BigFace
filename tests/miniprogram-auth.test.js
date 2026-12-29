const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')
const api = require('../miniprogram/utils/api')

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
  connectSocket: () => ({
    onOpen() {}, onMessage() {}, onError() {},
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
