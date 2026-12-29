function authorizeRecording(onReady) {
  const denied = () => wx.showToast({ title: '需要麦克风权限才能进行口语练习', icon: 'none' })
  const checkMicrophone = () => wx.getSetting({
    success({ authSetting }) {
      const permission = authSetting['scope.record']
      if (permission === true) {
        onReady()
      } else if (permission === false) {
        wx.showModal({
          title: '需要麦克风权限',
          content: '请在设置中开启麦克风权限后继续练习',
          confirmText: '去开启',
          success({ confirm }) {
            if (confirm) wx.openSetting({})
          },
        })
      } else {
        wx.authorize({ scope: 'scope.record', success: onReady, fail: denied })
      }
    },
    fail: denied,
  })

  if (typeof wx.requirePrivacyAuthorize === 'function') {
    wx.requirePrivacyAuthorize({
      success: checkMicrophone,
      fail: () => wx.showToast({ title: '同意隐私保护指引后即可练习', icon: 'none' }),
    })
  } else {
    checkMicrophone()
  }
}

module.exports = { authorizeRecording }
