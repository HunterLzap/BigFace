const api = require('../../utils/api')

Page({
  data: {
    username: '',
    password: '',
    loading: false,
    error: '',
  },

  onUserInput(e) {
    this.setData({ username: e.detail.value })
  },

  onPwdInput(e) {
    this.setData({ password: e.detail.value })
  },

  async onLogin() {
    if (this.data.loading) return
    const { username, password } = this.data
    if (!username.trim() || !password) {
      this.setData({ error: '请输入用户名和密码' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const res = await api.login(username.trim(), password)
      api.saveAuth(res.token, res.user.username)
      wx.reLaunch({ url: '/pages/home/home' })
    } catch (err) {
      this.setData({ error: err.message || '用户名或密码错误' })
    } finally {
      this.setData({ loading: false })
    }
  },
})
