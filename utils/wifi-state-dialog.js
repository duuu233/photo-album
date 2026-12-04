// WiFi 版设备状态弹框（2026-12-04）：设备离线 / 已关机时，各处操作不再 toast，改弹这里定义的框。
//   · 离线：「设备已离线」+「我知道了 / 重新联网」，重新联网进连接准备页 → 搜索设备 → 原配网流程；
//   · 已关机：「设备已关机」+「我知道了」（只有一个按钮）。
//
// 只用于设备已离线 / 已关机的场景：本模块不判断设备状态、不发请求，状态由 utils/wifi-status（或接口 4041 补查）判断后
// 再调 show(state)；在线时的主流程不经过本模块。每种框的标题、文案、图标、按钮与去向只在 DIALOGS 里定义，
// 组件 components/wifi-state-dialog 与原生弹框兜底共用。以后加一种状态，在 DIALOGS 里加一项即可。
//
// 新页面接入（两步）：
//   1. 页面 wxml 放 <wifi-state-dialog id="wifiStateDialog"></wifi-state-dialog>（组件已在 app.json 全局注册）；
//   2. 已知状态时调 show('offline' | 'shutdown')；手里只有提示文案时用 wifiStatus.offerDialog(tip)（有对应弹框才弹，返回是否已弹）。
// 当前页没放组件时退回 wx.showModal（文案、按钮、跳转相同），流程照常走，只是版式为原生弹框。
const RECONNECT_PAGE = '/subpackages/device/wifi-reconnect/wifi-reconnect'
const DIALOG_ID = '#wifiStateDialog'
const CONFIRM_COLOR = '#ff6a20'

// buttons 从左到右；type：cancel 灰色 / primary 橙色；url：点了关框并进入该页
const DIALOGS = Object.freeze({
  offline: Object.freeze({
    icon: '/assets/images/wifi-offline.svg',
    title: '设备已离线',
    content: '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。',
    buttons: Object.freeze([
      Object.freeze({ text: '我知道了', type: 'cancel', url: '' }),
      Object.freeze({ text: '重新联网', type: 'primary', url: RECONNECT_PAGE })
    ])
  }),
  shutdown: Object.freeze({
    icon: '/assets/images/device-power-off.svg',
    title: '设备已关机',
    content: '设备已关机，请长按button3秒，开机后可继续操作。',
    buttons: Object.freeze([
      Object.freeze({ text: '我知道了', type: 'primary', url: '' })
    ])
  })
})

function has(state) {
  return Object.prototype.hasOwnProperty.call(DIALOGS, state)
}

function currentPage() {
  if (typeof getCurrentPages !== 'function') {
    return null
  }
  const pages = getCurrentPages() || []
  return pages.length ? pages[pages.length - 1] : null
}

// 当前页的弹框组件实例；没放组件返回 null
function findDialog() {
  const page = currentPage()
  const dialog = page && typeof page.selectComponent === 'function' ? page.selectComponent(DIALOG_ID) : null
  return dialog && typeof dialog.open === 'function' ? dialog : null
}

// 按钮去向；navigateTo 失败（页面栈满 10 层等）改 redirectTo 替换当前页
function openUrl(url) {
  if (!url) {
    return
  }
  wx.navigateTo({
    url,
    fail: () => wx.redirectTo({ url })
  })
}

// 原生弹框兜底：一个按钮不显示取消；两个按钮左为取消、右为确认
function showModal(spec) {
  if (typeof wx.showModal !== 'function') {
    return
  }
  const buttons = spec.buttons
  const confirm = buttons[buttons.length - 1]
  const options = {
    title: spec.title,
    content: spec.content,
    showCancel: buttons.length > 1,
    confirmText: confirm.text,
    confirmColor: CONFIRM_COLOR,
    success: res => {
      if (res && res.confirm) {
        openUrl(confirm.url)
      }
    }
  }
  if (buttons.length > 1) {
    options.cancelText = buttons[0].text
  }
  wx.showModal(options)
}

// 弹 state 对应的框；没有对应弹框的状态不处理、返回 false。不等用户选择，调用方照常拦下当前操作。
function show(state) {
  if (!has(state)) {
    return false
  }
  const dialog = findDialog()
  if (dialog) {
    dialog.open(state)
  } else {
    showModal(DIALOGS[state])
  }
  return true
}

module.exports = {
  RECONNECT_PAGE,
  DIALOGS,
  has,
  openUrl,
  show
}
