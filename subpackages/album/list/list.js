// 「我的相册」（2026-08-04 由原「设备照片」+「投屏管理」两个模块合并而来）。
//
// 口径：
//   · 列表 = **投屏成功**的记录（getProjectionRecords + deviceUploadState=1），按电子纸设备分类
//     （设备下拉即分类器），展示的缩略图就是当次投屏的那张，与设备上的画面一致；
//   · 沿用原「设备照片」页的整套 UI（网格 + 全选 + 底部三枚圆钮）；
//   · 底部第一枚由原「刷新屏幕」改为投屏记录页的「再次投屏」：单选=再投这一张（可在预览页重新构图），
//     多选/全选=按批量传输走同一条链路（一次最多 utils/upload-limit 张）；
//   · 底部第二枚是删除：先删设备槽位(0x12)，再删来源投屏记录，删完不会「还在列表里」。
//     两半**互不阻断**（2026-08-20）：设备指令失败照样删记录，记录接口失败也不回滚设备，
//     最后把两边结果合并成一条提示。
//     **唯一例外：设备繁忙(0x0B)**（2026-08-24，接口/协议文档口径）——只提示「设备繁忙」并
//     整批中止，**任何数据都不删**（设备侧没删、后端记录也不删、列表不刷新、选中态保留）。
//     繁忙代表指令被设备**主动拒绝、根本没执行**（规格书 v1.5 §6.6.1），稍后重试即可成功，
//     不该像其它真失败那样先把记录删掉留一张幽灵图。
//
// ⚠️ 本页**不再调用任何「我的图库」接口**（2026-08-17 清理）：数据来源只剩两个——
//    设备列表 getDevices（铺设备下拉）与投屏成功记录 getProjectionRecords（铺网格）。
//    · 删除索引的唯一来源是**这条投屏记录自己的 imgIndex**（2026-08-10 改；原先绕一层
//      uProductImgId 关联图库照片、只认图库列表的 imgIndex，图库列表不回该字段时整批删不掉）。
//      列表本就是投屏记录铺的，记录里的 imgIndex 正是投屏成功时 editUserProductImgRecord 写进去的那份。
//      取到后直接交给 deviceBle.deleteImage 转成协议规定的 12 字节 IMG_INDEX_MASK 并发送 0x12。
//      不按列表顺序推算，也不在设备报错后改走其它槽位。
//    · 再次投屏的图直接用记录自己的 img：2026-07-22 起 setUserProductUpload 传的就是**原图**
//      （只按设备长边等比缩、不改比例），记录图与图库图本就是同一次上传的同一张，
//      绕图库那一跳（旧 findPhotoOfRecord）没有任何收益，只多一个会拖垮首屏的请求。
//    · 唯一保留的「清空」相关行为是提醒：进页面/切设备时查 getUserProductClearImg，
//      设备在别处被一键清空过就弹框提示重新上传（见 checkDeviceClearStatus）——它是
//      UserProduct 侧的状态查询，不属于图库列表链路。
//
// WiFi 版设备（2026-10-27，docs/wifi/XT相框通讯协议_V1.4_更新说明.md 第九节）：没有蓝牙、没有槽位 imgIndex，
//    删除与再次投屏都不连蓝牙，按照片所属设备的类型分开走（见 deleteWifiPhotos / doRetryProjection）：
//    · 删除 = 先删老服务相册记录，再把删掉的那些记录的 imgBle 交给 IoT POST /api/device/photo/delete 删云端 bin；
//      同时带 nextImageUrl（相册里剩下的第一张），删到的若正是屏上那张，服务端自动换图；
//      服务端靠设备下载记录反推当前图，反推不到就不切图（2026-10-27 追加内容第三节），所以确认弹窗多一句
//      「删除后相框可能需手动切换才会更新」，没自动切图时提示「若相框未更新，请手动切换或重新设置轮播」；
//    · 全删（2026-11-10）：这台设备的照片一张不剩（已加载的全选、没有下一页）且记录与云端都删成功后，
//      再调 IoT POST /api/device/restore-builtin（scene=DELETE_ALL_PHOTOS）让相框回到内置图片；它失败不影响删除结果；
//    · 再次投屏 = 确认在线后进预览页，导出后去 WiFi 投屏结果页（会写一条新的相册记录）。
//
// ⚠️ 多手机共用一台设备（2026-08-10 下午补）：另一部手机删过图后，本机列表里那条记录还在，
//    它的槽位在设备上已经空了。此时**删除必须照样能删掉**——设备侧按真实 IMG_MASK 过滤后再发
//    0x12，空槽位跳过、槽位上换了别的图也照删，后端记录一律删掉。详见 confirmDeleteSelected 第 3 步。
const api = require('../../../utils/api')
const tapGuard = require('../../../utils/tap-guard')
const media = require('../../../utils/media')
const system = require('../../../utils/system')
const deviceBle = require('../../../utils/device-ble')
const deviceInfo = require('../../../utils/device-info')
const protocol = require('../../../utils/frame-protocol')
const activeDevice = require('../../../utils/active-device')
const uploadLimit = require('../../../utils/upload-limit')
const toast = require('../../../utils/toast')
const fold = require('../../../utils/fold-adapt')
const broadcastMatch = require('../../../utils/broadcast-match')
const iotApi = require('../../../utils/iot-api')
const wifiStatus = require('../../../utils/wifi-status')

const app = getApp()

// 筛选项完全按设备接口动态生成、以后端设备ID为值（见 buildDeviceFiltersFromDevices），不再有「全部」
const DEFAULT_FILTERS = []
// 投屏记录接口是否带 deviceId 及原因的控制台标记（2026-11-03，测试核对用；WiFi 轮播设置选图同款）
const RECORDS_LOG_TAG = '★★★【我的上传·deviceId】'
// 投屏记录每页条数（2026-11-03）：3 列 × 7 行，触底加载下一页（onReachBottom → loadMoreRecords）。
// 只管本页；WiFi 轮播设置选图仍一次取 100 条，不跟着改。
const RECORDS_PAGE_SIZE = 21
// 切后台回来沿用已加载的照片（2026-11-03）：后台待得不超过这么久就不重新请求；超过则静默刷新（不清网格、不转圈）
const BACKGROUND_CACHE_MS = 10 * 60 * 1000
// 本页 onHide 与 App onAppHide 相差不超过这么久，才算「本页在前台时切了后台」（两者先后顺序不作假设）
const APP_HIDE_TOLERANCE_MS = 1500
const DEVICE_NAMES = ['房间相册', '客厅相框', '书房相框']
const THUMB_TYPES = [
  'tree',
  'kite',
  'dogs',
  'portrait',
  'flower',
  'mountain',
  'field',
  'beach',
  'meadow',
  'cat',
  'puppy',
  'paw',
  'daisy',
  'sea',
  'sunset'
]

// 统一设备名（修正历史命名差异），缺省时按下标循环取占位名
function normalizeDeviceName(name, index) {
  if (name === '客厅相册') return '客厅相框'
  if (name === '书房厅相册') return '书房相框'
  return name || DEVICE_NAMES[index % DEVICE_NAMES.length]
}

// 后端记录的设备槽位索引(imgIndex, String) → 0~95 的 bit 位；无索引/非法值统一返回 -1。
// ⚠️ 0 是合法槽位（相框第一个位置），所以只能判 undefined/null/''，绝不能写 if (!imgIndex)——
// 否则第一个位置上的照片永远删不掉、刷不到。见 docs/decisions/image-slot-index.md 的问题 E。
function parseImgIndex(value) {
  if (value === undefined || value === null || value === '') {
    return -1
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    return -1
  }
  const normalized = typeof value === 'string' ? value.trim() : value
  if (normalized === '') {
    return -1
  }
  const index = Number(normalized)
  return Number.isInteger(index) && index >= 0 && index < 96 ? index : -1
}

// 删除请求日志（2026-11-06）：api / iotApi 删除接口逐条回调「接口【名称】方法 路径 参数」与「→ 返回 / → 失败」，
// 这里加上页面前缀打进 console——控制台能看到，开发版 / 体验版的联调日志浮窗也会收进去（debug-log 包装了 console）。
function deleteLog(tag) {
  return text => console.log(tag, text)
}

// 投屏成功记录 → 网格瓦片。id 取记录 id(upirId)：选中/删除/再次投屏都按它走。
function buildRecordTile(record, index) {
  return {
    id: String(record.id),
    // 缩略图与投屏画面同源：优先后端缩略图字段，旧数据回退整图（api 层已归一化）
    imgThumb: record.imgThumb || record.thumbUrl || '',
    deviceName: record.deviceName || '',
    createdAt: record.createdAt || '',
    thumbType: THUMB_TYPES[index % THUMB_TYPES.length]
  }
}

