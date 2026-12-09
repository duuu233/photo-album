// 图片详情（设计稿：assets/ai/UI页面/图片详情-{未收藏,已收藏}.png）
//
// 投屏走**统一投屏链路**，与 AI 对话页完全一致（需求原文「投屏交互与 AI 对话模块一致」）：
//   点投屏一律弹已绑定设备列表（2026-11-06 起，原「已连上蓝牙设备就直接进投屏」取消；行上带连接状态），
//   选完按「投屏」**先连上**再往下走（2026-09-21 起；原来这里不碰 BLE、交给预览页后台预热，预热没连完就会报「未连接」）。
//   之后把图片下载成本地临时文件、包装成与手选照片同形态的 `pendingProjection` 写 Storage，
//   再进 preview 页；result 页照旧重新确认设备身份。见 docs/architecture/image-projection-pipeline.md。
//
// 2026-08-12：图片数据与收藏关系由 mock 切到真实后端
// （`GET /Client/Product/getProductImgDetail`、`POST /Client/Product/setImgCollected`，
//  详见 utils/gallery-api.js）。详情是**唯一**能直接读到收藏态的接口（`isAlreadyCollected`），
//  列表那边只能靠收藏列表在端上标记。
const fold = require('../../../utils/fold-adapt')
const tapGuard = require('../../../utils/tap-guard')
const galleryApi = require('../../../utils/gallery-api')
const activeDevice = require('../../../utils/active-device')
const lowBattery = require('../../../utils/low-battery')
const api = require('../../../utils/api')
const toast = require('../../../utils/toast')
const downloadError = require('../../../utils/download-error')
const broadcastMatch = require('../../../utils/broadcast-match')
const wifiStatus = require('../../../utils/wifi-status')
const pickerDevices = require('../../../utils/picker-devices')

const app = getApp()

// 导航栏高度的兜底值，与 page-nav 组件自己的默认值一致（含状态栏，px）。
// 真值由它的 measure 事件回抛；测量到之前先用这个，免得首帧闪一条断层。
const NAV_HEIGHT_DEFAULT = 64

