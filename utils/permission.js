const toast = require('./toast')
const privacy = require('./privacy')
const rtlog = require('./realtime-log')

const LOCATION_DENIED_TEXT = '搜索附近蓝牙相框需要位置权限。'

// 用户曾拒绝授权后，引导其跳转到小程序设置页手动开启；返回最新的授权结果
function showOpenSettingModal(content) {
  return new Promise(resolve => {
    wx.showModal({
      title: '需要授权',
      content,
      confirmText: '去设置',
      success(res) {
        if (!res.confirm) {
          resolve(false)
          return
        }

        wx.openSetting({
          success(settingRes) {
            resolve(settingRes.authSetting)
          },
          fail() {
            resolve(false)
          }
        })
      },
      fail() {
        resolve(false)
      }
    })
  })
}

// 确保某项权限已授权：已授权直接通过；未授权先弹系统授权；曾被拒则引导去设置页。
// 始终 resolve { ok, code, error }（不会 reject）：
//   code = PRIVACY_NOT_AGREED / PRIVACY_NOT_DECLARED：被微信隐私保护拦截（2026-12-12）——这类去设置页开权限也没用，
//          不再弹「需要授权 / 去设置」，由调用方弹隐私引导（见 utils/privacy.js）；
//   code = DENIED：用户拒绝且没在设置页打开；SETTING_FAIL：读不到授权状态。
function authorizeScope(scope, deniedText) {
  return new Promise(resolve => {
    wx.getSetting({
      success(settingRes) {
        if (settingRes.authSetting[scope]) {
          resolve({ ok: true })
          return
        }

        wx.authorize({
          scope,
          success() {
            resolve({ ok: true })
          },
          // 拒绝后 wx.authorize 不会再次弹窗，只能走 openSetting 让用户手动开启
          async fail(error) {
            const privacyCode = privacy.privacyCodeOf(error)
            if (privacyCode) {
              rtlog.warn('权限', `${scope} 被隐私保护拦截`, error)
              resolve({ ok: false, code: privacyCode, error })
              return
            }
            rtlog.warn('权限', `${scope} 未授权`, error)
            const authSetting = await showOpenSettingModal(deniedText)
            resolve(authSetting && authSetting[scope] ? { ok: true } : { ok: false, code: 'DENIED', error })
          }
        })
      },
      fail(error) {
        rtlog.warn('权限', 'getSetting 失败', error)
        resolve({ ok: false, code: 'SETTING_FAIL', error })
      }
    })
  })
}

// 只要布尔值的旧口径（相册）；隐私类拦截在这里就弹引导
async function authorize(scope, deniedText) {
  const result = await authorizeScope(scope, deniedText)
  if (!result.ok && privacy.isPrivacyCode(result.code)) {
    privacy.showGuide(result.code)
  }
  return result.ok
}

function getLocation() {
  return new Promise((resolve, reject) => {
    wx.getLocation({
      type: 'gcj02',
      success: resolve,
      fail: reject
    })
  })
}

// 已授权位置、wx.getLocation 却失败时的原因（2026-12-12）：此前一律提示「请先授权定位」，
// 用户明明授权过还被这么说，只会反复去设置页开权限。按微信原文分开说：
//   隐私保护拦截 / 小程序位置授权被撤 / 手机系统定位没开或没给微信 / 定位超时 / 其它。
function locationFailureOf(error) {
  const privacyCode = privacy.privacyCodeOf(error)
  if (privacyCode) {
    return { code: privacyCode }
  }
  const text = String((error && error.errMsg) || '').toLowerCase()
  if (text.indexOf('auth deny') > -1 || text.indexOf('auth denied') > -1) {
    return { code: 'DENIED' }
  }
  if (
    text.indexOf('system permission') > -1 ||
    text.indexOf('switchoff') > -1 ||
    text.indexOf('switch off') > -1 ||
    text.indexOf('location service') > -1
  ) {
    return { code: 'SYSTEM_LOCATION_OFF' }
  }
  if (text.indexOf('timeout') > -1 || text.indexOf('time out') > -1) {
    return { code: 'TIMEOUT' }
  }
  return { code: 'FAILED' }
}

function showLocationFailure(code) {
  if (privacy.isPrivacyCode(code)) {
    privacy.showGuide(code)
    return
  }
  if (code === 'SYSTEM_LOCATION_OFF') {
    wx.showModal({
      title: '请开启手机定位',
      content: '无法获取位置：请在手机系统设置里打开「定位服务」，并允许微信使用位置信息，然后重试。',
      confirmText: '我知道了',
      showCancel: false
    })
    return
  }
  if (code === 'TIMEOUT') {
    toast.warn({ title: '定位超时，请稍后重试', icon: 'none' })
    return
  }
  toast.warn({ title: '获取位置失败，请确认手机定位服务已开启后重试', icon: 'none' })
}

module.exports = {
  ensureAlbumPermission() {
    return authorize('scope.writePhotosAlbum', '保存处理后的照片需要相册权限。')
  },

  ensureLocationPermission() {
    return authorize('scope.userLocation', LOCATION_DENIED_TEXT)
  },

  // 搜索 / 连接设备前取一次位置（微信要求搜索蓝牙前有定位权限）。拿到返回位置；拿不到返回 null，
  // **原因已在这里如实提示过**（2026-12-12 起），调用方只需中止，不要再叠一条「请先授权定位」。
  async getCurrentLocation() {
    // ① 位置信息、蓝牙都是微信隐私接口：用户还没同意当前版本的隐私保护指引时，先拉起微信的同意弹窗
    if (!(await privacy.ensureAgreed())) {
      privacy.showGuide(privacy.PRIVACY_NOT_AGREED)
      return null
    }

    // ② 位置授权
    const auth = await authorizeScope('scope.userLocation', LOCATION_DENIED_TEXT)
    if (!auth.ok) {
      if (privacy.isPrivacyCode(auth.code)) {
        privacy.showGuide(auth.code)
      } else if (auth.code === 'SETTING_FAIL') {
        toast.warn({ title: '读取授权状态失败，请稍后重试', icon: 'none' })
      } else {
        toast.warn({ title: '未授权位置信息，无法搜索附近设备', icon: 'none' })
      }
      return null
    }

    // ③ 取位置：已授权仍失败的，按真实原因提示
    try {
      return await getLocation()
    } catch (error) {
      rtlog.warn('权限', '已授权位置，取位置失败', error)
      const failure = locationFailureOf(error)
      if (failure.code === 'DENIED') {
        // 授权在这期间被撤（如别处关掉了）：给一次去设置页的机会，用户重新操作即可
        await showOpenSettingModal(LOCATION_DENIED_TEXT)
        return null
      }
      showLocationFailure(failure.code)
      return null
    }
  },

  // 单测用
  locationFailureOf
}
