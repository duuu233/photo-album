const toast = require('../../../utils/toast')
const system = require('../../../utils/system')
const fold = require('../../../utils/fold-adapt')
const wifiProvision = require('../../../utils/wifi-provision')
const phoneWifi = require('../../../utils/phone-wifi')
const wifiPasswords = require('../../../utils/wifi-passwords')

// WiFi 版设备配网第二步：WiFi 账号密码（2026-10-26 产品调整流程：先在 WiFi 列表页选网络，再进本页填密码）。
//   · 名称由列表页带过来（选「手动输入」时为空，用户自己填）；名称后的切换图标回到 WiFi 列表重选；
//   · 密码默认加密显示 ****，右侧小眼睛切换明文 / ****（2026-10-26）；「下一步」把名称 / 密码交给配网流程（内存交接，**密码不进页面路由**），进配网状态页。
//   · 2026-11-30：名称为空（手动输入）时预填手机当前连接的 WiFi（utils/phone-wifi，取不到留空，用户已输入的不覆盖）；
//     名称对上配网成功过的 WiFi 时自动带出记住的密码（utils/wifi-passwords，配网成功后才记）。改名称时，
//     密码若还是自动带出的就跟着换成新名称记住的（没有则清空），用户自己输入过的密码不动。
const WIFI_LIST_URL = '/subpackages/device/wifi-list/wifi-list'

Page(fold.adapt({
  data: {
    statusBarHeight: 20,
    safeBottom: 0,
    deviceNo: '',
    deviceName: '',
    spec: '',
    ssid: '',
    password: '',
    showPassword: false // true 明文、false 显示 ****；默认加密（2026-10-26 产品要求），点小眼睛看明文
  },

  onLoad(options) {
    this.setData(system.getLayoutMetrics())
    const decode = value => {
      try {
        return decodeURIComponent(value || '')
      } catch (error) {
        return value || ''
      }
    }
    this.setData({
      deviceNo: decode(options && options.deviceNo),
      deviceName: decode(options && options.name),
      spec: decode(options && options.spec),
      ssid: decode(options && options.ssid)
    })
    if (this.data.ssid) {
      this.fillRememberedPassword(this.data.ssid)
    } else {
      this.prefillPhoneSsid()
    }
  },

  onUnload() {
    this.unloaded = true
  },

  // 手动输入进来名称为空：带出手机当前连接的 WiFi；等结果期间用户已经输入了就不覆盖
  async prefillPhoneSsid() {
    const ssid = await phoneWifi.getConnectedSsid()
    if (this.unloaded || !ssid || this.data.ssid) {
      return
    }
    this.setData({ ssid })
    this.fillRememberedPassword(ssid)
  },

  // 密码为空或仍是上次自动带出的，才换成该名称记住的密码（没有则清空）；用户输入过的密码不动
  fillRememberedPassword(ssid) {
    if (this.data.password && this.data.password !== this.autoPassword) {
      return
    }
    const password = wifiPasswords.recall(String(ssid || '').trim())
    this.autoPassword = password
    this.setData({ password })
  },

  onSsidInput(e) {
    this.setData({ ssid: e.detail.value })
    this.fillRememberedPassword(e.detail.value)
  },

  onPasswordInput(e) {
    this.autoPassword = null
    this.setData({ password: e.detail.value })
  },

  // 小眼睛：切换明文 / ****，只改显示，不动已输入的密码
  togglePassword() {
    this.setData({ showPassword: !this.data.showPassword })
  },

  // 切换图标：回到 WiFi 列表重选（正常从列表页进来，返回上一页即可；页面栈里没有列表页时重新打开）
  openWifiList() {
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    const prev = pages.length > 1 ? pages[pages.length - 2] : null
    if (prev && prev.route === WIFI_LIST_URL.slice(1)) {
      wx.navigateBack()
      return
    }
    const query = [
      `deviceNo=${encodeURIComponent(this.data.deviceNo)}`,
      `name=${encodeURIComponent(this.data.deviceName)}`,
      `spec=${encodeURIComponent(this.data.spec)}`
    ].join('&')
    wx.redirectTo({ url: `${WIFI_LIST_URL}?${query}` })
  },

  goNext() {
    const ssid = String(this.data.ssid || '').trim()
    if (!ssid) {
      toast.warn({ title: '请输入或选择WiFi名称', icon: 'none' })
      return
    }
    if (!wifiProvision.getTarget()) {
      toast.warn({ title: '设备信息已失效，请返回重新搜索', icon: 'none' })
      return
    }
    wifiProvision.setCredentials({ ssid, password: this.data.password || '' })
    const query = [
      `deviceNo=${encodeURIComponent(this.data.deviceNo)}`,
      `name=${encodeURIComponent(this.data.deviceName)}`
    ].join('&')
    wx.navigateTo({ url: `/subpackages/device/wifi-provision/wifi-provision?${query}` })
  }
}))