Page(fold.adapt(tapGuard.wrap({
  data: {
    // sizes 不再进页面数据：「适用设备尺寸」区块 2026-08-12 已按产品要求去掉
    //（接口/mock 仍下发该字段，只是端上不渲染，见 detail.wxml 里的注释）。
    photo: {
      id: '',
      title: '',
      desc: '',
      url: '',
      favorited: false
    },
    // 图片框 = 导航栏下沿 ~ 白卡上沿，aspectFit 等比缩进、上下左右居中（2026-12-09 第六轮，不裁不拉伸）。
    //   heroThumb  列表页交过来的缩略图（已在手机上），原图到之前先铺它，上面压一个转圈；
    //   heroLoaded 原图加载完，缩略图层撤掉；heroFailed 原图加载失败（保留缩略图，改失败提示）。
    heroThumb: '',
    heroLoaded: false,
    heroFailed: false,
    // 实测导航栏高度（含状态栏，px），由 page-nav 的 measure 事件回抛。
    // 大图从屏幕顶端起算、滚动区从导航栏下沿起算，.detail-spacer 要拿它抹平这段差值
    //（这个值以 `--nav-h` 写到根容器上，.detail-spacer 的高度 = --hero-h − --nav-h）。
    // 默认值取 page-nav 自己的兜底 64，测量到之前也不会先闪一条断层。
    navHeight: NAV_HEIGHT_DEFAULT,
    projecting: false,
    // 选中态在 device-picker-sheet 组件内部持有（2026-08-13 需求 3 起不再默认选中）
    devicePicker: {
      show: false,
      loading: false,
      devices: []
    }
  },

  onLoad(query) {
    this.photoId = (query && query.id) || ''
    // 列表 / 收藏页交过来的缩略图（galleryApi.rememberPreview），原图到之前先铺它
    const preview = galleryApi.previewOf(this.photoId)
    if (preview && preview.thumbUrl) {
      this.setData({ heroThumb: preview.thumbUrl })
    }
    this.loadDetail()
  },

  async loadDetail() {
    if (!this.photoId) {
      toast.show('图片不存在')
      setTimeout(() => wx.navigateBack(), 1200)
      return
    }
    try {
      const photo = await galleryApi.getPhotoDetail(this.photoId)
      this.setData({ photo })
      // 直接打开（没有列表交来的缩略图）：用详情给的缩略图先铺
      if (!this.data.heroThumb && photo.thumbUrl) {
        this.setData({ heroThumb: photo.thumbUrl })
      }
    } catch (error) {
      toast.show((error && error.message) || '图片加载失败')
      setTimeout(() => wx.navigateBack(), 1200)
    }
  },

  // 导航栏实测高度回抛（见 .detail-spacer 的注释）：大图与滚动区起点差一个导航高度，
  // 不减掉的话白卡会整体下沉，图片下沿与白卡之间露出一条空白断层。
  onNavMeasure(event) {
    const navHeight = Number((event && event.detail && event.detail.navHeight) || 0)
    if (navHeight > 0 && navHeight !== this.data.navHeight) {
      this.setData({ navHeight })
    }
  },

  // 原图加载完成：撤掉缩略图层（aspectFit 自己按比例缩进框里，不用量尺寸）
  onHeroLoad() {
    if (!this.data.heroLoaded) {
      this.setData({ heroLoaded: true })
    }
  },

  // 原图加载失败：保留缩略图（有的话），角标改成失败提示；投屏时会重新下载原图、失败另有提示
  onHeroError() {
    this.setData({ heroFailed: true })
  },

  // 点图片看大图（2026-12-09）：系统全屏预览，自带双指缩放、长按菜单。
  // 图片框垫在透明滚动层下面、自己收不到点击，点击挂在与它重合的 .detail-spacer 上（见 detail.wxml）。
  // 默认看原图；详情还没回来、或原图加载失败时退回已在手机上的缩略图，两样都没有就不响应。
  onPreviewHero() {
    const { photo, heroThumb, heroFailed } = this.data
    const url = heroFailed ? heroThumb || photo.url : photo.url || heroThumb
    if (!url) {
      return
    }
    wx.previewImage({ urls: [url], current: url })
  },

  async onToggleFavorite() {
    if (!app.requireLogin()) {
      return
    }
    // 同步闸：连点会让本地态与服务端来回打架
    if (this._toggling) {
      return
    }
    this._toggling = true
    try {
      const favorited = await galleryApi.toggleFavorite(
        this.data.photo.id,
        this.data.photo.favorited
      )
      this.setData({ 'photo.favorited': favorited })
      toast.show(favorited ? '已收藏' : '已取消收藏')
    } catch (error) {
      toast.warn('操作失败，请重试')
    } finally {
      this._toggling = false
    }
  },

  // ==================== 投屏 ====================

  async onProject() {
    if (this.data.projecting || this._projecting) {
      return
    }
    if (!this.data.photo.url) {
      return
    }
    if (!app.requireLogin()) {
      return
    }

    // 一律弹已绑定设备列表（2026-11-06：取消「已连上蓝牙设备就直接进投屏」，口径同 AI 对话页）。
    // 不预置选中项（2026-08-13 需求 3）：投屏是往设备写图，端上替用户选好、他顺手一点就投到了别的设备上。
    this.setData({
      devicePicker: { show: true, loading: true, devices: [] }
    })
    try {
      const bound = await api.getDevices()
      if (!bound.length) {
        this.setData({ 'devicePicker.show': false })
        toast.show('暂无已绑定电子纸设备，请先绑定电子纸设备')
        return
      }
      // 行上带连接状态（2026-11-06，见 utils/picker-devices.js）：所有已绑定设备都列出，
      // WiFi 版在线 / 离线等、蓝牙版已连接 / 未连接；不可投的 WiFi 版选了由 connectForProjection 提示
      const rows = await pickerDevices.buildPickerDevices(bound, {
        isWifi: item => broadcastMatch.isWifiDevice(item),
        findConnectedDeviceId: item => activeDevice.findConnectedDeviceId(item)
      })
      this.setData({
        devicePicker: { show: true, loading: false, devices: rows }
      })
    } catch (error) {
      this.setData({ 'devicePicker.show': false })
    }
  },

  // 弹层里按下「投屏」才真正开投（选中只是选中，见 device-picker-sheet）
  onDevicePickerConfirm(event) {
    const device = event.detail && event.detail.device
    this.setData({ 'devicePicker.show': false })
    if (device) {
      return this.startProjection(device)
    }
  },

  closeDevicePicker() {
    this.setData({ 'devicePicker.show': false })
  },

  async startProjection(device) {
    // 先占住重入闸再弹提醒：低电量弹窗期间这一按钮保持「投屏中」态，点不出第二次投屏。
    this._projecting = true
    this.setData({ projecting: true })
    // 「连接并投屏」要**真的先连上**再进预览（2026-09-21 报障：选完设备点「连接并投屏」，进了
    // 预览页一点「开始投屏」还是提示未连接）。弹层里的设备来自后端列表，记录里**没有本机的
    // BLE 句柄**（deviceId），原来只把它原样塞进 pendingProjection、指望预览页后台预热去连；
    // 预热没连完、或静默失败，预览页就拿着一台 deviceId 为空的设备报「未连接」。
    // 现在与「我的相册」「投屏管理」的再次投屏同一口径：先 ensureConnectedForAction（带「连接电子纸
    // 设备中」loading、连不上如实提示、连上后顺带做低电量提醒），带着连上后的身份进预览。App 端
    // 官方图库本来就是先连再进预览。
    const target = await this.connectForProjection(device)
    if (!target) {
      this._projecting = false
      this.setData({ projecting: false })
      return
    }
    wx.showLoading({ title: '准备投屏', mask: true })

    let tempFilePath
    try {
      tempFilePath = await this.downloadPhoto(this.data.photo.url)
    } catch (error) {
      wx.hideLoading()
      this._projecting = false
      this.setData({ projecting: false })
      toast.warn((error && error.message) || '图片下载失败')
      return
    }

    wx.hideLoading()
    this._projecting = false
    this.setData({ projecting: false })

    // 与手选照片同形态：preview 页按设备比例做非破坏性构图，result 页重新确认设备身份再出帧
    wx.setStorageSync('pendingProjection', {
      device: target,
      images: [
        {
          tempFilePath,
          name: this.data.photo.title || '官方图库',
          sizeMb: 2.5
        }
      ]
    })
    wx.navigateTo({ url: '/subpackages/projection/preview/preview' })
  },

  // 投屏前把设备连上，返回带本机 BLE 句柄的设备；连不上返回 null（提示已由 ensureConnectedForAction 弹出）。
  //   · 已有活动会话：直接认领（后端记录不带 deviceId 也能按完整设备 ID 交叉匹配到），低电量照旧提醒一次；
  //   · 没有：ensureConnectedForAction 扫描连接（它自己会做低电量提醒，这里不再重复弹）。
  //   · WiFi 版（2026-10-27）：不连蓝牙，确认云端在线（明确离线提示并返回 null，查不到放行由投屏接口裁决），
  //     带 isWifi 进预览，预览页导出后去 WiFi 投屏结果页。
  async connectForProjection(device) {
    if (broadcastMatch.isWifiDevice(device)) {
      return (await wifiStatus.ensureOnline(device)) ? Object.assign({}, device, { isWifi: true }) : null
    }
    let deviceId = activeDevice.findConnectedDeviceId(device)
    if (deviceId) {
      await lowBattery.warnIfLow(deviceId, { device })
    } else {
      deviceId = await activeDevice.ensureConnectedForAction(device)
      if (!deviceId) {
        return null
      }
    }
    return activeDevice.applyConnectedIdentity(device, deviceId)
  },

  downloadPhoto(url) {
    return new Promise((resolve, reject) => {
      if (!url) {
        reject(new Error('图片地址为空'))
        return
      }
      wx.downloadFile({
        url,
        success: (res) => {
          if (res.statusCode === 200 && res.tempFilePath) {
            resolve(res.tempFilePath)
          } else if (res.statusCode === 403 || res.statusCode === 404) {
            reject(new Error('图片已下架或无访问权限'))
          } else {
            reject(new Error(`图片下载失败（HTTP ${res.statusCode}）`))
          }
        },
        // 原来直接抛 errMsg，超时时用户看到的是「downloadFile:fail timeout」（2026-09-21 改中文）
        fail: (err) => {
          console.warn('[官方图库] 图片下载失败：', err)
          reject(new Error(downloadError.describeDownloadFail(err, '图片')))
        }
      })
    })
  },

  // 弹层内部点击阻止冒泡到遮罩（项目惯例）
  noop() {}
}, { onProject: 'projection', onDevicePickerConfirm: 'projection', onPreviewHero: 'preview' })))
