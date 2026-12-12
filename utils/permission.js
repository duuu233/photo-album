const guide = require('./scan-guide')
const rtlog = require('./realtime-log')

function getSetting() {
  return new Promise(resolve => {
    wx.getSetting({
      success: res => resolve((res && res.authSetting) || {}),
      fail(error) {
        rtlog.warn('权限', 'getSetting 失败', error)
        resolve(null)
      }
    })
  })
}

function requestScope(scope) {
  return new Promise(resolve => {
    wx.authorize({
      scope,
      success: () => resolve({ ok: true }),
      fail: error => resolve({ ok: false, error })
    })
  })
}

// 用户曾拒绝授权后，引导其跳转到小程序设置页手动开启；返回最新的授权结果（相册用，口径不变）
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
          success: settingRes => resolve(settingRes.authSetting),
          fail: () => resolve(false)
        })
      },
      fail: () => resolve(false)
    })
  })
}

// 确保某项权限已授权：已授权直接通过；未授权先弹系统授权；曾被拒则引导去设置页。始终 resolve 布尔值
async function authorize(scope, deniedText) {
  const authSetting = await getSetting()
  if (authSetting && authSetting[scope]) {
    return true
  }
  const requested = await requestScope(scope)
  if (requested.ok) {
    return true
  }
  rtlog.warn('权限', `${scope} 未授权`, requested.error)
  const latest = await showOpenSettingModal(deniedText)
  return Boolean(latest && latest[scope])
}

// 第 3 层的位置授权：已授权通过；没问过先申请；拒过（或申请失败）引导去本小程序设置页。始终 resolve 布尔值
async function authorizeLocation(authSetting) {
  if (authSetting && authSetting['scope.userLocation']) {
    return true
  }
  const requested = await requestScope('scope.userLocation')
  if (requested.ok) {
    return true
  }
  rtlog.warn('权限', '小程序位置未授权', requested.error)
  const latest = await guide.showMiniProgramLocationDenied()
  return Boolean(latest && latest['scope.userLocation'])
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

function getNetworkType() {
  return new Promise(resolve => {
    if (!wx.getNetworkType) {
      resolve('unknown')
      return
    }
    wx.getNetworkType({
      success: res => resolve((res && res.networkType) || 'unknown'),
      fail: () => resolve('unknown')
    })
  })
}

// 已授权位置、wx.getLocation 仍失败时属于哪一层（预检读不到第 1 / 2 层状态的旧基础库，或状态在这期间变了）：
//   定位总开关没开 → 1；系统没给微信定位权限 → 2；小程序位置授权被撤 → 3；其余（网络不通 / 超时 / 其它）→ 4（不拦）。
function locationFailureLayer(error) {
  const text = String((error && error.errMsg) || '').toLowerCase()
  if (text.indexOf('switchoff') > -1 || text.indexOf('switch off') > -1 || text.indexOf('location service') > -1) {
    return 1
  }
  if (text.indexOf('system permission') > -1) {
    return 2
  }
  if (text.indexOf('auth deny') > -1 || text.indexOf('auth denied') > -1) {
    return 3
  }
  return 4
}

module.exports = {
  ensureAlbumPermission() {
    return authorize('scope.writePhotosAlbum', '保存处理后的照片需要相册权限。')
  },

  // 搜索 / 连接设备前的四层检查（分层与口径见 utils/scan-guide.js 文件头）。
  // 返回 true 可以往下搜；false 不能搜，**原因已在这里按层提示过**，调用方只需中止，不要再叠提示。
  async ensureScanReady() {
    // 第 1 层：系统总开关（蓝牙、定位服务）
    const system = guide.systemSetting()
    if (system && system.bluetoothEnabled === false) {
      guide.showSystemBluetoothOff()
      return false
    }
    if (system && system.locationEnabled === false) {
      guide.showSystemLocationOff()
      return false
    }

    // 第 2 层：系统给「微信」的权限（只认明确拒绝；还没问过的由系统在微信调用时弹窗）
    const app = guide.appAuthorizeSetting()
    if (app && app.bluetoothAuthorized === 'denied') {
      guide.showWechatBluetoothDenied()
      return false
    }
    if (app && app.locationAuthorized === 'denied') {
      guide.showWechatLocationDenied()
      return false
    }

    // 第 3 层：微信给「这个小程序」的授权。蓝牙只拦明确拒过的（没问过的在开蓝牙时由微信申请）；位置没授权先申请
    const authSetting = await getSetting()
    if (authSetting && authSetting['scope.bluetooth'] === false) {
      guide.showMiniProgramBluetoothDenied()
      return false
    }
    if (!(await authorizeLocation(authSetting))) {
      return false
    }

    // 第 4 层：网络。没网时安卓 wx.getLocation 直接报错（苹果给旧坐标），坐标本身也用不上——不去取，提示后照常搜
    if ((await getNetworkType()) === 'none') {
      guide.showNoLocationFix()
      return true
    }
    // 有网时取一次位置，只为让第 1~3 层在预检读不到状态时也能暴露出来；坐标不用
    try {
      await getLocation()
      return true
    } catch (error) {
      rtlog.warn('权限', '已授权位置，取位置坐标失败', error)
      const layer = locationFailureLayer(error)
      if (layer === 1) {
        guide.showSystemLocationOff()
        return false
      }
      if (layer === 2) {
        guide.showWechatLocationDenied()
        return false
      }
      if (layer === 3) {
        await guide.showMiniProgramLocationDenied()
        return false
      }
      // 第 4 层：权限都在，只是查不到坐标（网络不通 / 超时 / 其它）——不拦
      guide.showNoLocationFix()
      return true
    }
  },

  // 单测用
  locationFailureLayer
}
