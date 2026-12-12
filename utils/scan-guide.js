// 搜索 / 连接设备前「能不能搜、该怎么提示」分四层（2026-12-12 产品口径）：
//   1 系统总开关：手机的「蓝牙」「定位服务」总开关                          → 不能搜，提示打开
//   2 系统给「微信」的权限：手机设置里允许微信使用蓝牙（附近设备）/ 位置     → 不能搜，「去设置」打开微信的权限
//   3 微信给「这个小程序」的授权：小程序设置里的「蓝牙」「位置信息」          → 不能搜，「去设置」打开本小程序的授权
//   4 手机网络不通，已授权但无法查询到位置坐标                               → 可以搜，提示一句
// 搜蓝牙要的是位置**权限**，不是坐标（本小程序也不用坐标）。现场查明：权限都给了、手机网络不通时，
// 安卓 wx.getLocation 直接返回错误码、苹果返回上次的旧坐标——以前必须拿到坐标才往下走，安卓用户因此被拦下，
// 还被说成「没有权限」，去设置里授权也没用。
//
// 第 1 层读 wx.getSystemSetting，第 2 层读 wx.getAppAuthorizeSetting（基础库 2.20.1+，同步接口）；
// 不支持或读失败时这两层跳过，交给后续接口报错再判。本模块只负责「判断 + 提示」，不发起扫描。

const toast = require('./toast')

function deviceInfo() {
  try {
    return (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()) || {}
  } catch (error) {
    return {}
  }
}

// 是否运行在鸿蒙系统(含纯血鸿蒙 HarmonyOS NEXT，如 Mate 系列)。
// 鸿蒙把蓝牙扫描的「附近设备」权限独立管控，且存在「权限全开仍打不开/搜不到」的兼容问题，
// 需要给用户单独的引导文案(关开权限 + 彻底重启微信)。（2026-12-12 由 utils/bluetooth.js 挪来，那边仍转出同名函数）
function isHarmonyOS() {
  const info = deviceInfo()
  const flag = `${info.system || ''} ${info.platform || ''}`.toLowerCase()
  return flag.indexOf('harmony') > -1 || flag.indexOf('ohos') > -1
}

function isIOS() {
  const info = deviceInfo()
  return `${info.platform || ''} ${info.system || ''}`.toLowerCase().indexOf('ios') > -1
}

// 微信本体的系统权限入口路径(用于引导文案)。鸿蒙、安卓、iOS 的设置层级不同。
function systemSettingsPath() {
  if (isIOS()) {
    return '设置 → 微信'
  }
  return isHarmonyOS()
    ? '设置 → 应用和元服务 → 应用管理 → 微信 → 权限'
    : '设置 → 应用 → 微信 → 权限'
}

// 第 1 层：系统总开关。读不到返回 null（跳过这一层）
function systemSetting() {
  try {
    return wx.getSystemSetting ? wx.getSystemSetting() || null : null
  } catch (error) {
    return null
  }
}

// 第 2 层：系统给微信的权限（'authorized' / 'denied' / 'not determined'）。读不到返回 null（跳过这一层）
function appAuthorizeSetting() {
  try {
    return wx.getAppAuthorizeSetting ? wx.getAppAuthorizeSetting() || null : null
  } catch (error) {
    return null
  }
}

// ── 第 1 层：系统总开关 ──
function showSystemBluetoothOff() {
  // 安卓能直接拉起系统蓝牙设置页；iOS 没有这个接口，只能说清楚去哪开
  const canOpen = !isIOS() && !!wx.openSystemBluetoothSetting
  wx.showModal({
    title: '手机蓝牙未打开',
    content: '请打开手机的蓝牙总开关（设置或下拉菜单里的「蓝牙」）后重试。',
    confirmText: canOpen ? '去打开' : '我知道了',
    showCancel: canOpen,
    cancelText: '取消',
    success(res) {
      if (canOpen && res.confirm) {
        wx.openSystemBluetoothSetting({})
      }
    }
  })
}

function showSystemLocationOff() {
  wx.showModal({
    title: '手机定位未打开',
    content: '搜索附近的蓝牙设备需要打开手机的定位服务总开关（设置或下拉菜单里的「位置信息 / 定位服务」），打开后重试。',
    confirmText: '我知道了',
    showCancel: false
  })
}

// ── 第 2 层：系统给「微信」的权限 ──
function showWechatPermissionDenied(title, item) {
  const canOpen = !!wx.openAppAuthorizeSetting
  const harmonyTip = isHarmonyOS()
    ? '\n\n若开关已是开启状态仍报错：请把它关闭再打开，并彻底退出微信后重进。'
    : ''
  wx.showModal({
    title,
    content: canOpen
      ? `手机系统没有允许「微信」使用${item}。请点「去设置」，在微信的权限里打开「${item}」后重试。${harmonyTip}`
      : `手机系统没有允许「微信」使用${item}。请前往：\n${systemSettingsPath()}\n打开「${item}」后重试。${harmonyTip}`,
    confirmText: canOpen ? '去设置' : '我知道了',
    showCancel: canOpen,
    cancelText: '取消',
    success(res) {
      if (canOpen && res.confirm) {
        wx.openAppAuthorizeSetting({})
      }
    }
  })
}

function showWechatBluetoothDenied() {
  // 安卓 12+ / 鸿蒙把蓝牙扫描放在「附近设备」权限里，iOS 叫「蓝牙」
  showWechatPermissionDenied('微信没有蓝牙权限', isIOS() ? '蓝牙' : '附近设备')
}

function showWechatLocationDenied() {
  showWechatPermissionDenied('微信没有定位权限', '位置信息')
}

// ── 第 3 层：微信给「这个小程序」的授权 ──
// 返回 Promise<authSetting | false>：用户在小程序设置页改完回来的授权状态，取消为 false
function showMiniProgramDenied(title, item) {
  return new Promise(resolve => {
    wx.showModal({
      title,
      content: `本小程序还没有获得「${item}」授权。请点「去设置」，打开「${item}」后重试。`,
      confirmText: '去设置',
      cancelText: '取消',
      success(res) {
        if (!res.confirm || !wx.openSetting) {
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

function showMiniProgramBluetoothDenied() {
  return showMiniProgramDenied('小程序没有蓝牙授权', '蓝牙')
}

function showMiniProgramLocationDenied() {
  return showMiniProgramDenied('小程序没有位置授权', '位置信息')
}

// ── 第 4 层：网络不通，已授权但查不到坐标（不拦，照常搜索）──
// 文案按产品口径（2026-12-12）：只说网络问题和怎么处理——VPN 也会让定位查询失败
function showNoLocationFix() {
  toast.show({ title: '当前手机网络不通，请检查网络连接或关闭 VPN', icon: 'none', duration: 3000 })
}

// 开蓝牙失败报「不可用」（errCode 10001）时，按第 1 / 2 层能读到的状态说清楚是哪一层；都读不到按第 1 层说
function showBluetoothUnavailable() {
  const app = appAuthorizeSetting()
  if (app && app.bluetoothAuthorized === 'denied') {
    showWechatBluetoothDenied()
    return
  }
  showSystemBluetoothOff()
}

module.exports = {
  isHarmonyOS,
  systemSettingsPath,
  systemSetting,
  appAuthorizeSetting,
  showSystemBluetoothOff,
  showSystemLocationOff,
  showWechatBluetoothDenied,
  showWechatLocationDenied,
  showMiniProgramBluetoothDenied,
  showMiniProgramLocationDenied,
  showNoLocationFix,
  showBluetoothUnavailable
}