// 默认选中偏好：当下**连接中**的那台设备。
// 用户在首页/设备列表/设备详情连过设备、BLE 会话还活着时，进「我的相册」就该直接落在那台上——
// 本页的再次投屏/删除都要连设备，默认分类到已连接的那台，用户不必先在下拉里找一遍。
// 与投屏管理页 records.js 的 `filters.find(item => item.connected)` 完全同口径
//（2026-08-04 合并「设备照片」+「投屏管理」时只搬过来了设备照片页的默认规则，这条跟着丢了）。
//
// 连接态一律**现算**：设备接口不返回它，只能按当下真实 BLE 会话判定（deviceId 直连 +
// 设备ID×广播ID 序列号交叉匹配，见 utils/active-device.findConnectedDeviceId）。
// 单连接下最多只有一台命中；真出现多台就取设备接口顺序里第一台。
function firstConnectedFilterValue(filters, devices) {
  const hit = (devices || []).find(device => activeDevice.findConnectedDeviceId(device))
  // 筛选项按 userProductId(兜底 id) 建，取值口径必须与 buildDeviceFiltersFromDevices 一致；
  // 再限定「仍在筛选项里」——取不到设备ID 的设备根本不成项，默认值不能落到下拉里没有的设备上。
  const value = hit ? String(hit.userProductId || hit.id || '') : ''
  return value && filters.some(item => item.value === value) ? value : ''
}

// 由设备接口(getDevices)列表生成筛选项(按后端设备ID userProductId 去重)。图库为空但用户有设备时用它——
// 导航栏设备下拉是设备展示载体，只要设备接口有数据就该显示设备并默认选中第一台。
// value=userProductId(兜底 id)即后端查询参数本身(见 checkDeviceClearStatus)；label 仅作展示。
function buildDeviceFiltersFromDevices(devices) {
  const filters = []

  ;(devices || []).forEach((device, index) => {
    const value = String(device.userProductId || device.id || '')
    if (value && !filters.some(item => item.value === value)) {
      filters.push({
        label: normalizeDeviceName(device.name, index),
        serialTail: serialTail(device),
        value
      })
    }
  })

  return filters
}

// 设备序列号(deviceNo/productDeviceId, AA:BB:…:FF)去分隔符后的尾 4 位(如 D428)，供同名设备下拉消歧
function serialTail(device) {
  const serial = String((device && (device.deviceNo || device.productDeviceId)) || '')
    .replace(/[:\-\s]/g, '')
  return serial ? serial.slice(-4) : ''
}

// 同名设备消歧：筛选值已按设备ID区分，但下拉里两个一样的名字用户无法分辨，
// 重名时给 label 补序列号尾 4 位(取不到序列号则按出现次序补 (2)/(3))。
// 设备名只用于展示，不参与任何匹配/合并——照片归属一律按设备ID。
function disambiguateFilterLabels(filters) {
  const counts = {}
  filters.forEach(item => {
    counts[item.label] = (counts[item.label] || 0) + 1
  })
  const seen = {}
  return filters.map(item => {
    const label = item.label
    seen[label] = (seen[label] || 0) + 1
    if (counts[label] < 2) {
      return { label, value: item.value }
    }
    const suffix = item.serialTail || String(seen[label])
    return { label: `${label}(${suffix})`, value: item.value }
  })
}

// 已选照片 id 列表 / 计数：selectedMap 用数据路径更新后（toggleSelect），取消选中的键
// 值为 false 而非被删除，所以取值与计数都必须按「值为真」过滤，不能直接 Object.keys().length
function selectedIds(map) {
  const source = map || {}
  return Object.keys(source).filter(id => source[id])
}

function countSelected(map) {
  return selectedIds(map).length
}

