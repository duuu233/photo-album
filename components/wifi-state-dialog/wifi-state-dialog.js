// WiFi 版设备状态弹框（2026-12-04）：离线 / 已关机两种，是 utils/wifi-state-dialog 的界面。
// 标题、文案、图标、按钮与按钮去向都取自 utils/wifi-state-dialog 的 DIALOGS（只在那里定义），本组件只管显示、退场与按钮。
// 页面只需在 wxml 放 <wifi-state-dialog id="wifiStateDialog"></wifi-state-dialog>（app.json 全局注册），
// 由 stateDialog.show(state) 按 id 找到实例调 open(state)，页面 js 不用写任何代码。
// 版式同设备详情页「解除绑定」确认框（confirm-dialog：左侧图标 + 标题 / 说明，下方按钮；两个按钮时灰色取消 + 橙色主按钮）。
const stateDialog = require('../../utils/wifi-state-dialog')

const CLOSE_MS = 200

Component({
  data: {
    visible: false,
    closing: false, // 正在播退场动画
    icon: '',
    title: '',
    content: '',
    buttons: []
  },

  methods: {
    noop() {},

    // state：'offline' / 'shutdown'；没有对应配置的不打开。已打开时再调只是换成新的内容并保持打开
    open(state) {
      const spec = stateDialog.DIALOGS[state]
      if (!spec) {
        return
      }
      this.clearTimer()
      this.setData({
        visible: true,
        closing: false,
        icon: spec.icon,
        title: spec.title,
        content: spec.content,
        buttons: spec.buttons.map(button => ({ text: button.text, type: button.type, url: button.url }))
      })
    },

    // 点遮罩或不带去向的按钮：先播退场动画再卸载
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

    // 按钮：关框，有去向（如「重新联网」）再跳转；退场动画期间再点不重复处理
    tapButton(e) {
      const index = Number(e && e.currentTarget && e.currentTarget.dataset.index)
      const button = this.data.buttons[index]
      if (!button || !this.data.visible || this.data.closing) {
        return
      }
      this.close()
      stateDialog.openUrl(button.url)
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
