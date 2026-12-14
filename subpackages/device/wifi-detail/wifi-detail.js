const api = require('../../../utils/api')
const tapGuard = require('../../../utils/tap-guard')
const iotApi = require('../../../utils/iot-api')
const iotWs = require('../../../utils/iot-ws')
const toast = require('../../../utils/toast')
const system = require('../../../utils/system')
const fold = require('../../../utils/fold-adapt')
const media = require('../../../utils/media')
const batteryUtil = require('../../../utils/battery')
const deviceIdentity = require('../../../utils/device-identity')
const wifiStatus = require('../../../utils/wifi-status')
const wifiTf = require('../../../utils/wifi-tf')
const wifiShare = require('../../../utils/wifi-share')
const wifiOta = require('../../../utils/wifi-ota')
const firmwareGate = require('../../../utils/firmware-gate')

const app = getApp()

// WiFi 版设备详情（2026-10-27 建页；2026-10-29 按产品要求改版，布局与蓝牙版详情对齐）。
// 蓝牙版详情（detail 页）全是蓝牙能力，WiFi 版单独成页：
//   · 设备记录：老服务 getDeviceDetail（名称、设备 ID、尺寸、设备图、isToHave / shareUserId）；
//   · 状态：IoT GET /api/device/info，订阅 WS device.status，上下线时自动重查（只推信号不推详情）；
//     电量放在在线状态那一栏（与蓝牙版一致，仅在线时显示）。
//   · 顶部卡片下方：「投屏」「轮播设置」（与蓝牙版位置一致）；轮播开启中（strategy.running）时「轮播设置」带绿点 +「轮播中」（2026-11-02）；
//   · 功能栏依次：设备信息（二级页 wifi-info：WiFi信号 / WiFi名称 / 最后上线 / 最后心跳 / 固件版本）、
//     设备ID、屏幕尺寸（2026-11-02，同蓝牙版，只展示；顶部卡片不再显示屏幕尺寸与设备ID）、休眠设置（2026-11-09 入口隐藏，页面保留）、
//     消息中心（未读红点）、TF卡（未插卡不可点；有卡显示已用 / 总量，进 wifi-tf）、共享设备（所有者与接收者都显示，进 wifi-share；接收者在那页只看不改）、
//     解除绑定（只删设备）；页底「删除设备」（仅所有者，样式同蓝牙版：先删云端图片，再恢复内置图片（2026-11-06），最后删设备）。
//   · 一键清空（2026-11-09，仅所有者）：布局与两级确认同蓝牙版，和解除绑定放同一张卡片；做的是删除设备的前三步
//     （清相册记录 → 删全部云端图片 → 恢复内置图片），设备记录保留。WiFi 版设备端不存图，不需要连蓝牙。
//     恢复内置图片带 scene=DELETE_ALL_PHOTOS（2026-11-10）；删除设备那次不带。
//   · 本地模式（status=LOCAL_TF，2026-10-29）：投屏 / 轮播设置 / TF卡 可以点，但只提示「当前设备状态：本地模式，
//     请恢复设备网络再试」；设备信息、休眠设置、消息中心、分享、解绑、删除照常。
//   · 固件升级（2026-11-02，docs/前端对接文档20261031.md）：功能栏「消息中心」之后，右侧显示设备当前固件版本，
//     有新版本亮红点（先看本地有没有进行中的升级记录：有则显示「升级中」、不亮红点，对接文档 3.3）；进 wifi-ota 步骤页。
//   · 固件升级强提醒（2026-11-13，规则见 utils/firmware-gate.js）：在线才判断，进入后（拿到在线状态时）判断一次，
//     判定用红点结果；强制升级已去掉，功能按钮不判断。
// 首次进页的兜底上限：页面何时出来由接口实际返回决定，这个数只在网络卡住时防止一直转圈
const FIRST_LOAD_WAIT_MS = 20000

// 等一组请求都结束（成功或失败都算），最多等 ms
function settleWithin(promises, ms) {
  const all = Promise.all((promises || []).map(item => Promise.resolve(item).catch(() => null)))
  return Promise.race([all, new Promise(resolve => setTimeout(resolve, ms))])
}

function plainDeviceNo(value) {
  return String(value || '').replace(/[:\-\s]/g, '').toUpperCase()
}

