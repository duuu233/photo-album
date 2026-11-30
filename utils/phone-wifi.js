// 手机当前连接的 WiFi（2026-11-30）：选择 WiFi 页把它置顶并标「当前连接」（名称不自动填进账号密码页，产品要求）。
//
//   · wx.startWifi → wx.getConnectedWifi。拿完整信息失败时（iOS 微信没开定位权限、个别机型报 12010
//     「can't gain current wifi」等）再用 partialInfo 只取名称（基础库 2.22.0 起）；
//   · 取不到（没连 WiFi、安卓未开 WiFi / GPS 开关 12005 / 12006、系统不支持等）一律返回空串：
//     不弹提示、不申请权限，带不出来用户照常从列表选或手动输入；
//   · 微信「用户隐私保护指引」的隐私接口清单里没有 Wi-Fi 接口，不用改隐私指引或 requiredPrivateInfos；
//   · 只读名称，读不到也写不进手机里保存的 WiFi 密码（系统不开放）。

// 安卓拿不到名称时系统给的占位值
const UNKNOWN_SSIDS = ['<unknown ssid>', '0x']

function call(name, options) {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx[name] !== 'function') {
      reject(new Error(`${name} unsupported`))
      return
    }
    wx[name](Object.assign({}, options, { success: resolve, fail: reject }))
  })
}

// 个别安卓机型返回的名称带双引号
function normalizeSsid(value) {
  let ssid = String(value || '').trim()
  if (ssid.length > 1 && ssid[0] === '"' && ssid[ssid.length - 1] === '"') {
    ssid = ssid.slice(1, -1)
  }
  return UNKNOWN_SSIDS.indexOf(ssid.toLowerCase()) > -1 ? '' : ssid
}

function errorText(error) {
  return error ? `${error.errCode !== undefined ? error.errCode + ' ' : ''}${error.errMsg || error.message || ''}` : ''
}

// 返回手机当前连接的 WiFi 名称；取不到返回 ''
async function getConnectedSsid() {
  try {
    await call('startWifi')
  } catch (error) {
    console.warn('[手机WiFi] startWifi 失败', errorText(error))
    return ''
  }
  let wifi = null
  try {
    wifi = (await call('getConnectedWifi')).wifi
  } catch (error) {
    try {
      wifi = (await call('getConnectedWifi', { partialInfo: true })).wifi
    } catch (partialError) {
      console.warn('[手机WiFi] 取当前连接失败', errorText(error), '/', errorText(partialError))
      return ''
    }
  }
  const ssid = normalizeSsid(wifi && wifi.SSID)
  console.log('[手机WiFi] 当前连接', ssid || '(无)', wifi && wifi.frequency ? `${wifi.frequency}MHz` : '')
  return ssid
}

module.exports = {
  getConnectedSsid,
  normalizeSsid
}
