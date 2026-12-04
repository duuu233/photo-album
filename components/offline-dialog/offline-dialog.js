// WiFi 版设备离线弹框（2026-12-04）：「设备已离线」+「我知道了 / 重新联网」，点「重新联网」进连接准备页。
// 不直接在页面里调用：utils/wifi-status 在点击入口发现设备明确离线时，按 id「offlineDialog」取当前页的实例调 open()，
// 文案与跳转地址都由它传进来；当前页没放本组件时它会退回 wx.showModal（文案相同）。
// 版式同设备详情页「解除绑定」确认框（confirm-dialog：左侧图标 + 标题 / 说明，下方灰色取消 + 橙色主按钮）。
const CLOSE_MS = 200

Component({
  data: {
    visible: false,
    closing: false, // 正在播退场动画
    title: '',
    content: '',
    cancelText: '',
    confirmText: ''
  },

  methods: {
    noop() {},

    // options：{ title, content, cancelText, confirmText, url }；url 为点「重新联网」后进入的页面
    open(options) {
      const o = options || {}
      this.clearTimer()
      this._url = o.url || ''
      this.setData({
        visible: true,
        closing: false,
        title: o.title || '',
        content: o.content || '',
        cancelText: o.cancelText || '',
        confirmText: o.confirmText || ''
      })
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

    // 「重新联网」：关弹框并进连接准备页；页面栈满（10 层）时 navigateTo 会失败，改为替换当前页
    confirm() {
      const url = this._url
      this.close()
      if (!url) {
        return
      }
      wx.navigateTo({
        url,
        fail: () => wx.redirectTo({ url })
      })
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
