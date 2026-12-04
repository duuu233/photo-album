// WiFi 版设备「重新联网」流程（2026-12-04）：离线弹框 →「重新联网」→ 连接准备页 →「下一步」搜索设备 → 原配网流程。
//
// 只用于设备已离线的场景：本模块不判断设备状态、不发请求，状态由 utils/wifi-status（或接口 4041）判断后再调这里；
// 在线时的主流程不经过本模块。弹什么（文案）、点了去哪（连接准备页）只在这里定义，组件与工具函数共用。
//
// 新页面接入（两步）：
//   1. 页面 wxml 放 <offline-dialog id="offlineDialog"></offline-dialog>（组件已在 app.json 全局注册，不用改页面 json）；
//   2. 设备明确离线时调 showDialog()；手里只有提示文案时用 wifiStatus.offerReconnect(tip)（是离线提示才弹，返回是否已弹）。
// 当前页没放组件时退回 wx.showModal（文案、跳转相同），流程照常走，只是版式为原生弹框。
const PAGE_URL = '/subpackages/device/wifi-reconnect/wifi-reconnect'
const DIALOG_ID = '#offlineDialog'
const TEXT = Object.freeze({
  title: '设备已离线',
  content: '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。',
  cancelText: '我知道了',
  confirmText: '重新联网'
})
const CONFIRM_COLOR = '#ff6a20'

function currentPage() {
  if (typeof getCurrentPages !== 'function') {
    return null
  }
  const pages = getCurrentPages() || []
  return pages.length ? pages[pages.length - 1] : null
}

// 当前页的离线弹框组件实例；没放组件返回 null
function findDialog() {
  const page = currentPage()
  const dialog = page && typeof page.selectComponent === 'function' ? page.selectComponent(DIALOG_ID) : null
  return dialog && typeof dialog.open === 'function' ? dialog : null
}

// 进连接准备页；navigateTo 失败（页面栈满 10 层等）改 redirectTo 替换当前页
function openPage() {
  wx.navigateTo({
    url: PAGE_URL,
    fail: () => wx.redirectTo({ url: PAGE_URL })
  })
}

// 弹「设备已离线」框：我知道了 = 关掉；重新联网 = openPage()。不等用户选择，调用方照常拦下当前操作。
function showDialog() {
  const dialog = findDialog()
  if (dialog) {
    dialog.open()
    return
  }
  if (typeof wx.showModal !== 'function') {
    return
  }
  wx.showModal(Object.assign({}, TEXT, {
    confirmColor: CONFIRM_COLOR,
    success: res => {
      if (res && res.confirm) {
        openPage()
      }
    }
  }))
}

module.exports = {
  PAGE_URL,
  TEXT,
  openPage,
  showDialog
}
