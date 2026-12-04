// WiFi 版设备离线弹框（2026-12-04）：「设备已离线」+「我知道了 / 重新联网」，是 utils/wifi-reconnect 流程的界面。
// 文案与「重新联网」的去向都取自 utils/wifi-reconnect（只在那里定义）；本组件只管显示、退场与按钮。
// 页面只需在 wxml 放 <offline-dialog id="offlineDialog"></offline-dialog>（app.json 全局注册），
// 由 wifiReconnect.showDialog() 按 id 找到实例调 open()，页面 js 不用写任何代码。
// 版式同设备详情页「解除绑定」确认框（confirm-dialog：左侧图标 + 标题 / 说明，下方灰色取消 + 橙色主按钮）。
const wifiReconnect = require('../../utils/wifi-reconnect')

const CLOSE_MS = 200

Component({
  data: {
    visible: false,
    closing: false, // 正在播退场动画
    title: wifiReconnect.TEXT.title,
    content: wifiReconnect.TEXT.content,
    cancelText: wifiReconnect.TEXT.cancelText,
    confirmText: wifiReconnect.TEXT.confirmText
  },

  methods: {
    noop() {},

    // 已打开时再调只是保持打开（同一次操作多处判断到离线也只有一个框）
    open() {
      this.clearTimer()
      this.setData({ visible: true, closing: false })
    },

    // 「我知道了」或点遮罩：先播退场动画再卸载
    close() {
      if (!this.data.visible || this.data.closing) {
        return
      }
      this.setData({ closing: true })
      this._timer = setTimeout(() => {
        this._timer = null
        this.setData({ visible: false, closing: false })
      }, CLOSE_MS)
    },

    // 「重新联网」：关框并进连接准备页；退场动画期间再点不重复跳转
    confirm() {
      if (!this.data.visible || this.data.closing) {
        return
      }
      this.close()
      wifiReconnect.openPage()
    },

    clearTimer() {
      if (this._timer) {
        clearTimeout(this._timer)
        this._timer = null
      }
    }
  },

  lifetimes: {
    detached() {
      this.clearTimer()
    }
  }
})