// 设备信息 → 页面字段。info 为 null 表示查不到（403 / 503 / 网络）
function statusFields(info) {
  if (!info) {
    return { status: 'unknown', statusText: '状态未知', batteryText: '', batteryIcon: '', tfState: 'unknown', tfText: '--', firmwareVersion: '' }
  }
  const status = wifiStatus.deviceState(info) // 非在线时电量不显示（本地模式影子冻结）
  const battery = status === 'online' ? batteryUtil.normalizeBattery((info.shadow || {}).battery) : null
  const tf = wifiTf.tfState(info.shadow)
  return {
    status,
    statusText: wifiStatus.STATUS_TEXT[status] || wifiStatus.STATUS_TEXT.unknown,
    batteryText: battery === null ? '' : `${battery}%`,
    batteryIcon: battery === null ? '' : batteryUtil.getBatteryIcon(battery),
    tfState: tf.state,
    tfText: tf.text,
    firmwareVersion: String(info.firmwareVersion || (info.shadow || {}).version || '').trim()
  }
}

// 「固件升级」行：右侧当前版本（读不到 '--'）；本地有进行中的升级 → 「升级中」、不亮红点；否则有新版本亮红点
function otaFields(device, firmwareVersion, inflight) {
  if (inflight) {
    console.log('[固件升级] WiFi 详情红点 不亮（本地有进行中的升级）', device && device.id)
    return { otaText: '升级中', otaHasUpdate: false }
  }
  const result = wifiOta.evaluate(firmwareVersion, device && device.newVersionNo, device && device.downloadPath)
  // 调试日志（2026-11-13）：红点判定 = 进入详情页弹强提醒的依据
  console.log('[固件升级] WiFi 详情红点', result.state === 'available' ? '亮' : '不亮', {
    id: device && device.id,
    当前版本: firmwareVersion || '-',
    newVersionNo: device && device.newVersionNo,
    downloadPath: device && device.downloadPath,
    isUpdate: device && device.isUpdate,
    updateType: device && device.updateType,
    版本对比: result.state
  })
  return { otaText: firmwareVersion || '--', otaHasUpdate: result.state === 'available' }
}

