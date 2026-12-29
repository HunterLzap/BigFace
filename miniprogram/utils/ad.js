const api = require('./api')

let video
let currentId

function quotaState(quota) {
  const canWatchAd = Boolean(quota && quota.ad_enabled === true && quota.can_watch_ad &&
    typeof quota.ad_unit_id === 'string' && quota.ad_unit_id.trim())
  return { quota: quota || null, canWatchAd }
}

function showVideo(adUnitId) {
  if (!video || currentId !== adUnitId) {
    if (video && video.destroy) video.destroy()
    video = wx.createRewardedVideoAd({ adUnitId })
    currentId = adUnitId
  }
  const ad = video
  return new Promise((resolve, reject) => {
    let finished = false
    function finish(callback, value) {
      if (finished) return
      finished = true
      ad.offClose(onClose)
      ad.offError(onError)
      callback(value)
    }
    const onClose = res => finish(resolve, Boolean(res && res.isEnded))
    let shown = false
    let playbackError = false
    const onError = () => {
      if (shown) finish(reject)
      else playbackError = true
    }
    ad.onClose(onClose)
    ad.onError(onError)
    async function play() {
      try {
        await ad.show()
      } catch (err) {
        if (finished) return
        await ad.load()
        if (finished) return
        playbackError = false
        await ad.show()
      }
      shown = true
      if (playbackError) finish(reject)
    }
    play().catch(err => finish(reject, err))
  })
}

async function watchRewardedAd(adUnitId) {
  if (typeof wx.createRewardedVideoAd !== 'function' || !adUnitId || !adUnitId.trim()) {
    return { rewarded: false, message: '当前微信版本暂不支持视频奖励' }
  }
  try {
    const prepared = await api.prepareAdReward()
    if (!prepared.ticket || !prepared.ad_unit_id || !prepared.ad_unit_id.trim()) {
      return { rewarded: false, message: '视频奖励暂不可用' }
    }
    let completed
    try {
      completed = await showVideo(prepared.ad_unit_id)
    } catch (err) {
      return { rewarded: false, code: 'AD_ERROR', message: '视频加载失败，请稍后重试' }
    }
    if (!completed) return { rewarded: false, message: '完整观看视频后即可领取额度' }
    const result = await api.claimAdReward(prepared.ticket)
    if (result.ok) return { rewarded: true, quota: result.quota, rewardTurns: result.reward_turns }
  } catch (err) {
    return { rewarded: false, code: err.code || '', message: err.message || '操作失败，请稍后重试' }
  }
  return { rewarded: false, message: '领取失败，请稍后重试' }
}

module.exports = { watchRewardedAd, quotaState }