// 折叠屏/分屏适配：Page 配置外面包一层 fold.adapt（方案见 utils/fold-adapt.js 与
// styles/fold-adapt.wxss）。只叠加「形态变化后重测状态栏/安全区」等钩子，页面原有配置一字不改。
Page(fold.adapt(tapGuard.wrap({
  data: {
    statusBarHeight: 20,
    safeBottom: 0,
    filters: DEFAULT_FILTERS,
    // currentFilter 存后端设备ID(筛选/查询用)，currentFilterLabel 存展示名(筛选按钮文案用)
    currentFilter: '',
    currentFilterLabel: '',
    showFilterMenu: false,
    filterLoading: false,
    // records 不进 data：模板只渲染 filteredPhotos，全量记录列表纯 JS 使用（见 this.records）。
    // 100 条时全字段列表一起 setData 序列化可达上百 KB，已逼近 setData 性能红线。
    // filteredPhotos = 当前设备的「投屏成功记录」瓦片（见 buildRecordTile）。
    unconfirmedDeletes: {}, // 最近一次删除没收到结果的记录，只用于显示，不改变选择和计数。
    filteredPhotos: [],
    selectedMap: {},
    selectedCount: 0,
    totalCount: 0,
    showDeleteConfirm: false,
    deleteClosing: false, // 删除确认弹窗是否正在播放退场动画
    deleteWifi: false, // 待删照片属于 WiFi 版设备：确认弹窗多一句「可能需手动切换」
    loading: true, // 首屏接口返回前为 true，避免空态先闪一下
    loadError: false, // 接口失败标记：走「加载失败+重新加载」空态，不再伪装成「暂无照片」
    pageSize: RECORDS_PAGE_SIZE, // 模板用：只有一页时不显示「没有更多了」
    hasMore: false, // 还有下一页（按 RECORDS_PAGE_SIZE 分页，触底加载）
    loadingMore: false,
    moreError: false // 下一页失败：底部显示「加载失败，点击重试」，已加载的照片保留
  },

  onLoad() {
    this.setSystemMetrics()
    // 记下小程序切后台的时刻：页面 onHide 分不清「切后台」和「进下一级页面」，靠 App 级的 onAppHide 区分（见 onShow）
    this.appHideHandler = () => {
      this.appHiddenAt = Date.now()
    }
    if (wx.onAppHide) {
      wx.onAppHide(this.appHideHandler)
    }
  },

  // 显示时按来源决定要不要重新拉（2026-11-03 改缓存；原来每次 onShow 都清空网格重拉，切出去再回来必闪「加载中」、已选也被清）：
  //   · 首次进页 / 还没成功加载过 → 正常加载（转圈）；首屏还在请求中就不重复发；
  //   · 本页在前台时切后台、又回来（含选图等系统界面回来），且不超过 BACKGROUND_CACHE_MS → 沿用已加载的照片、已选与翻页，不发请求；
  //   · 从下一级页面返回（再次投屏、预览等，可能多了新记录；哪怕在下一级页面切过后台）或后台待太久 → 静默刷新：
  //     不清网格、不转圈，回包后整表替换。
  onShow() {
    const pageHiddenAt = this.pageHiddenAt || 0
    const appHiddenAt = this.appHiddenAt || 0
    this.pageHiddenAt = 0
    this.appHiddenAt = 0
    if (!this.hasLoaded) {
      if (this.loadStarted && this.data.loading) {
        return
      }
      this.loadPhotos()
      return
    }
    const fromBackground = !!(pageHiddenAt && appHiddenAt && Math.abs(appHiddenAt - pageHiddenAt) <= APP_HIDE_TOLERANCE_MS)
    if (fromBackground && Date.now() - pageHiddenAt < BACKGROUND_CACHE_MS) {
      console.log('[我的上传] 切后台回来，沿用已加载的照片，不重新请求')
      return
    }
    console.log(`[我的上传] ${fromBackground ? '后台待得较久' : '从其它页面返回'}，静默刷新`)
    this.loadPhotos({ silent: true })
  },

  onHide() {
    this.pageHiddenAt = Date.now()
  },

  onReachBottom() {
    return this.loadMoreRecords()
  },

  onUnload() {
    // 页面销毁后作废在途请求，避免慢接口回包继续向已卸载页面 setData
    this.recordSeq = (this.recordSeq || 0) + 1
    if (wx.offAppHide && this.appHideHandler) {
      wx.offAppHide(this.appHideHandler)
    }
  },

  // 失败态「重新加载」：先回到 loading 转圈（即时反馈），再走一遍正常加载
  retryLoad() {
    this.setData({ loading: true, loadError: false })
    this.loadPhotos()
  },

  setSystemMetrics() {
    this.setData(system.getLayoutMetrics())
  },

  // 加载页面基础数据：只有设备列表（铺下拉分类 + 供删除/再次投屏定位目标设备）。
  // 网格本身的数据是「当前设备的投屏成功记录」，由 applyFilter → loadRecords 取。
  // 2026-08-17 起这里不再并行拉图库列表：它只喂过「默认设备③」和「再次投屏取原图」两处，
  // 两处都已改掉，留着等于让一个用不上的接口有权把整页打成「加载失败」。
  // silent（静默刷新，见 onShow）：不清网格、不转圈；设备接口失败时保留现有内容，不切到「加载失败」。
  async loadPhotos(options = {}) {
    const silent = !!options.silent
    this.loadStarted = true
    // 首屏渲染即 loading=true，等接口返回再决定展示照片网格还是空态，避免空态先闪一下
    let devices
    try {
      devices = await api.getDevices()
    } catch (error) {
      if (silent) {
        console.warn('[我的上传] 静默刷新：设备列表获取失败，保留当前内容', error && error.message)
        return
      }
      // 接口失败时 api 层已 toast 提示；标记 loadError 展示「加载失败+重新加载」——
      // 落到「暂无照片」空态会让用户误以为数据被清空了，且除退出重进外没有任何重试手段
      this.setData({ loading: false, loadError: true })
      return
    }
    // 设备列表存实例上（不参与渲染）：删除/再次投屏按记录的 userProductId 回它找目标设备，
    // 没有筛选值时也靠它取第一台的 userProductId 查一键清除状态(firstDeviceUserProductId)
    this.devices = devices

    // 筛选项(导航栏设备下拉是设备展示载体)：完全以「设备接口全量绑定设备」为准，返回几台展示几台——
    // 含刚绑定、还没有照片的设备；按设备ID(userProductId)去重，设备改名后老记录按 ID 仍归到改名后的设备项下。
    // (2026-07-30)已删「照片里带的设备ID、但设备列表里没有的(已解绑设备老照片)并入下拉」的兜底：
    // 这类照片不再单独成筛选项，也不会出现在任何设备的筛选结果里。
    const filters = this.buildLatestDeviceFilters(devices)
    const currentFilter = this.pickDefaultFilter(filters, devices)

    // 静默刷新且还是同一台设备：只更新下拉选项，记录静默重拉（保留已选与翻页）；
    // 当前设备没了（被解绑）才按正常流程切到新默认设备
    if (silent && currentFilter === this.data.currentFilter) {
      this.setData({ filters })
      this.applyFilter(currentFilter, false, { silent: true })
      return
    }

    this.setData({
      filters,
      // totalCount 不在这里算：它要跟着「当前设备」走，由 loadRecords 统一维护（见其注释）
      currentFilter,
      selectedMap: {},
      selectedCount: 0,
      showDeleteConfirm: false,
      filterLoading: false,
      loadError: false
      // loading 保持 true 到记录回包（loadRecords）：先出空态再补数据会闪一下
    })
    this.applyFilter(currentFilter)
  },

  // 切换设备分类：清空已选 → 查一键清除状态 → 重新拉这台设备的投屏成功记录。
  // filter 就是后端设备ID(userProductId)，直接作为记录接口的查询参数，由后端按设备过滤——
  // 与投屏管理页同一口径，不在端上按记录字段猜归属（记录不一定回 userProductId）。
  // options.silent：静默刷新同一台设备（见 onShow），不动下拉展开状态与已选，记录不清网格重拉。
  applyFilter(filter, keepFilterMenuOpen = false, options = {}) {
    const silent = !!options.silent
    const active = (this.data.filters || []).find(item => item.value === filter)

    const patch = {
      currentFilter: filter,
      currentFilterLabel: active ? active.label : ''
    }
    if (!silent) {
      Object.assign(patch, {
        showFilterMenu: keepFilterMenuOpen,
        selectedMap: {},
        selectedCount: 0
      })
    }
    this.setData(patch)

    // 进入页面/每次切换设备都查一次该设备的一键清除状态（applyFilter 是两条路径的公共汇合点）
    this.checkDeviceClearStatus(filter)
    this.loadRecords(filter, { silent })
  },

  // 拉「当前设备的投屏成功记录」第一页并铺成网格，后面的页触底时由 loadMoreRecords 追加。
  // · deviceUploadState=1 由后端过滤成功记录，端上再按 status 兜一层，兼容后端忽略该参数；
  // · 无设备（filters 为空）时不带 userProductId，展示全部成功记录，保持原页面「没有设备也有内容」的行为；
  // · seq 作废在途请求：切设备切得快时，旧回包不得倒灌覆盖新设备的列表（翻页请求同样认这个 seq）。
  // options.silent（静默刷新，见 onShow）：不清网格、不转圈；已翻到第 k 页就一次取 k × 21 条（pageIndex=1），
  // 回包后整表替换，之后第 k+1 页仍按每页 21 条接得上；已选里仍在列表中的照片保留；失败保留现有内容。
  async loadRecords(userProductId = this.data.currentFilter, options = {}) {
    const silent = !!options.silent
    const seq = (this.recordSeq || 0) + 1
    this.recordSeq = seq
    const pages = silent ? Math.max(1, this.recordPage || 1) : 1
    if (!silent) {
      this.records = []
      this.recordPage = 0
      this.recordTotal = 0
      this.recordQuery = null
      this.setData({
        filteredPhotos: [],
        totalCount: 0,
        loading: true,
        loadError: false,
        hasMore: false,
        loadingMore: false,
        moreError: false
      })
    }
    const logPrefix = silent ? `${RECORDS_LOG_TAG} [静默刷新]` : RECORDS_LOG_TAG

    const recordsQuery = this.recordsDeviceId(userProductId)
    const queryMode = recordsQuery.deviceId ? '按设备查' : '按用户查'
    if (recordsQuery.deviceId) {
      console.log(`${logPrefix} 已传 deviceId=${recordsQuery.deviceId}，userProductId=${userProductId} —— 原因：${recordsQuery.reason}`)
    } else {
      console.warn(`${logPrefix} 未传 deviceId，userProductId=${userProductId || '（不带）'} —— 原因：${recordsQuery.reason}`)
    }

    // 后续翻页沿用同一组查询条件（同一台设备、同样带不带 deviceId）
    const query = {
      deviceUploadState: 1,
      userProductId: userProductId || undefined,
      // 选了具体设备时带设备完整 ID，后端改按设备查（2026-11-03）；「全部」或取不到完整 ID 时不带，仍按用户查
      deviceId: recordsQuery.deviceId,
      pageSize: RECORDS_PAGE_SIZE
    }

    let page
    try {
      page = await api.getProjectionRecordsPage(Object.assign({}, query, { pageIndex: 1, pageSize: RECORDS_PAGE_SIZE * pages }))
    } catch (error) {
      if (seq !== this.recordSeq) {
        return
      }
      console.warn(`${logPrefix} 接口失败（${queryMode}，userProductId=${userProductId || '（不带）'}）`, error && error.message)
      // 静默刷新失败：照片照旧展示；刷新顶掉了在途的翻页（seq 已变），把它的加载态收回。
      // 页面正处在转圈（顶掉的是一次正常加载，网格已清空）时按正常失败处理，不能一直转下去
      if (silent && !this.data.loading) {
        this.setData({ loadingMore: false })
        return
      }
      // 接口失败时 api 层已 toast；标记 loadError 展示「加载失败 + 重新加载」——
      // 落到「暂无照片」空态会让用户误以为照片被清空，且除退出重进外没有重试手段
      this.setData({ loading: false, loadError: true })
      return
    }

    if (seq !== this.recordSeq) {
      return
    }

    const records = (page && page.records) || []
    const success = records.filter(item => item.status === 'success')
    const hasMore = !!(page && page.hasMore)
    this.records = success
    // 后端把 pageSize 封顶、少回了时，按实际回来的整页数接下一页（多出的几条下一页回来会被 id 去重掉）
    this.recordPage = hasMore ? Math.max(1, Math.floor(((page && page.rowCount) || records.length) / RECORDS_PAGE_SIZE)) : pages
    this.recordQuery = { query, queryMode, userProductId }
    this.hasLoaded = true
    // 「共 N 张」：第一页整页都是成功记录 → 后端确实按 deviceUploadState 过滤了，recordCount 就是成功总数；
    // 否则 recordCount 混着失败记录，只能按已加载的成功张数显示（同「我的」页统计 getProjectionSuccessCount 的判定）
    this.recordTotal = page && page.recordCount && records.length && success.length === records.length ? page.recordCount : 0
    console.log(`${logPrefix} 返回 ${records.length} 条记录（${queryMode}，userProductId=${userProductId || '（不带）'}），投屏成功 ${success.length} 张；第 1${pages > 1 ? `~${pages}` : ''} 页，每页 ${RECORDS_PAGE_SIZE}，${hasMore ? '还有下一页' : '没有更多'}`)

    // 静默刷新保留已选里仍在列表中的那些；正常加载一律清空
    const selectedMap = {}
    if (silent) {
      const prev = this.data.selectedMap || {}
      success.forEach(item => {
        if (prev[item.id]) {
          selectedMap[item.id] = true
        }
      })
    }

    this.setData({
      filteredPhotos: success.map(buildRecordTile),
      // 左上角「共 N 张」取**当前设备**的张数，不是全部设备的合计
      totalCount: Math.max(this.recordTotal, success.length),
      selectedMap,
      selectedCount: countSelected(selectedMap),
      loading: false,
      loadError: false,
      hasMore,
      loadingMore: false,
      moreError: false
    })
  },

  // 触底加载下一页，追加到网格末尾；已选状态保留。失败只在底部提示「点击重试」，不清已加载的照片。
  async loadMoreRecords() {
    const ctx = this.recordQuery
    if (!ctx || this.data.loading || this.data.loadError || this.data.loadingMore || !this.data.hasMore) {
      return
    }
    const seq = this.recordSeq
    const pageIndex = (this.recordPage || 1) + 1
    this.setData({ loadingMore: true, moreError: false })

    let page
    try {
      page = await api.getProjectionRecordsPage(Object.assign({ pageIndex }, ctx.query))
    } catch (error) {
      if (seq !== this.recordSeq) {
        return
      }
      console.warn(`${RECORDS_LOG_TAG} 第 ${pageIndex} 页接口失败（${ctx.queryMode}，userProductId=${ctx.userProductId || '（不带）'}）`, error && error.message)
      this.setData({ loadingMore: false, moreError: true })
      return
    }
    if (seq !== this.recordSeq) {
      return
    }

    const records = (page && page.records) || []
    // 翻页期间别处删过 / 新增过记录，后一页可能和已加载的重叠一两条：按 id 去重
    const loaded = {}
    ;(this.records || []).forEach(item => { loaded[item.id] = true })
    const success = records.filter(item => item.status === 'success' && !loaded[item.id])
    this.records = (this.records || []).concat(success)
    this.recordPage = pageIndex
    const hasMore = !!(page && page.hasMore) && records.length > 0
    console.log(`${RECORDS_LOG_TAG} 第 ${pageIndex} 页返回 ${records.length} 条记录（${ctx.queryMode}，userProductId=${ctx.userProductId || '（不带）'}），新增投屏成功 ${success.length} 张，${hasMore ? '还有下一页' : '没有更多'}`)

    // 只追加新增的那几格，不整表重传（setData 体积随页数增长）；占位插画序号接着已有格子往下排
    const offset = this.data.filteredPhotos.length
    const tiles = success.map((record, index) => buildRecordTile(record, offset + index))
    const patch = {
      totalCount: Math.max(this.recordTotal || 0, this.records.length),
      loadingMore: false,
      moreError: false,
      hasMore
    }
    tiles.forEach((tile, index) => {
      patch[`filteredPhotos[${offset + index}]`] = tile
    })
    this.setData(patch)
  },

  // 筛选、翻页或刷新后，旧缩略图的失败回调不能改到同位置的新图。
  onThumbError(event) {
    const { index, id, src } = event.currentTarget.dataset
    const tile = this.data.filteredPhotos[index]
    if (!tile || tile.id !== String(id) || tile.imgThumb !== src || tile.thumbFailed) return
    console.warn('[我的上传] 缩略图加载失败', tile.id, '删除状态', (this.data.unconfirmedDeletes || {})[tile.id] || '-')
    this.setData({ [`filteredPhotos[${index}].thumbFailed`]: true })
  },

  // 只重新查询当前设备已加载的记录。不能因缩略图加载失败再发删除指令。
  async refreshPhotoList() {
    if (this.refreshingPhotos || this.data.loading || this.data.loadingMore) return
    this.refreshingPhotos = true
    try {
      await this.loadRecords(this.data.currentFilter, { silent: true })
    } finally {
      this.refreshingPhotos = false
    }
  },

  // 底部「加载失败，点击重试」
  retryLoadMore() {
    return this.loadMoreRecords()
  },

  // 记录 id(upirId) → 记录对象
  findRecord(id) {
    return (this.records || []).filter(item => item.id === String(id))[0] || null
  },

  // 已选记录 id，按**网格展示顺序**返回（不是 Object.keys 顺序）：
  // 批量再次投屏时预览页的图片顺序要与用户在网格里看到的一致。
  selectedIdsInOrder() {
    const map = this.data.selectedMap || {}
    return (this.data.filteredPhotos || [])
      .filter(item => map[item.id])
      .map(item => item.id)
  },

  // 【务必保留】查询所选设备的一键清除状态（getUserProductClearImg，retData: 0=未清除, 1=已清除）。
  // 设备在别处执行过「一键清空」时，进入本页/切换设备就弹框告诉用户，提醒重新上传；
  // 确认后调 editUserProduct 把 isClearImg 复位为 0，后端不再返回「已清除」，避免每次进来都弹。
  // ⚠️ 2026-08-17 清掉图库列表调用时这条**有意留下**：它查的是 UserProduct 侧的设备状态，
  //    不属于「我的图库」列表链路，是用户能感知到「设备被清空过」的唯一入口。
  async checkDeviceClearStatus(filterValue) {
    // 筛选值本身就是后端设备ID(userProductId，见 buildDeviceFiltersFromDevices)，直接用，无需再按设备名反查。
    // filterValue 为空(用户还没有设备 / 设备接口没回可用ID)时退到设备列表第一项的设备ID：
    // 设备被清空后本页记录也随之为空(后端同步删投屏记录)，正需靠它弹「重新上传」提醒。
    // 两者都取不到 → userProductId 为空 → 直接 return 不查。
    const userProductId = filterValue || this.firstDeviceUserProductId()
    if (!userProductId) {
      return
    }

    // 自增序号标记「最新一次查询」：查询期间用户又切了设备，旧结果直接丢弃，避免弹错设备
    const seq = (this.clearCheckSeq = (this.clearCheckSeq || 0) + 1)

    let result
    try {
      result = await api.getUserProductClearImg(userProductId)
    } catch (error) {
      return // 后台查询失败静默忽略（接口层 showError:false），下次进入/切换设备会再查
    }

    if (seq !== this.clearCheckSeq || this.clearImgModalShowing) {
      return
    }

    // retData 通常就是 0/1，兼容后端包一层对象返回 { isClearImg } 的情况
    const cleared = Number(
      result && typeof result === 'object' ? result.isClearImg : result
    )
    if (cleared !== 1) {
      return
    }

    this.clearImgModalShowing = true
    wx.showModal({
      title: '提示',
      content: '照片已清空，请重新上传图片',
      showCancel: false,
      confirmText: '确认',
      success: res => {
        if (res.confirm) {
          // 确认关闭后复位清除标记；失败时接口层会 toast（接口- 前缀），下次进入会再次提醒
          api.editUserProduct({ userProductId, isClearImg: 0 }).catch(() => {})
        }
      },
      complete: () => {
        this.clearImgModalShowing = false
      }
    })
  },

  // 筛选值(userProductId，兜底 id) → 该设备的完整 6 字节设备 ID(productDeviceId)，给投屏记录接口的 deviceId 用，
  // 连同原因一起返回（测试核对用，loadRecords 打进控制台）。
  // 取不到（未选设备、设备列表里没有、历史短 ID 被判无效、没有设备 ID）时 deviceId 为 undefined，不传该参数。
  recordsDeviceId(userProductId) {
    if (!userProductId) {
      return { deviceId: undefined, reason: '选的是「全部」（没有具体设备），不带，仍按用户查' }
    }
    const device = (this.devices || []).find(
      item => String(item.userProductId || item.id || '') === String(userProductId)
    )
    if (!device) {
      return { deviceId: undefined, reason: '设备列表里找不到这台设备，不带，仍按用户查' }
    }
    const name = device.name || device.productName || ''
    if (device.productDeviceId) {
      return { deviceId: device.productDeviceId, reason: `选了设备「${name}」，有完整 6 字节设备 ID，后端按设备查（这台设备上所有人上传的都能查到）` }
    }
    if (device.deviceIdentityInvalid) {
      return { deviceId: undefined, reason: `设备「${name}」的设备 ID「${device.rawProductDeviceId}」不是完整 6 字节 ID（历史短 ID），不带，仍按用户查` }
    }
    return { deviceId: undefined, reason: `设备「${name}」没有设备 ID，不带，仍按用户查` }
  },

  // 用户设备接口(getDevices)返回列表第一项的后端设备ID(userProductId，兜底 id)。
  // 没有筛选值但用户有设备时，默认拿它去查一键清除状态；设备列表为空则返回 ''（→ 不查）。
  firstDeviceUserProductId() {
    const first = (this.devices || [])[0]
    return (first && (first.userProductId || first.id)) || ''
  },

  // 设备下拉每次展开都重新调用 getDevices：不把上次进页时的 state/data 当设备列表缓存。
  // 菜单先打开并只显示局部 loading，接口返回后再用最新设备列表重建选项。
  async toggleFilterMenu() {
    if (this.data.showFilterMenu) {
      this.filterRefreshSeq = (this.filterRefreshSeq || 0) + 1
      this.setData({ showFilterMenu: false, filterLoading: false })
      return
    }

    const seq = (this.filterRefreshSeq || 0) + 1
    this.filterRefreshSeq = seq
    this.setData({ showFilterMenu: true, filterLoading: true })

    let devices
    try {
      devices = await api.getDevices()
    } catch (error) {
      if (seq === this.filterRefreshSeq && this.data.showFilterMenu) {
        // 接口层已提示错误；保留现有选项作为失败兜底，但本次确实发起了真实请求。
        this.setData({ filterLoading: false })
      }
      return
    }
    if (seq !== this.filterRefreshSeq || !this.data.showFilterMenu) {
      return
    }

    this.devices = devices
    const filters = this.buildLatestDeviceFilters(devices)
    const currentFilter = this.pickDefaultFilter(filters, devices)

    this.setData({ filters, filterLoading: false })
    // 刷新后仍保持菜单展开；只有用户真正选项时才关闭。
    // 选中设备没变就只更新选项：applyFilter 会重新拉记录，仅仅展开一下下拉不该把列表清成转圈。
    if (currentFilter === this.data.currentFilter) {
      this.setData({ currentFilter })
      return
    }
    this.applyFilter(currentFilter, true)
  },

  // 完全以设备接口返回的设备为准（返回几台就几项），按后端设备ID去重后做同名消歧。
  buildLatestDeviceFilters(devices) {
    return disambiguateFilterLabels(buildDeviceFiltersFromDevices(devices))
  },

  // 默认选中哪台设备（loadPhotos 首屏与下拉刷新共用，两处必须同一套规则）：
  //   ① 保留用户当前选中的那台（仍在列表里）——从其它页面返回时 onShow 会静默重跑 loadPhotos（2026-11-03 起切后台回来不重跑），
  //      不保留的话「点进照片再返回」就会把用户手动切过的设备冲掉；
  //   ② 否则优先**连接中**的设备：外面（首页/设备列表/设备详情）连了哪台，进来就看哪台的照片；
  //   ③ 再否则第一台。
  //
  // 2026-08-17 删掉了原来夹在 ②③ 之间的「第一台有照片的设备」：它的判据是图库列表里照片的
  // 归属设备，而本页数据源是投屏记录、图库列表已不再拉。要按「哪台有照片」排就得先把全部设备的
  // 记录都拉一遍（一台一个请求），代价远大于收益——且 ② 已经覆盖了最常见的场景（刚连过的那台）。
  pickDefaultFilter(filters, devices) {
    if (filters.some(item => item.value === this.data.currentFilter)) {
      return this.data.currentFilter
    }
    return (
      firstConnectedFilterValue(filters, devices) ||
      (filters[0] ? filters[0].value : '')
    )
  },

  selectFilter(e) {
    const value = String(e.currentTarget.dataset.value || '')
    // 选中的还是当前这台：只收起菜单，不重新拉一遍记录
    if (value === this.data.currentFilter) {
      this.setData({ showFilterMenu: false })
      return
    }
    this.applyFilter(value)
  },

  toggleSelect(e) {
    const id = e.currentTarget.dataset.id
    const next = !this.data.selectedMap[id]
    // 数据路径更新：只 diff 这一格。此前整个 map 重传会让全部网格 tile 的绑定重算，
    // 100 张时点选有可感知延迟。取消项置 false 而非删键，计数/取已选统一按「值为真」过滤
    //（见 selectedIds/countSelected；cancelSelect/applyFilter 整体清空时会把 false 键一并清掉）。
    this.setData({
      ['selectedMap.' + id]: next,
      selectedCount: countSelected(
        Object.assign({}, this.data.selectedMap, { [id]: next })
      )
    })
  },

  // 取消选择：清空所有已选，底部操作栏随之收起
  cancelSelect() {
    this.setData({
      selectedMap: {},
      selectedCount: 0
    })
  },

  // 全选/取消全选：仅作用于当前筛选结果。已全选则取消，否则全选
  toggleSelectAll() {
    if (!this.data.filteredPhotos.length) {
      return
    }

    const selectedMap = Object.assign({}, this.data.selectedMap)
    const allSelected = this.data.filteredPhotos.every(item => selectedMap[item.id])

    if (allSelected) {
      this.data.filteredPhotos.forEach(item => {
        delete selectedMap[item.id]
      })
    } else {
      this.data.filteredPhotos.forEach(item => {
        selectedMap[item.id] = true
      })
    }

    this.setData({
      selectedMap,
      selectedCount: countSelected(selectedMap)
    })
  },

  // 照片所属设备（删除、再次投屏共用）：返回 { device, mixed }。device 为本人设备列表里的那台，找不到为 null。
  //
  // ⚠️ 2026-08-03 起的口径不变：必须按**这些照片自己所属的设备**找，不能一律用首页选中的那台。
  //    选中的是 B 设备的照片却对 A 设备下 0x12/0x24，等于拿 B 的槽位号去删 / 刷 A 上的图。
  //    Flutter 侧（state.dart deleteAlbumPhotos / refreshGalleryPhotoOnScreen）同口径。
  // 每条记录依次按：① 记录的 userProductId 对上本人设备；② 记录的完整设备 ID（productDeviceId）对上本人设备；
  // ③ 都对不上 → 当前设备下拉选中的那台。
  // 2026-11-06：记录按设备 ID 查（2026-11-03 起）会带出这台设备上**所有人**上传的照片，共享成员 / 解绑重绑前上传的
  //    记录带的是上传人自己那条绑定的 userProductId，本人设备列表里没有；原来据此提示「未找到照片所属电子纸设备，
  //    请刷新后重试」并拦下。删除接口已支持删除这类记录，这条拦截去掉，按 ②③ 归到这台设备
  //    （列表本就是按当前设备查出来的，归属一致）。跨设备判断按归属后的设备比，不按原始 userProductId 比。
  resolveOwnerDevice(recordIds) {
    const devices = this.devices || []
    const keyOf = item => String((item && (item.userProductId || item.id)) || '')
    const current = String(this.data.currentFilter || '')
    const currentDevice = current ? devices.filter(item => keyOf(item) === current)[0] || null : null
    const owners = []
    ;(recordIds || []).forEach(id => {
      const record = this.findRecord(id)
      const ownerId = String((record && record.userProductId) || '')
      const hardware = String((record && record.productDeviceId) || '')
      const device =
        (ownerId && devices.filter(item => keyOf(item) === ownerId)[0]) ||
        (hardware && devices.filter(item => String(item.productDeviceId || '') === hardware)[0]) ||
        currentDevice
      if (owners.indexOf(device) === -1) {
        owners.push(device)
      }
    })
    return { device: owners.length === 1 ? owners[0] : null, mixed: owners.length > 1 }
  },

  // 操作前的连接校验：删除要同时删设备(0x12)与后端、再次投屏要走 BLE 图传，都必须先连上设备。
  // 已连接返回带当下有效 deviceId 的 device；连不上返回 null（提示已在内部弹出）。
  // 所属设备见 resolveOwnerDevice；跨设备直接拦下（同一份掩码解析出的槽位只对一台设备成立）。
  async ensureConnectedDevice(recordIds) {
    const owner = this.resolveOwnerDevice(recordIds)
    if (owner.mixed) {
      toast.warn({
        title: '只能操作同一台电子纸设备的照片',
        icon: 'none'
      })
      return null
    }

    let device = owner.device
    if (!device) {
      device = activeDevice.getActiveDevice()
    }
    if (!device || !(device.deviceId || device.bleDeviceId || device.deviceNo || device.name)) {
      toast.warn({
        title: '电子纸设备未连接，请先连接电子纸设备',
        icon: 'none'
      })
      return null
    }
    // 断联则自动重连(扫描+连接)，连不上再提示；连上返回带当下有效 deviceId 的设备。
    const deviceId = await activeDevice.ensureConnectedForAction(device)
    if (!deviceId) {
      return null // 提示已由 ensureConnectedForAction 弹出（请先连接设备 / 权限引导）
    }
    return Object.assign({}, device, { deviceId, bleDeviceId: deviceId, connected: true })
  },

  showDeleteDialog() {
    if (!this.data.selectedCount) {
      toast.warn({
        title: '请选择照片',
        icon: 'none'
      })
      return
    }

    // 连接判断/自动重连移到「确认删除」时(confirmDeleteSelected)，避免弹确认框前先干等数秒扫描重连。
    this.setData({
      showDeleteConfirm: true,
      deleteWifi: !!this.ownerIfWifi(this.selectedIdsInOrder())
    })
  },

  // 先播放退场动画再卸载，避免弹窗瞬间消失
  hideDeleteDialog() {
    if (this.data.deleteClosing) {
      return
    }
    this.setData({ deleteClosing: true })
    setTimeout(() => {
      this.setData({ showDeleteConfirm: false, deleteClosing: false })
    }, 220)
  },

  // 选中的记录 id → 待删目标 { id, slot }。slot 只认这条投屏记录自己的 imgIndex
  // （0 是合法槽位；缺失/非法一律 -1，由调用方整批终止，绝不推算）。
  resolveDeleteTargets(ids) {
    return (ids || []).map(id => {
      const record = this.findRecord(id)
      return {
        id: String(id),
        slot: parseImgIndex(record && record.imgIndex)
      }
    })
  },

  // 把待删槽位按设备真实 IMG_MASK 分成两拨（见 confirmDeleteSelected 第 3 步）：
  //   onDevice = 掩码里有这一位 → 设备上确实还有图，照常发 0x12 删掉
  //              （哪怕现在躺在这个位置的是另一端后传的另一张图，也按索引删，产品口径）；
  //   gone     = 掩码里没有这一位 → 另一端已经删过，设备侧跳过，只删后端记录。
  // ⚠️ 掩码缺失（读不到 / 不是字节数组）时**一张都不能判 gone**，否则会变成「记录全删了、图还留在
  //    设备上」。这种情况整体按 onDevice 返回，交给 0x12 的良性结果码兜底。
  //    注意与「设备真的一张图都没有」区分：那时 imgMask 是 12 个 0 的合法掩码，全判 gone 才是对的。
  splitSlotsByDeviceMask(slots, imgMask) {
    const list = (slots || []).slice()
    const mask = protocol.toBytes(imgMask)
    if (!mask.length) {
      return { onDevice: list, gone: [] }
    }
    const existing = protocol.maskToIndexes(mask)
    return {
      onDevice: list.filter(slot => existing.indexOf(slot) !== -1),
      gone: list.filter(slot => existing.indexOf(slot) === -1)
    }
  },

  // 只按网络层的失败原因提示，服务端明确拒绝仍走原来的失败文案。
  recordNetworkTip(result) {
    const errors = result.networkErrors || {}
    this.setData({ unconfirmedDeletes: errors })
    const ids = Object.keys(errors)
    if (!ids.length) return ''
    const reason = ids.every(id => errors[id] === 'timeout') ? '上传记录删除请求超时' : '网络连接失败，上传记录删除结果未确认'
    const otherFailures = result.failed - ids.length
    return reason + (otherFailures > 0 ? `，另有${otherFailures}条记录删除失败` : '') + '，请稍后刷新列表'
  },

  // 删除选中照片：直接读这条投屏记录自己的 imgIndex（网格就是按投屏成功记录铺的）；
  // deviceBle.deleteImage 会把这些索引按 bit 位转换成固定 12 字节、低字节在前的 IMG_INDEX_MASK，
  // 然后发送 CMD=0x12。协议示例：[0, 2] → 05 00 00 00 00 00 00 00 00 00 00 00。
  //
  // 这里刻意不推算缺失索引，也不在 0x12 报错后改删别的槽位：记录没给有效 imgIndex 就直接终止。
  // 但 0x01 的 IMG_MASK 会读一次，只用来判断「这个槽位设备上还有没有图」——见第 3 步。
  async confirmDeleteSelected() {
    const ids = this.selectedIdsInOrder()

    if (!ids.length) {
      this.hideDeleteDialog()
      return
    }

    // WiFi 版：没有槽位、不连蓝牙，单独一条链路（见文件头）
    const owner = this.ownerIfWifi(ids)
    if (owner) {
      this.hideDeleteDialog()
      await this.deleteWifiPhotos(ids, owner)
      return
    }

    // 1) 只认投屏记录里的 imgIndex。任意一张缺索引就整批终止，绝不按设备掩码/列表顺序猜位置。
    const targets = this.resolveDeleteTargets(ids)
    if (targets.some(item => item.slot < 0)) {
      this.hideDeleteDialog()
      toast.warn({
        title: '投屏记录未返回有效的图片索引，无法删除',
        icon: 'none'
      })
      return
    }

    const slotIndexes = []
    targets.forEach(item => {
      if (slotIndexes.indexOf(item.slot) === -1) {
        slotIndexes.push(item.slot)
      }
    })

    // 2) 删除前确保已连接；连的是这些照片所属的设备，不使用首页当前选中的其它设备。
    const device = await this.ensureConnectedDevice(ids)
    if (!device) {
      this.hideDeleteDialog()
      return
    }
    // 用户已确认且设备已就绪 → 关掉确认弹窗，后面交给「删除中」loading
    //（原先只在提前 return 的分支关，成功路径上弹窗会一直挂着）
    this.hideDeleteDialog()

    // 3) 先读一次设备当前 IMG_MASK(0x01)，把选中的槽位分成「设备上还在的」和「已经不在的」两拨。
    //
    //    为什么要读：同一台设备可能被两部手机连过。另一部手机删掉了 A，设备上只剩 B、C，
    //    而本机列表是按后端投屏记录铺的，A 那条记录还在 → 网格里仍是 A/B/C 三张。
    //    这时把 A 的空槽位一起塞进 0x12 的掩码，固件回 0x07，**整批**删除被打回，
    //    用户看到的就是「电子纸设备-掩码不一致(该位置已有图/索引越界)」——B、C 也跟着删不掉。
    //
    //    口径（2026-08-10 产品确认）：删除以「从我的相册里消失」为准，设备侧尽力而为——
    //      · 槽位在设备上已空 → 跳过设备侧，后端记录照删；
    //      · 槽位上现在躺着另一端后传的别的图 → 仍按索引删掉，不做内容比对（产品明确接受）；
    //      · 掩码读不到（刚断连/回读失败）→ 不拦，按选中槽位原样下发，仍由第 4 步的良性结果码兜底。
    wx.showLoading({ title: '删除中', mask: true })
    let slotsOnDevice = slotIndexes
    let slotsGone = []
    try {
      const info = await deviceInfo.read(device.deviceId, { force: true })
      const split = this.splitSlotsByDeviceMask(slotIndexes, info && info.imgMask)
      slotsOnDevice = split.onDevice
      slotsGone = split.gone
      console.log(
        '[相册删除] 设备 IMG_MASK=',
        protocol.bytesToHex(info && info.imgMask),
        '待删槽位',
        slotIndexes,
        '→ 设备上仍在',
        slotsOnDevice,
        '设备上已无(跳过)',
        slotsGone
      )
    } catch (error) {
      // 设备繁忙(0x0B)：连 0x01 都被主动拒了，设备正忙着别的指令，后面的 0x12 也必然被拒。
      // 按 2026-08-24 口径**整批中止、什么都不删**，只提示繁忙（见第 4 步注释）。
      if (protocol.isBusyError(error)) {
        wx.hideLoading()
        console.warn(
          '[相册删除] 回读设备掩码(0x01)时设备繁忙，整批中止，不删除任何数据：',
          (error && error.message) || error
        )
        toast.warn({ title: protocol.BUSY_MESSAGE, icon: 'none' })
        return
      }
      console.warn(
        '[相册删除] 回读设备掩码(0x01)失败，按选中槽位原样下发：',
        (error && error.message) || error
      )
    }

    // 4) 剩下的槽位交给 deviceBle.deleteImage，内部转成 12 字节 IMG_INDEX_MASK 后发送 0x12。
    //
    // ⚠️ 2026-08-20 口径变更：**设备侧与记录侧互不阻断**——先发设备删除指令(0x12)，无论它成功、
    // 失败还是设备根本没应答，都继续往下调投屏记录删除接口；反过来记录接口失败也不回滚设备。
    // 两半各自的结果最后合并成一条提示（见第 6 步），失败的那半让用户重试即可。
    // 改前是「非良性结果码直接 return」：设备忙(0x0B)/Flash 写失败(0x04)/断连超时时整批中止，
    // 记录一条都不删，用户回到相册看见照片还在、再点一次还是同样的报错。
    // 代价（产品已确认接受）：设备真的没删掉时，记录先没了 → 相框上那张图成了「相册里看不到」的
    // 幽灵图，端上不再有它的 imgIndex，只能靠「一键清空」清理。
    //
    // ⚠️ 2026-08-24 例外（按接口/协议文档口径）：**设备繁忙(0x0B) 恢复为整批中止**——
    // 提示「当前电子纸设备繁忙，请稍后重试」，设备侧、后端记录一律不动，列表不刷新、选中态保留，
    // 用户稍后原样再点一次即可。理由：繁忙是设备**主动拒绝、指令根本没执行**（规格书 v1.5 §6.6.1，
    // 刷墨水屏/写 Flash 的忙窗口约几秒），与 Flash 写失败(0x04)/传输中断(0x09)/断连超时那种
    // 「可能真的没删掉、也可能删了一半」不同——那几类仍照旧继续删记录（幽灵图的代价换掉不可重试）。
    let deviceError = ''
    if (slotsOnDevice.length) {
      try {
        console.log(
          '[相册删除] 投屏记录 imgIndex=',
          slotsOnDevice,
          '按 12 字节 IMG_INDEX_MASK 发送 0x12'
        )
        await deviceBle.deleteImage(device.deviceId, slotsOnDevice)
      } catch (error) {
        // 「设备繁忙(0x0B)」：指令被设备主动拒绝、根本没执行 → 整批中止，什么都不删（见上方口径）。
        // 必须排在下面两个分支前面：它是唯一「中止且不动任何数据」的出口。
        if (protocol.isBusyError(error)) {
          wx.hideLoading()
          console.warn(
            '[相册删除] 0x12 回了设备繁忙(0x0B)，整批中止，不删除任何数据：',
            (error && error.message) || error
          )
          // 不调记录删除接口、不 loadPhotos()：数据一点没动，选中态保留供用户直接重试。
          toast.warn({ title: protocol.BUSY_MESSAGE, icon: 'none' })
          return
        }
        // 「图片不存在(0x05) / 掩码不一致(0x07)」：要删的图设备上本来就没有——上一步的掩码回读
        // 与真正下发之间，另一端仍可能再删一张，所以这里还要兜一次。这类结果码本就算已删。
        if (protocol.isSkippableDeleteError(error)) {
          console.log(
            '[相册删除] 0x12 回了「图片不存在/掩码不一致」，按设备侧已无此图继续删记录：',
            (error && error.message) || error
          )
        } else {
          // Flash 写入失败(0x04)、传输中断(0x09)、断连/应答超时：设备侧「可能真的没删掉、也可能
          // 删了一半」。只记下来，不中止——记录侧照删（见上方口径）。
          // 设备忙(0x0B) 不走这里，2026-08-24 起在上面单独中止。
          deviceError = activeDevice.friendlyConnectMessage(
            (error && error.message) || '电子纸设备删除失败'
          )
          console.warn(
            '[相册删除] 设备删除(0x12)失败，不影响后续记录删除：',
            (error && error.message) || error
          )
        }
      }
    } else {
      console.log('[相册删除] 选中照片在设备上都已不存在，跳过 0x12，直接删后端记录')
    }
    wx.hideLoading()

    // 5) 最后删掉本页列表的来源——投屏成功记录。不删的话照片虽已从设备消失，
    //    「我的相册」下次进来仍会把它列出来（列表就是按成功记录铺的）。
    //    这一步对「设备上已经没有的那几张」同样要执行：它们本就是另一端删过、只剩记录的幽灵条目，
    //    删掉记录正是用户点这个按钮想要的结果。
    //    允许部分失败：设备侧结果与这一步互不影响，不能因为记录没删干净就回滚设备、
    //    也不会因为设备没删掉就跳过这一步（2026-08-20 口径）。
    //    ⚠️ 端上到此为止，**不再调 delUserProductImg 删图库照片**（2026-08-10 屏蔽、2026-08-17 删除）：
    //       图库记录的清理归后端，端上删设备槽位 + 删投屏记录就是「从我的相册里消失」的完整定义。
    let recordResult = { total: ids.length, failed: 0 }
    wx.showLoading({ title: '删除中', mask: true })
    try {
      recordResult = await api.deleteProjectionRecords(ids, { onLog: deleteLog('[相册删除]') })
    } catch (error) {
      recordResult = { total: ids.length, failed: ids.length }
    }
    console.log('[相册删除] 记录删除结果', JSON.stringify(recordResult))
    wx.hideLoading()

    // 6) 两半的结果合并成一条提示：谁失败就说谁，都失败就都说，都成功才是「已删除」。
    //    （不再有「设备失败就整批中止」那条路径，所以这里必须把设备侧的失败也报出来，
    //     否则用户只会看到「已删除」，而相框上那张图其实还在。）
    const networkTip = this.recordNetworkTip(recordResult)
    if (networkTip) {
      const deviceTip = deviceError ? '设备删除未确认' : '设备照片已处理'
      toast.warn({ title: `${deviceTip}，${networkTip}`, icon: 'none', duration: 4000 })
    } else if (deviceError && recordResult.failed) {
      toast.warn({ title: `电子纸设备与投屏记录都未删除成功：${deviceError}`, icon: 'none' })
    } else if (deviceError) {
      toast.warn({ title: `投屏记录已删除，${deviceError}`, icon: 'none' })
    } else if (recordResult.failed) {
      toast.warn({ title: '照片已删除，投屏记录未全部删除，请稍后重试', icon: 'none' })
    } else {
      toast.show({ title: '已删除', icon: 'none' })
    }
    this.loadPhotos()
  },

  // 照片属于同一台 WiFi 版设备时返回那台设备，其余（蓝牙版 / 跨设备 / 找不到）一律返回 null、不提示，
  // 交回原蓝牙链路，由 ensureConnectedDevice 照旧提示「只能操作同一台」等。所属设备同 resolveOwnerDevice
  //（2026-11-06 起共享成员上传的照片也归到当前这台 WiFi 版设备）
  ownerIfWifi(ids) {
    const owner = this.resolveOwnerDevice(ids)
    return !owner.mixed && owner.device && broadcastMatch.isWifiDevice(owner.device) ? owner.device : null
  },

  // WiFi 版删除（V1.4 更新说明 9.4）：① 老服务删相册记录 → ② IoT 删云端 bin（只删记录真删掉了的那些）。
  // 两步互不回滚：记录删了但云端没删，设备拉的播放列表也已经不含它（列表读的就是相册记录），只是 OSS 上留个文件。
  // nextImageUrl 取相册里剩下的第一张：删到屏上当前图时服务端用它换图；删的不是当前图时服务端不动设备。
  // 轮播中服务端按「被删图是否在本轮轮播范围内」决定是否强切下一张（实现报告反馈四），前端不自己推算当前图，
  // 结果以响应的 deviceAction / deviceNotified 为准。
  async deleteWifiPhotos(ids, device) {
    const deviceNo = device.productDeviceId || device.deviceNo
    wx.showLoading({ title: '删除中', mask: true })
    let recordResult
    const wifiLog = deleteLog('[相册删除][WiFi]')
    try {
      recordResult = await api.deleteProjectionRecords(ids, { onLog: wifiLog })
    } catch (error) {
      recordResult = { total: ids.length, failed: ids.length, failedIds: ids.slice() }
    }
    const failedIds = recordResult.failedIds || []
    const deletedIds = ids.filter(id => failedIds.indexOf(String(id)) === -1)
    const imgUrls = []
    deletedIds.forEach(id => {
      const record = this.findRecord(id)
      const url = record && record.imgBle
      if (url && imgUrls.indexOf(url) === -1) {
        imgUrls.push(url)
      }
    })
    const next = (this.records || []).filter(record => ids.indexOf(record.id) === -1 && record.imgBle)[0]
    console.log('[相册删除][WiFi] 记录删除', JSON.stringify(recordResult), '待删云端', imgUrls.length, '张，下一张', next ? next.imgBle : '-')

    let cloudError = ''
    let offline = false
    let switched = false
    for (let start = 0; start < imgUrls.length; start += 200) {
      const payload = { deviceNo, imgUrls: imgUrls.slice(start, start + 200) }
      if (next) {
        payload.nextImageUrl = next.imgBle
      }
      try {
        const res = await iotApi.deletePhotos(payload, { showError: false, onLog: wifiLog })
        if (res && res.deviceNotified === false) {
          offline = true
        } else if (res && res.deviceAction === 'PLAY_NEXT') {
          switched = true
        }
      } catch (error) {
        console.warn('[相册删除][WiFi] 云端删除失败', error && error.code, error && error.message)
        cloudError = String((error && error.message) || '云端删除失败').replace(/^接口\(IoT\)-/, '')
      }
    }
    // 全删：当前设备的照片已全部加载（没有下一页）、全部选中，且记录与云端都删成功 → 恢复内置图片
    let restored = false
    const remaining = (this.records || []).filter(record => ids.indexOf(record.id) === -1)
    if (deletedIds.length && !failedIds.length && !cloudError && !this.data.hasMore && !remaining.length) {
      restored = await this.restoreBuiltinAfterDeleteAll(device, deviceNo, wifiLog)
    }
    wx.hideLoading()

    const networkTip = this.recordNetworkTip(recordResult)
    if (networkTip) {
      const progress = deletedIds.length ? `已删除${deletedIds.length}条记录，` : ''
      const playback = cloudError ? '，相框播放列表更新失败' : ''
      toast.warn({ title: progress + networkTip + playback, icon: 'none', duration: 4000 })
    } else if (!deletedIds.length) {
      toast.warn({ title: '删除失败，请稍后重试', icon: 'none' })
    } else if (restored) {
      toast.show({ title: '已删除，相框将恢复显示内置图片', icon: 'none' })
    } else if (cloudError) {
      toast.warn({ title: `照片已从我的上传删除，相框播放列表更新失败：${cloudError}`, icon: 'none' })
    } else if (failedIds.length) {
      toast.warn({ title: `已删除 ${deletedIds.length} 张，${failedIds.length} 张未删除成功，请稍后重试`, icon: 'none' })
    } else if (offline) {
      toast.show({ title: '已删除；设备离线，相框换图将在设备联网后进行', icon: 'none' })
    } else if (switched) {
      toast.show({ title: '已删除，相框已切换到下一张', icon: 'none' })
    } else {
      toast.show({ title: '已删除；若相框未更新，请手动切换或重新设置轮播', icon: 'none' })
    }
    this.loadPhotos()
  },

  // 「我的上传」把这台 WiFi 版设备的照片全删了（2026-11-10）：调 restore-builtin 并带 scene=DELETE_ALL_PHOTOS，
  // renderMode 同投屏取产品配置（取不到不传）。照片已经删掉，这一步出错只记日志（401 已由接口层引导重登）、不改删除结果。
  // 返回 true = 已下发（status=SENT）；SKIPPED（离线 / 休眠 / 本地模式等没下发）或出错返回 false，照原提示收场。
  async restoreBuiltinAfterDeleteAll(device, deviceNo, log) {
    const payload = { deviceNo, scene: iotApi.RESTORE_SCENE_DELETE_ALL_PHOTOS }
    try {
      const renderMode = await api.resolveRenderMode(device)
      if (renderMode) {
        payload.renderMode = renderMode
      }
      log(`接口【恢复内置图片】POST /api/device/restore-builtin 参数 ${JSON.stringify(payload)}`)
      const res = await iotApi.restoreBuiltin(payload, { showError: false })
      log(`→ 返回 ${res === undefined ? 'undefined' : JSON.stringify(res)}`)
      return !!(res && res.status === 'SENT')
    } catch (error) {
      log(`→ 失败 ${(error && error.code) || ''} ${(error && error.message) || error}`)
      return false
    }
  },

  // 再次投屏（2026-08-04 取代原「刷新屏幕」按钮）：与投屏管理页的「再次投屏」完全同链路——
  // 把图片地址 + 目标设备写进 pendingProjection，跳投屏预览页；用户可在预览页重新构图，
  // 点「开始投屏」后照常走抖动出帧 + BLE 图传 + setUserProductUpload 建**新记录**。
  // 所以再次投屏产生的是一张新照片、一条新记录，不会改动被选中的那条。
  //
  // 多选/全选按「批量传输」走同一条链路：预览页本就支持多张（左右切图逐张构图），
  // 结果页按张串行图传。张数上限与首页相册选图一致（utils/upload-limit，常规 10 张）。
  //
  // 在途锁：前置要跑设备查找 + 扫描连接，弱网下点了没反应会诱发连点，
  // 并发两条「查设备→连接→跳转」会双跳转报错（records.js 记过同类崩点）。
  async retryProjection() {
    if (this._retrying) {
      return
    }
    this._retrying = true
    try {
      await this.doRetryProjection()
    } finally {
      this._retrying = false
    }
  },

  async doRetryProjection() {
    const ids = this.selectedIdsInOrder()

    if (!ids.length) {
      toast.warn({
        title: '请选择照片',
        icon: 'none'
      })
      return
    }

    const limit = uploadLimit.albumPickLimit()
    if (ids.length > limit) {
      toast.warn({
        title: `一次最多投屏 ${limit} 张照片`,
        icon: 'none'
      })
      return
    }

    // 预览/重转码用图直接取记录自己的 img（2026-08-17：不再按 uProductImgId 回图库找原图）。
    // 2026-07-22 起 setUserProductUpload 传的就是**原图**（进预览页前那张，只按设备长边等比缩、
    // 不改比例），图库那条照片与这条记录是同一次上传的同一张图——绕图库只多一个请求，换不到
    // 任何画质/比例上的差别。api 层归一化时 thumbUrl 已按 img→thumbUrl→url 兜过底，这里再兜一层。
    const images = ids
      .map(id => {
        const record = this.findRecord(id)
        if (!record) {
          return null
        }
        // 排查用：把选中的记录对象**整个**打出来（含它的 imgIndex——注意这是这条记录当年
        // 写入设备的旧槽位，再次投屏会走完整链路选**新的**空闲槽位建**新**记录，旧值不参与本次投屏；
        // 本次真正写入/刷新的槽位看结果页 `[BLE] 0x20 图传帧头` 与 `[BLE] 0x24 刷新显示` 两行）。
        console.log('[相册再投] 选中记录 item=', JSON.stringify(record))
        const url = record.img || record.thumbUrl || record.url || ''
        return url ? { url } : null
      })
      .filter(Boolean)

    if (!images.length) {
      toast.warn({
        title: '所选照片没有可投屏的图片',
        icon: 'none'
      })
      return
    }

    // WiFi 版（2026-10-27）：不连蓝牙，确认在线后带 isWifi 进预览页，导出后去 WiFi 投屏结果页。
    // 2026-10-29：离线 / 本地模式 / 状态未知一律提示「设备不在线」（休眠 / 关机沿用各自提示）；删除照片不受影响。
    // 2026-12-04：明确离线 / 已关机弹对应的框（离线可重新联网），其余照旧提示
    const wifiOwner = this.ownerIfWifi(ids)
    let device
    if (wifiOwner) {
      const blocked = await wifiStatus.projectBlockedTip(wifiOwner)
      if (blocked) {
        if (!wifiStatus.offerDialog(blocked)) {
          toast.show({ title: blocked, icon: 'none' })
        }
        return
      }
      device = Object.assign({}, wifiOwner, { isWifi: true })
    } else {
      // 与「这些照片所属设备」建立蓝牙连接（口径同删除：槽位/图传只在它自己的设备上成立）。
      // 放在取图之后：没有可投屏的图时不该先干等几秒扫描重连。
      device = await this.ensureConnectedDevice(ids)
      if (!device) {
        return // 提示已由 ensureConnectedDevice / ensureConnectedForAction 弹出
      }
    }

    if (images.length < ids.length) {
      toast.warn({
        title: `${ids.length - images.length} 张照片缺少图片地址，已跳过`,
        icon: 'none'
      })
    }

    // payload 形态与首页手选图片完全一致（只有 url），结果页会照常出帧 + 建记录 + 记账
    wx.setStorageSync('pendingProjection', {
      device,
      images
    })
    wx.navigateTo({
      url: '/subpackages/projection/preview/preview'
    })
  },

  async chooseForProjection() {
    let images = []

    try {
      images = await media.chooseFromAlbum()
    } catch (error) {
      if (error.errMsg && error.errMsg.indexOf('cancel') > -1) {
        return
      }
      toast.warn({
        title: '选择照片失败',
        icon: 'none'
      })
      return
    }

    if (!images.length) {
      return
    }

    const device = app.globalData.selectedDevice

    if (!device) {
      toast.warn({
        title: '请先选择电子纸设备',
        icon: 'none'
      })
      return
    }

    wx.setStorageSync('pendingProjection', {
      device,
      images
    })
    wx.navigateTo({
      url: '/subpackages/projection/preview/preview'
    })
  },

  goBack() {
    const pages = getCurrentPages()

    if (pages.length > 1) {
      wx.navigateBack()
      return
    }

    wx.switchTab({
      url: '/pages/mine/mine'
    })
  },

  noop() {
  }
}, { retryProjection: 'projection' })))
