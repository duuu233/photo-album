// 微信隐私保护（2026-12-12 紧急修复「提示没有权限，授权了也还是提示」）。
//
// 位置信息（wx.getLocation / scope.userLocation）和蓝牙（wx.openBluetoothAdapter 等）都在微信的隐私接口清单里。
// 被隐私保护拦截时，接口失败的原因和「用户没授权」完全不同，去小程序设置页开权限也修不好：
//   · errno 104「privacy permission is not authorized」：用户还没同意当前版本的《用户隐私保护指引》
//     （后台更新指引后，所有用户都要重新同意一次）——拉起微信的隐私同意弹窗（wx.requirePrivacyAuthorize），同意后即可；
//   · errno 112「api scope is not declared in the privacy agreement」：公众平台的隐私保护指引里没声明这项
//     （位置信息 / 蓝牙）——是后台配置问题，用户侧无法自助修复，只能提示联系客服。
// 此前代码完全没有处理这两种情况：蓝牙那一路把 104 的原文（含 authorized）误认成「小程序蓝牙授权被拒」，
// 定位那一路说成「请先授权定位」，用户反复去设置里开权限都没用。
//
// 本模块只用微信公开接口；基础库不支持（getPrivacySetting / requirePrivacyAuthorize 需 2.32.3+）时一律放行，
// 交给后续接口的报错再判。

const rtlog = require('./realtime-log')
const toast = require('./toast')

const PRIVACY_NOT_AGREED = 'PRIVACY_NOT_AGREED'
const PRIVACY_NOT_DECLARED = 'PRIVACY_NOT_DECLARED'

const MESSAGES = {
  [PRIVACY_NOT_AGREED]: '请先同意小程序《用户隐私保护指引》后再使用蓝牙和位置',
  [PRIVACY_NOT_DECLARED]: '小程序隐私保护指引未声明蓝牙或位置信息，暂时无法使用，请联系客服'
}

// 微信报错 → 隐私类错误码；不是隐私类返回空串。认 errno，也认原文（部分机型 / 基础库不带 errno）
function privacyCodeOf(error) {
  if (!error || typeof error !== 'object') {
    return ''
  }
  const errno = Number(error.errno)
  const text = String(error.errMsg || '').toLowerCase()
  if (errno === 112 || text.indexOf('not declared in the privacy') > -1) {
    return PRIVACY_NOT_DECLARED
  }
  if (errno === 104 || text.indexOf('privacy') > -1) {
    return PRIVACY_NOT_AGREED
  }
  return ''
}

function isPrivacyCode(code) {
  return code === PRIVACY_NOT_AGREED || code === PRIVACY_NOT_DECLARED
}

function messageOf(code) {
  return MESSAGES[code] || ''
}

// 用户需要同意隐私保护指引时，拉起微信的隐私同意弹窗。始终 resolve 布尔值：
// true = 已同意 / 无需同意 / 基础库不支持（放行）；false = 用户没同意。
function ensureAgreed() {
  return new Promise(resolve => {
    if (typeof wx === 'undefined' || !wx.getPrivacySetting || !wx.requirePrivacyAuthorize) {
      resolve(true)
      return
    }
    wx.getPrivacySetting({
      success(res) {
        if (!res || !res.needAuthorization) {
          resolve(true)
          return
        }
        wx.requirePrivacyAuthorize({
          success: () => resolve(true),
          fail(error) {
            rtlog.warn('隐私', '用户未同意隐私保护指引', error)
            resolve(false)
          }
        })
      },
      fail(error) {
        // 查不到隐私状态不拦：放行，真被拦时后续接口的报错会走 privacyCodeOf
        rtlog.warn('隐私', 'getPrivacySetting 失败', error)
        resolve(true)
      }
    })
  })
}

// 隐私类失败的提示（取代原来误导性的「去设置开权限」）：
//   未同意 → 说明原因，「去同意」再次拉起微信的隐私同意弹窗，同意后让用户重新操作；
//   未声明 → 后台配置问题，只提示联系客服。
function showGuide(code) {
  if (code === PRIVACY_NOT_DECLARED) {
    wx.showModal({
      title: '暂时无法使用',
      content: '小程序的《用户隐私保护指引》未声明「蓝牙」或「位置信息」，搜索和连接电子纸设备暂时无法使用，请联系客服处理。',
      confirmText: '我知道了',
      showCancel: false
    })
    return
  }
  wx.showModal({
    title: '需要同意隐私保护指引',
    content: '搜索和连接电子纸设备需要使用蓝牙和位置信息，请先同意小程序《用户隐私保护指引》，同意后重新操作即可。',
    confirmText: '去同意',
    cancelText: '暂不',
    success(res) {
      if (!res.confirm || !wx.requirePrivacyAuthorize) {
        return
      }
      wx.requirePrivacyAuthorize({
        success: () => toast.show({ title: '已同意，请重新操作', icon: 'none' }),
        fail: error => rtlog.warn('隐私', '用户在引导后仍未同意隐私保护指引', error)
      })
    }
  })
}

module.exports = {
  PRIVACY_NOT_AGREED,
  PRIVACY_NOT_DECLARED,
  privacyCodeOf,
  isPrivacyCode,
  messageOf,
  ensureAgreed,
  showGuide
}