Page(fold.adapt(tapGuard.wrap({
  data: {
    statusBarHeight: 20,
    safeBottom: 0,
    id: '',
    loading: true,
    loadError: false,
    device: null,
    isOwner: false,
    status: 'loading', // loading / online / sleeping / shutdown / local / offline / unknown
    statusText: '查询中',
    batteryText: '',
    batteryIcon: '',
    tfState: 'unknown', // absent / present / unknown
    tfText: '--',
    unreadCount: 0,
    firmwareVersion: '',
    otaText: '--',
    otaHasUpdate: false,
    slideshowOn: false, // 轮播开启中（2026-11-02，strategy.running）：「轮播设置」旁显示标记
    showMediaSheet: false,
    mediaSheetClosing: false,
    showUnbindConfirm: false,
    unbindClosing: false,
    showDeleteConfirm: false,
    deleteClosing: false,
    showDeleteConfirm2: false,
    deleteClosing2: false,
    showClearConfirm: false, // 一键清空一级 / 二级确认（2026-11-09，同蓝牙版）
    clearClosing: false,
    showClearConfirm2: false,
    clearClosing2: false
  },

  noop() {},

  onLoad(options) {
    this.setData(Object.assign(system.getLayoutMetrics(), { id: (options && options.id) || '' }))
    // 上下线推送：只推信号，收到就重查一次（需先订阅，订阅在拿到设备号后发）
    this._offStatus = iotWs.on('device.status', event => {
      if (this.data.device && event && plainDeviceNo(event.deviceNo) === this.deviceNo()) {
        this.refreshStatus()
      }
    })
    // 新消息只推信号：收到就重查未读数
    this._offNotice = iotWs.on('notification.new', event => {
      if (this.data.device && event && plainDeviceNo(event.deviceNo) === this.deviceNo()) {
        this.refreshUnread()
      }
    })
    // 升级状态推送：本地进行中的记录随之更新 / 清掉，固件升级行跟着刷新
    this._offOta = iotWs.on('ota.result', event => {
      if (this.data.device && event && plainDeviceNo(event.deviceNo) === this.deviceNo()) {
        this.refreshOta(true)
      }
    })
  },

  onShow() {
    if (!this._removed) {
      this.load()
    }
  },

  onUnload() {
    this.unloaded = true
    if (this._offStatus) {
      this._offStatus()
    }
    if (this._offNotice) {
      this._offNotice()
    }
    if (this._offOta) {
      this._offOta()
    }
    if (this._subscribed) {
      iotWs.unsubscribe(this._subscribed)
    }
  },

  deviceNo() {
    const device = this.data.device || {}
    return plainDeviceNo(device.productDeviceId || device.deviceNo)
  },

  // 首次进页（2026-11-14 产品要求）：设备详情（含所有者身份，决定是否显示删除设备）回来后，再等状态、未读、
  // 进行中升级、轮播标记这几个接口（最多 FIRST_LOAD_WAIT_MS），都回来再关 loading、整页一起渲染，
  // 不再出现页面先显示、过一会儿才按身份 / 状态补出内容。回到本页（onShow 重查）静默刷新，不再转圈。
  async load() {
    const first = !this.data.device
    if (first) {
      this.setData({ loading: true, loadError: false })
    }
    let device
    try {
      device = await api.getDeviceDetail(this.data.id)
    } catch (error) {
      if (!this.data.device) {
        this.setData({ loading: false, loadError: true })
      }
      return
    }
    if (this.unloaded) {
      return
    }
    this.setData(Object.assign({ device, isOwner: wifiShare.isOwner(device), loadError: false }, first ? {} : { loading: false }))
    const deviceNo = this.deviceNo()
    if (deviceNo && this._subscribed !== deviceNo && iotWs.getSubscriptions().indexOf(deviceNo) === -1) {
      iotWs.subscribe(deviceNo)
      this._subscribed = deviceNo
    }
    const jobs = [this.refreshStatus(), this.refreshUnread(), this.refreshOta(true), this.refreshSlideshow()]
    if (!first) {
      return
    }
    await settleWithin(jobs, FIRST_LOAD_WAIT_MS)
    if (!this.unloaded) {
      this.setData({ loading: false })
      this.checkFirmwareOnEnter() // loading 期间不弹强提醒，页面出来后再判断
    }
  },

  // 轮播开启中标记：每次进页（含从轮播设置页回来）查一次；查不到保持原样
  async refreshSlideshow() {
    if (!this.deviceNo()) {
      return
    }
    const seq = (this._slideSeq || 0) + 1
    this._slideSeq = seq
    const running = await wifiStatus.fetchSlideshowRunning(this.data.device)
    if (this.unloaded || this._slideSeq !== seq || running === null) {
      return
    }
    this.setData({ slideshowOn: running })
  },

  // 固件升级行。query=true 时先向服务端核对本地进行中的升级（终态 / 4044 会清掉记录）
  async refreshOta(query) {
    const deviceNo = this.deviceNo()
    if (!deviceNo) {
      return
    }
    let inflight = wifiOta.readInflight(deviceNo)
    if (inflight && query) {
      try {
        inflight = (await wifiOta.refreshInflight(deviceNo)).record
      } catch (error) {
        // 查不到保持本地记录
      }
    }
    if (!this.unloaded) {
      this.setData(otaFields(this.data.device, this.data.firmwareVersion, inflight))
      this.checkFirmwareOnEnter()
    }
  },

  // 固件升级强提醒（2026-11-13 产品改口：强制升级已去掉，功能按钮不再判断）。
  // 进入后判断一次：第一次查到设备状态时（在线才会弹）；之后回到本页、状态推送重查都不再弹
  checkFirmwareOnEnter() {
    const status = this.data.status
    if (this._fwEntered || !this.data.device || status === 'loading' || this.data.loading) {
      return
    }
    this._fwEntered = true
    if (!this.data.device || status !== 'online') {
      console.log('[固件升级] WiFi 详情进入判断：不在线，不判', status)
      return
    }
    // 只判强提醒（每台设备每次启动小程序只弹一次）
    firmwareGate.checkOnEnter(this.data.device, { isWifi: true, online: true, hasUpdate: !!this.data.otaHasUpdate }, { isWifi: true })
  },

  // 消息中心未读红点（2026-11-06 起只亮红点、不显示数字）；查不到不显示，不弹错
  async refreshUnread() {
    const deviceNo = this.deviceNo()
    if (!deviceNo) {
      return
    }
    let count = 0
    try {
      const res = await iotApi.getUnreadCount(deviceNo, { showError: false })
      count = Number(res && res.unreadCount) || 0
    } catch (error) {
      console.warn('[WiFi消息] 未读数查询失败', error && error.code, error && error.message)
      return
    }
    if (!this.unloaded) {
      this.setData({ unreadCount: count })
    }
  },

  retryLoad() {
    this.setData({ loading: true, loadError: false })
    this.load()
  },

  // 查在线 / 影子；各次带序号，旧请求晚到不覆盖
  async refreshStatus() {
    const deviceNo = this.deviceNo()
    if (!deviceNo) {
      this.setData(statusFields(null))
      return
    }
    const seq = (this._statusSeq || 0) + 1
    this._statusSeq = seq
    let info = null
    try {
      info = await iotApi.getDeviceInfo(deviceNo, { showError: false })
    } catch (error) {
      info = null
    }
    if (this.unloaded || this._statusSeq !== seq) {
      return
    }
    this.setData(statusFields(info))
    this.refreshOta(false)
  },

  // 本地模式下的远程操作（投屏、轮播设置、TF卡）：按钮可点，只提示；拦下返回 true
  blockedByLocal() {
    if (this.data.status !== 'local') {
      return false
    }
    toast.show({ title: wifiStatus.LOCAL_TIP, icon: 'none' })
    return true
  },

  openInfo() {
    if (this.data.device) {
      wx.navigateTo({ url: `/subpackages/device/wifi-info/wifi-info?id=${this.data.id}` })
    }
  },

  openSleep() {
    if (this.data.device) {
      wx.navigateTo({ url: `/subpackages/device/wifi-sleep/wifi-sleep?id=${this.data.id}` })
    }
  },

  openMessages() {
    if (this.data.device) {
      wx.navigateTo({ url: `/subpackages/device/wifi-messages/wifi-messages?deviceNo=${this.deviceNo()}` })
    }
  },

  // 「固件升级」：进步骤页（版本检查、下发与进度都在那页；那页下发前还会再判断一次）。
  // 2026-11-14：点击即判断在线（现查一次），不在线不能进
  async openOta() {
    if (!this.data.device || !(await wifiStatus.requireOnline(this.data.device, this.data.status, { fresh: true }))) {
      return
    }
    wx.navigateTo({ url: `/subpackages/device/wifi-ota/wifi-ota?id=${this.data.id}` })
  },

  // 「TF卡」：未插卡 / 没上报过不可点；有卡进 TF 卡设置
  openTf() {
    if (!this.data.device || this.data.tfState !== 'present' || this.blockedByLocal()) {
      return
    }
    wx.navigateTo({ url: `/subpackages/device/wifi-tf/wifi-tf?id=${this.data.id}` })
  },

  // 「共享设备」（2026-11-05）：接收者也能进，只看所有者与成员；移除 / 分享按钮由 wifi-share 按设备身份隐藏
  openShare() {
    if (this.data.device) {
      wx.navigateTo({ url: `/subpackages/device/wifi-share/wifi-share?id=${this.data.id}` })
    }
  },

  // 「轮播设置」：2026-11-14 起点击要在线（原「离线也能查看」撤掉），不在线 / 本地模式提示不进。保存时轮播页仍会再判断
  async openSlideshow() {
    if (!this.data.device || !(await wifiStatus.requireOnline(this.data.device, this.data.status))) {
      return
    }
    wx.navigateTo({ url: `/subpackages/device/wifi-slideshow/wifi-slideshow?id=${this.data.id}` })
  },

  // 「投屏」：2026-11-14 起点击要在线——本地模式 / 离线 / 休眠 / 关机直接提示，状态未知现查一次，在线才弹拍照 / 相册
  async startProjection() {
    if (!this.data.device || !(await wifiStatus.requireOnline(this.data.device, this.data.status))) {
      return
    }
    this.setData({ showMediaSheet: true, mediaSheetClosing: false })
  },

  hideMediaSheet() {
    if (this.data.mediaSheetClosing) {
      return
    }
    this.setData({ mediaSheetClosing: true })
    setTimeout(() => {
      this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    }, 220)
  },

  chooseCamera() {
    return this.pickAndProject(() => media.chooseFromCamera())
  },

  chooseAlbum() {
    return this.pickAndProject(() => media.chooseFromAlbum())
  },

  // 选「官方图库」（2026-12-14，同投屏结果页 chooseGallery）：去官方图库挑图，图库详情的「投屏」自己选设备、
  // 连接后进预览，与首页六宫格「官方图库」同一条路。本页不是流程终点，用 navigateTo（返回仍回到本页）
  chooseGallery() {
    this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    wx.navigateTo({ url: '/subpackages/gallery/list/list' })
  },

  // 选图后进预览页构图；预览页认出 WiFi 版，导出后去 WiFi 投屏结果页
  async pickAndProject(pickImages) {
    let images
    try {
      images = await pickImages()
    } catch (error) {
      if (error && error.errMsg && error.errMsg.indexOf('cancel') > -1) {
        return
      }
      toast.warn({ title: '选择照片失败', icon: 'none' })
      return
    }
    if (!images || !images.length) {
      return
    }
    this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    wx.setStorageSync('pendingProjection', { device: Object.assign({}, this.data.device, { isWifi: true }), images })
    wx.navigateTo({ url: '/subpackages/projection/preview/preview' })
  },

  // ── 解除绑定 / 删除设备（与蓝牙版同一做法；WiFi 版设备端不存图，图片只处理云端）──────────

  // 设备记录删掉之后的收尾：清身份登记与当前选中、退订，返回上一页
  afterRemoved() {
    this._removed = true
    deviceIdentity.forget(this.data.id)
    if (app.globalData.selectedDevice && String(app.globalData.selectedDevice.id) === String(this.data.id)) {
      app.setSelectedDevice(null)
    }
    if (this._subscribed) {
      iotWs.unsubscribe(this._subscribed)
      this._subscribed = ''
    }
    setTimeout(() => wx.navigateBack(), 500)
  },

  showUnbindConfirm() {
    this.setData({ showUnbindConfirm: true, unbindClosing: false })
  },

  hideUnbindConfirm() {
    if (this.data.unbindClosing) {
      return
    }
    this.setData({ unbindClosing: true })
    setTimeout(() => {
      this.setData({ showUnbindConfirm: false, unbindClosing: false })
    }, 220)
  },

  // 解除绑定：只删设备记录，不动照片
  async confirmUnbind() {
    if (!this.data.device || this._unbinding) {
      return
    }
    this._unbinding = true
    try {
      await api.deleteDevice(this.data.id)
    } catch (error) {
      this._unbinding = false
      return // 失败已由接口层统一提示，确认弹窗保留供重试
    }
    this.hideUnbindConfirm()
    this.afterRemoved()
  },

  // 删除设备（仅所有者）：两级确认 → 清「我的上传」记录 → 删该设备全部云端图片 → 恢复内置图片 → 删设备记录
  showDeleteConfirm() {
    if (this.data.isOwner) {
      this.setData({ showDeleteConfirm: true, deleteClosing: false })
    }
  },

  hideDeleteConfirm() {
    if (this.data.deleteClosing) {
      return
    }
    this.setData({ deleteClosing: true })
    setTimeout(() => {
      this.setData({ showDeleteConfirm: false, deleteClosing: false })
    }, 220)
  },

  openDeleteStep2() {
    this.setData({ showDeleteConfirm: false, deleteClosing: false, showDeleteConfirm2: true, deleteClosing2: false })
  },

  hideDeleteConfirm2() {
    if (this.data.deleteClosing2) {
      return
    }
    this.setData({ deleteClosing2: true })
    setTimeout(() => {
      this.setData({ showDeleteConfirm2: false, deleteClosing2: false })
    }, 220)
  },

  // 清掉这台设备的照片（删除设备与一键清空共用）：① 老服务清相册记录 → ② IoT 删全部云端 bin → ③ IoT 恢复内置图片。
  // scene 交给 restore-builtin（2026-11-10）：一键清空传 DELETE_ALL_PHOTOS，删除设备不传。
  // 返回 true 表示可以继续，此时 loading 还开着、由调用方关；返回 false 表示已停下（提示已给出、loading 已关）。
  async wipePhotos(tag, loadingTitle, scene) {
    const deviceNo = this.deviceNo()
    // ① 老服务清这台设备的相册记录（含级联删投屏记录，同蓝牙版一键清空的后端那一步）；失败已由接口层提示
    try {
      await api.clearUserProductImg(this.data.id)
    } catch (error) {
      return false
    }
    // ② IoT 删该设备全部云端 bin（V1.4 更新说明九 all=true；设备离线照删，有 TF 卡时服务端顺带清 TF 里的云端图）
    wx.showLoading({ title: loadingTitle, mask: true })
    try {
      const res = await iotApi.deletePhotos({ deviceNo, all: true }, { showError: false })
      console.log(`${tag} 云端图片删除返回`, JSON.stringify(res))
    } catch (error) {
      wx.hideLoading()
      console.warn(`${tag} 云端图片删除失败`, error && error.code, error && error.message)
      toast.warn({ title: `云端照片删除失败：${String((error && error.message) || '请稍后重试').replace(/^接口\(IoT\)-/, '')}`, icon: 'none' })
      return false
    }
    // ③ IoT 恢复设备内置图片（2026-11-06）：renderMode 取产品配置（同投屏，取不到不传）。
    //    返回 data.status 只有 SENT（已下发）/ SKIPPED（离线、关机、休眠、本地模式、升级中、下发失败等没下发），都继续、不重试。
    //    出错只有 401（登录失效，接口层已引导重登）和 403（无权限：设备已删，顺序有问题）停下；4000 / 5000 / 网络等其余错误照常继续。
    try {
      const renderMode = await api.resolveRenderMode(this.data.device)
      const payload = { deviceNo, renderMode }
      if (scene) {
        payload.scene = scene
      }
      const res = await iotApi.restoreBuiltin(payload, { showError: false })
      console.log(`${tag} 恢复内置图片返回`, res && res.status, JSON.stringify(res))
    } catch (error) {
      const code = error && error.code
      console.warn(`${tag} 恢复内置图片失败`, code, error && error.message)
      if (code === 401 || code === 403) {
        wx.hideLoading()
        if (code === 403) {
          toast.warn({ title: `恢复内置图片失败：${String((error && error.message) || '无该设备操作权限').replace(/^接口\(IoT\)-/, '')}`, icon: 'none' })
        }
        return false
      }
    }
    return true
  },

  async confirmDeleteDevice() {
    if (!this.data.device || this._deleting) {
      return
    }
    this._deleting = true
    // ①②③ 清照片（记录 + 云端 + 恢复内置图片）
    if (!(await this.wipePhotos('[WiFi删除设备]', '删除中'))) {
      this._deleting = false
      return
    }
    // ④ 删设备记录
    try {
      await api.deleteDevice(this.data.id)
    } catch (error) {
      this._deleting = false
      return
    } finally {
      wx.hideLoading()
    }
    this.setData({ showDeleteConfirm2: false })
    toast.show({ title: '电子纸设备已删除', icon: 'none' })
    this.afterRemoved()
  },

  // ── 一键清空（2026-11-09，仅所有者）：两级确认同蓝牙版 → 清照片（同删除设备前三步），设备记录保留 ──────────
  clearCopies() {
    if (this.data.device && this.data.isOwner) {
      this.setData({ showClearConfirm: true, clearClosing: false })
    }
  },

  hideClearConfirm() {
    if (this.data.clearClosing) {
      return
    }
    this.setData({ clearClosing: true })
    setTimeout(() => {
      this.setData({ showClearConfirm: false, clearClosing: false })
    }, 220)
  },

  openClearStep2() {
    this.setData({ showClearConfirm: false, clearClosing: false, showClearConfirm2: true, clearClosing2: false })
  },

  hideClearConfirm2() {
    if (this.data.clearClosing2) {
      return
    }
    this.setData({ clearClosing2: true })
    setTimeout(() => {
      this.setData({ showClearConfirm2: false, clearClosing2: false })
    }, 220)
  },

  async confirmClearCopies() {
    if (!this.data.device || !this.data.isOwner || this._clearing) {
      return
    }
    this._clearing = true
    const ok = await this.wipePhotos('[WiFi一键清空]', '清空中', iotApi.RESTORE_SCENE_DELETE_ALL_PHOTOS)
    this._clearing = false
    if (!ok) {
      return // 已提示；确认弹窗保留供重试
    }
    wx.hideLoading()
    this.hideClearConfirm2()
    toast.show({ title: '已清空', icon: 'none' })
    // 照片删了，服务端会把轮播里对应的图移掉：重查一次轮播标记
    this.refreshSlideshow()
  }
}, { startProjection: 'projection', chooseCamera: 'pick', chooseAlbum: 'pick', chooseGallery: 'pick' })))
