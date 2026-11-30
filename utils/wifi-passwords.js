// 记住 WiFi 密码（2026-11-30）。
//
// iOS、安卓都不开放读取手机系统里保存的 WiFi 密码，小程序也没有这类接口，所以「调用手机原生功能记住密码」做不到；
// 这里由小程序自己记：配网成功（设备连上云端，说明密码对）后按 WiFi 名称存一份，
// 下次在账号密码页选到 / 填到同名 WiFi 时自动带出密码。
//
//   · 存本机微信缓存（wx.setStorageSync，只在这台手机、这个微信号的本小程序里，不上传、不进日志）；
//   · 最多记 MAX_ENTRIES 个，最近配网成功的在前；同名覆盖；
//   · 配网成功时密码为空（开放网络）就删掉该名称原来记的密码。
const STORAGE_KEY = 'wifiPasswords'
const MAX_ENTRIES = 10

function readAll() {
  try {
    const list = wx.getStorageSync(STORAGE_KEY)
    return Array.isArray(list) ? list.filter(item => item && typeof item.ssid === 'string') : []
  } catch (error) {
    return []
  }
}

function recall(ssid) {
  const name = String(ssid || '').trim()
  if (!name) {
    return ''
  }
  const found = readAll().find(item => item.ssid === name)
  return found ? String(found.password || '') : ''
}

function remember(ssid, password) {
  const name = String(ssid || '').trim()
  if (!name) {
    return
  }
  const rest = readAll().filter(item => item.ssid !== name)
  const list = password ? [{ ssid: name, password: String(password) }].concat(rest) : rest
  try {
    wx.setStorageSync(STORAGE_KEY, list.slice(0, MAX_ENTRIES))
  } catch (error) {
    console.warn('[WiFi密码] 保存失败', error && (error.errMsg || error.message))
  }
}

module.exports = {
  STORAGE_KEY,
  MAX_ENTRIES,
  recall,
  remember
}
