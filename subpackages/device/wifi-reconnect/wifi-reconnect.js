const system = require('../../../utils/system')
const fold = require('../../../utils/fold-adapt')
const tapGuard = require('../../../utils/tap-guard')

// WiFi 版设备重新联网 · 连接准备（2026-12-04）。
// 入口：WiFi 版设备离线时各处操作弹「设备已离线」框（utils/wifi-state-dialog），点「重新联网」进本页。
// 本页只做引导：设备示意图标出 LED 指示灯 / BUTTON 按钮 / RESET 重置三处，教用户让设备进入联网模式——
// 产品规格书：BUTTON 2 秒内双击重新进入配网模式，设备屏幕刷新为配网页面；配网模式下蓝灯亮 3 秒灭 3 秒（缓慢闪烁）；
// 长按 BUTTON 3 秒开关机；RESET 为恢复出厂设置，重新联网用不到。
// 「下一步」进搜索设备页，之后与新设备配网同一套流程（选设备 → 选 WiFi → 填密码 → 配网）；
// 已绑定的设备在配网第 3 步复用原绑定记录（api.bindWifiDevice 先查已绑定列表），不会重复绑定。
const SEARCH_PAGE = '/subpackages/device/bind/bind'

Page(fold.adapt(tapGuard.wrap({
  data: {
    statusBarHeight: 20,
    safeBottom: 0,
    helpOpen: true // 「设备没有进入联网模式？」默认展开
  },

  onLoad() {
    this.setData(system.getLayoutMetrics())
  },

  toggleHelp() {
    this.setData({ helpOpen: !this.data.helpOpen })
  },

  // 下一步：进搜索设备页（tap-guard 挡住转场期间连点叠两层）。页面栈满（10 层）时 navigateTo 会失败，改为替换本页
  goSearch() {
    wx.navigateTo({
      url: SEARCH_PAGE,
      fail: () => wx.redirectTo({ url: SEARCH_PAGE })
    })
  }
}, { goSearch: 'search' })))
