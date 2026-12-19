const api = require('../../../utils/api')
const tapGuard = require('../../../utils/tap-guard')
const toast = require('../../../utils/toast')
const system = require('../../../utils/system')
const batteryUtil = require('../../../utils/battery')
const lowBattery = require('../../../utils/low-battery')
const deviceBle = require('../../../utils/device-ble')
const protocol = require('../../../utils/frame-protocol')
const media = require('../../../utils/media')
const activeDevice = require('../../../utils/active-device')
const deviceName = require('../../../utils/device-name')
const deviceIdentity = require('../../../utils/device-identity')
const fold = require('../../../utils/fold-adapt')
const broadcastMatch = require('../../../utils/broadcast-match')
const wifiStatus = require('../../../utils/wifi-status')
const wifiWatch = require('../../../utils/wifi-watch')

const app = getApp()

// WiFi 版设备卡的状态字段（2026-10-27）：来自 utils/wifi-status.js（与首页设备卡共用）
const wifiStatusFields = wifiStatus.statusFields

// 上一次查到的 WiFi 状态字段：重新拉列表时先沿用，查询回来再替换，避免每次进页面都闪「查询中」
// 进页 / 重拉列表时等 WiFi 版在线状态的上限（2026-12-19）：等到了再排序、一次渲染；
// 超时的那几台先按「查询中」排在不在线一组，渲染后单独补查（见 loadDevices / prefetchWifiStatus）
const WIFI_STATUS_WAIT_MS = 3000

function previousWifiFields(previous) {
  if (!previous || !previous.isWifi || !previous.wifiStatus) {
    return wifiStatusFields('loading')
  }
  return {
    wifiStatus: previous.wifiStatus,
    wifiStatusText: previous.wifiStatusText,
    wifiSignalLevel: previous.wifiSignalLevel,
    wifiBatteryText: previous.wifiBatteryText,
    wifiBatteryIcon: previous.wifiBatteryIcon,
    wifiSlideshowOn: !!previous.wifiSlideshowOn
  }
}

// 计算设备存储使用百分比，用于列表项进度条
function memoryPercent(device) {
  if (!device.totalMemory) {
    return 0
  }
  return Math.min(100, Math.round((device.usedMemory / device.totalMemory) * 100))
}

// 折叠屏/分屏适配：Page 配置外面包一层 fold.adapt（方案见 utils/fold-adapt.js 与
// styles/fold-adapt.wxss）。只叠加「形态变化后重测状态栏/安全区」等钩子，页面原有配置一字不改。
Page(fold.adapt(tapGuard.wrap({
  data: {
    statusBarHeight: 20,
    safeBottom: 0,
    devices: [],
    selectedId: '',
    selectMode: false,
    loading: true,
    loadError: false, // 接口失败标记：走「加载失败+重新加载」，不再伪装成「暂无设备」
    showMediaSheet: false, // 「拍照/相册」选择弹层是否展示（点某台设备的「投屏」后弹出）
    mediaSheetClosing: false, // 选择弹层是否正在播放退场动画
    reorderingDeviceId: '',
    renameVisible: false,
    renameDeviceId: '',
    renameValue: '',
    renameThumb: '',
    renameSaving: false
  },

  noop() {},

  onLoad(options) {
    this.setSystemMetrics()
    // select=1 表示“选择设备”模式（从投屏等场景进入，点选即切换并返回）；否则为普通管理列表。
    // 2026-12-11 去掉 WiFi版 / 蓝牙版 Tab，首页原来带的 tab 参数不再认（首页设备卡改为直接进设备详情）
    const selectMode = options.select === '1'
    this.setData({ selectMode })
  },

  onShow() {
    // 不再在本页自动扫描重连：已建立的连接是 device-ble 里的全局会话，切到本页/返回都不会断，
    // loadDevices 用 deviceBle.isConnected 实时显示连接态即可。需要新连接时走列表项的「连接」按钮，
    // 或首页点拍照/相册时按需连接当前选中设备。
    // WiFi 版状态推送（2026-10-27）：先按已有列表订阅（返回本页 / 回前台时立刻生效），loadDevices 后再按最新列表更新
    this.watchWifiDevices()
    this.loadDevices()
  },

  // 隐藏（进下一页、进后台）时退订 WiFi 状态推送，下次 onShow 再订
  onHide() {
    this.stopWifiWatch()
  },

  onUnload() {
    this.stopWifiWatch()
  },

  // 订阅列表里 WiFi 版设备的状态推送（utils/wifi-watch）：收到推送重查那一台，长连接重连成功全部重查
  watchWifiDevices() {
    if (!this._wifiWatch) {
      this._wifiWatch = wifiWatch.create(deviceNos => {
        ;(this.data.devices || [])
          .filter(item => item && item.isWifi && deviceNos.indexOf(wifiWatch.deviceNoOf(item)) > -1)
          .forEach(item => this.refreshWifiStatus(item.id))
      })
    }
    this._wifiWatch.update((this.data.devices || []).filter(item => item && item.isWifi))
  },

  stopWifiWatch() {
    if (this._wifiWatch) {
      this._wifiWatch.stop()
    }
  },

  // 加载设备列表，并为每项附加展示用字段（内存百分比、删除提示）
  // 首屏渲染即 loading=true（见 data），等接口返回再决定展示列表还是空态，避免空态先闪一下；
  // 二次进入（如绑定后返回）已有内容，沿用旧列表直到新数据到位，不再回到 loading。
  async loadDevices() {
    let sourceDevices
    try {
      sourceDevices = await api.getDevices()
    } catch (error) {
      // 接口失败时 api 层已 toast 提示；已有列表内容就沿用旧内容（静默失败），
      // 首次加载失败才标记 loadError 展示「加载失败+重新加载」——落到「暂无设备」
      // 会让用户误以为设备被解绑了，且没有任何重试手段
      this.setData({ loading: false, loadError: !this.data.devices.length })
      await this.refreshConnectedBattery()
      return
    }
    const selected = app.globalData.selectedDevice

    // 同一台相框可能被重复绑定出多条记录：按稳定的硬件序列号(Device_ID)去重，只保留一条，
    // 避免「设备页反复出现同一设备」。同序列号优先保留当前选中(正在用/已连接)的那条。
    const uniqueDevices = this.dedupeDevices(sourceDevices, selected)
    const devices = activeDevice.reconcileConnectionFlags(uniqueDevices.map(item => {
      // 选中设备的 BLE deviceId（连接用、后端不存）要回填到对应记录，连接状态才显示得对。
      // 用 id 或序列号匹配：绑定/重连后选中设备与列表项可能不同源，只靠 id 会漏配、错显示成「未连接」。
      // 后端记录主键/完整设备 ID 优先，避免同尺寸设备因广播短 ID 相同而合并状态。
      const isSelected = !!selected && activeDevice.devicesMatch(item, selected)
      const mergedBase = !isSelected
        ? Object.assign({}, item)
        : Object.assign(
            {},
            item,
            {
              deviceId: item.deviceId || selected.deviceId,
              bleDeviceId: item.bleDeviceId || selected.bleDeviceId || selected.deviceId,
              // 列表接口不下发电量，先沿用 selectedDevice 最近一次有效值。
              battery:
                batteryUtil.normalizeBattery(item.battery) === null
                  ? selected.battery
                  : item.battery,
              batteryAt: item.batteryAt || selected.batteryAt || null
            }
          )
      const merged = activeDevice.inheritStableIdentity(
        mergedBase,
        isSelected ? selected : null
      )
      // 用 App 当前真实的蓝牙会话状态覆盖后端的 connected：后端并不知道本机的蓝牙连接。
      // 判连接用「deviceId 直连 + 设备ID×广播ID 序列号交叉匹配」（findConnectedDeviceId）：
      // 接口重拉的记录常不带 BLE deviceId，只按 deviceId 判断会把还连着的设备错显示成「未连接」；
      // 交叉匹配命中后把当下有效 deviceId 回填给列表项，断开/投屏按钮才有正确的 deviceId 可用。
      const liveId = activeDevice.findConnectedDeviceId(merged)
      return Object.assign({}, merged, {
        deviceId: liveId || merged.deviceId,
        bleDeviceId: liveId || merged.bleDeviceId,
        connected: !!liveId
      })
    }))

    const previousById = {}
    ;(this.data.devices || []).forEach(item => {
      previousById[String(item.id)] = item
    })
    // WiFi 版只按接口下发的 versionType（2=wifi版）认，其余按蓝牙版，蓝牙版字段与行为不变（与首页同一判断 isWifiDevice）。
    // 先认类型、带上上次的 WiFi 状态再排序：在线（WiFi 版）要参与排序
    // listOrder：接口原顺序，同组内添加先后（userProductId）也分不出时按它排——WiFi 状态晚回来重排、重拉列表，顺序都一样，不会跳
    const typedDevices = devices.map((item, listOrder) => {
      const isWifi = broadcastMatch.isWifiDevice(item)
      return isWifi
        ? Object.assign({}, item, { isWifi: true, listOrder }, previousWifiFields(previousById[String(item.id)]))
        : Object.assign({}, item, { isWifi: false, listOrder })
    })
    // 2026-12-19（产品反馈：列表先按接口顺序出来、WiFi 状态回来后又跳成新排序，页面会闪）：
    // 先把 WiFi 版在线状态查回来、合进记录，再排序、一次渲染。首次进页这段时间仍是「加载中」；
    // 二次进页旧列表留着，新列表排好序后一次替换。
    const prefetched = await this.prefetchWifiStatus(typedDevices)
    const nextDevices = this.sortDevices(prefetched.devices).map(item => Object.assign({}, item, {
      memoryPercent: memoryPercent(item),
      // 先展示最近缓存；下面 refreshConnectedBattery 仅在 15 秒过期后读 0x04。
      batteryIcon: batteryUtil.batteryIconOf(item),
      batteryText: batteryUtil.batteryText(item)
    })).map((item, index, list) => Object.assign({}, item, {
      canDeleteHint: !item.connected && index === list.length - 1
    }))
    this.setData({
      devices: nextDevices,
      selectedId: selected ? selected.id : '',
      loading: false,
      loadError: false
    })
    // 等待超时还没回来的几台：渲染后单独补查，回来后照 refreshWifiStatus 的规矩回填并重排
    prefetched.pendingIds.forEach(id => this.refreshWifiStatus(id))
    this.refreshWifiSlideshow()
    this.watchWifiDevices()
    await this.refreshConnectedBattery()
  },

  // 渲染前先查 WiFi 版状态（2026-12-19）：并发查每台，全部回来或等满 WIFI_STATUS_WAIT_MS 就返回
  // { devices: 合进状态的记录, pendingIds: 没等到的设备 id }。与 refreshWifiStatus 共用序号：
  // 期间若有更新的查询（WS 推送等）把序号顶掉，这台按没等到处理，渲染后由补查兜底，不会用旧结果覆盖新结果。
  prefetchWifiStatus(devices) {
    const targets = (devices || []).filter(item => item && item.isWifi)
    if (!targets.length) {
      return Promise.resolve({ devices: devices || [], pendingIds: [] })
    }
    const seqs = this._wifiStatusSeq || (this._wifiStatusSeq = {})
    const results = {}
    let closed = false
    const jobs = targets.map(device => {
      const key = String(device.id)
      const seq = (seqs[key] || 0) + 1
      seqs[key] = seq
      return wifiStatus.fetchFields(device).then(fields => {
        if (!closed && seqs[key] === seq) {
          results[key] = fields
        }
      })
    })
    let timer = null
    const timeout = new Promise(resolve => {
      timer = setTimeout(resolve, WIFI_STATUS_WAIT_MS)
    })
    return Promise.race([Promise.all(jobs), timeout]).then(() => {
      clearTimeout(timer)
      closed = true
      return {
        devices: devices.map(item => {
          const fields = item && item.isWifi && results[String(item.id)]
          return fields ? Object.assign({}, item, fields) : item
        }),
        pendingIds: targets.map(item => item.id).filter(id => !results[String(id)])
      }
    })
  },

  // 查 WiFi 版设备的在线 / 信号 / 电量（IoT GET /api/device/info，一次拿全）。传 id 只查这一台。
  // 每台各自带序号，旧请求晚到不覆盖新结果；失败（403 未绑定 / 503 / 网络）显示「状态未知」，不弹错误。
  refreshWifiStatus(onlyId) {
    const targets = (this.data.devices || []).filter(item =>
      item && item.isWifi && (onlyId === undefined || String(item.id) === String(onlyId))
    )
    const seqs = this._wifiStatusSeq || (this._wifiStatusSeq = {})
    return Promise.all(targets.map(device => {
      const key = String(device.id)
      const seq = (seqs[key] || 0) + 1
      seqs[key] = seq
      return wifiStatus
        .fetchFields(device)
        .then(fields => {
          if (seqs[key] !== seq) {
            return
          }
          // 状态回来后重排：在线的 WiFi 版挪到未连接的蓝牙版上面，不在线的排到最后（排序口径见 sortDevices）
          this.setData({
            devices: this.sortDevices((this.data.devices || []).map(item =>
              String(item.id) === key && item.isWifi ? Object.assign({}, item, fields) : item
            ))
          })
        })
    }))
  },

  // WiFi 版「轮播设置」旁的轮播中标记（2026-11-02）：每台查一次 strategy.running；随 onShow 重拉列表刷新，
  // 所以从轮播设置页保存 / 暂停回来就会更新。查不到保持上次的显示；各台带序号，旧请求晚到不覆盖。
  refreshWifiSlideshow() {
    const targets = (this.data.devices || []).filter(item => item && item.isWifi)
    const seqs = this._wifiSlideSeq || (this._wifiSlideSeq = {})
    return Promise.all(targets.map(device => {
      const key = String(device.id)
      const seq = (seqs[key] || 0) + 1
      seqs[key] = seq
      return wifiStatus.fetchSlideshowRunning(device).then(running => {
        if (seqs[key] !== seq || running === null) {
          return
        }
        this.setData({
          devices: (this.data.devices || []).map(item =>
            String(item.id) === key && item.isWifi ? Object.assign({}, item, { wifiSlideshowOn: running }) : item
          )
        })
      })
    }))
  },

  // WiFi 版「轮播设置」（V1.4 更新说明 1.5，取代原「刷新状态」）：进 WiFi 轮播设置页。
  // 2026-11-14 起点击要在线（原「离线也能看」撤掉）：离线 / 休眠 / 关机 / 本地模式提示不进，状态未知现查一次（utils/wifi-status.requireOnline）。
  async openWifiSlideshow(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)
    if (!device || !device.isWifi || !(await wifiStatus.requireOnline(device, device.wifiStatus))) {
      return
    }
    wx.navigateTo({ url: `/subpackages/device/wifi-slideshow/wifi-slideshow?id=${device.id}` })
  },

  // WiFi 版「投屏」（STEP 3）：不连蓝牙，直接弹「拍照 / 相册」；选图后进同一个预览页构图，
  // 预览页按设备类型跳 WiFi 投屏结果页（经 IoT 服务上传，见 utils/wifi-projection.js）。
  // 不改当前选中设备：首页等蓝牙链路仍按原选中设备走。
  async startWifiProjection(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)
    if (!device || !device.isWifi) {
      return
    }
    // 2026-11-14：点击要在线——本地模式 / 离线 / 休眠 / 关机直接提示，状态未知现查一次
    if (!(await wifiStatus.requireOnline(device, device.wifiStatus))) {
      return
    }
    this._projectionDevice = device
    this.setData({ showMediaSheet: true, mediaSheetClosing: false })
  },

  // 产品排序（2026-12-14 产品确认）：已连接的蓝牙版 → 在线的 WiFi 版 → 未连接的蓝牙版 → 不在线的 WiFi 版
  //（离线 / 休眠 / 关机 / 本地模式 / 状态未知或还在查都算这一组，状态回来后 refreshWifiStatus 重排）。
  // 蓝牙版单连接，第一组最多一台（2026-11-02 起连上即排到第一张并滚回顶部）。
  // 每组内按添加时间先后，先添加的在前：设备列表接口不下发添加时间，按 userProductId 认（每绑定一次后端新建一条，
  // 主键递增）；取不到数字的排在组末，同组内再按接口原顺序（listOrder，见 loadDevices；没有时按传入顺序）。
  // 原「刚绑定的排在前面」一并撤掉：刚绑完的蓝牙版连着、WiFi 版配网后在线，本来就在前两组。
  // 蓝牙连接态只认 active-device 校验后的 live session，不能用后端 connected 字段；WiFi 版在线取 IoT 状态（wifiStatus）。
  sortDevices(devices) {
    const group = item => (item.isWifi ? (item.wifiStatus === 'online' ? 1 : 3) : (item.connected ? 0 : 2))
    const addedOrder = item => {
      const raw = item.userProductId !== undefined && item.userProductId !== null && item.userProductId !== ''
        ? item.userProductId
        : item.id
      const value = Number(raw)
      return Number.isFinite(value) && value > 0 ? value : Infinity
    }
    return (devices || [])
      .map((item, index) => ({
        item,
        group: group(item),
        added: addedOrder(item),
        index: typeof item.listOrder === 'number' ? item.listOrder : index
      }))
      .sort((a, b) => {
        if (a.group !== b.group) {
          return a.group - b.group
        }
        if (a.added !== b.added) {
          return a.added < b.added ? -1 : 1
        }
        return a.index - b.index
      })
      .map(entry => entry.item)
  },

  async refreshConnectedBattery() {
    const target = (this.data.devices || []).find(item => item && item.connected)
    const deviceId = target && activeDevice.findConnectedDeviceId(target)
    if (!target || !deviceId) {
      return
    }
    const token = (this._batteryReadToken || 0) + 1
    this._batteryReadToken = token
    const batteryState = await batteryUtil.readLatestBattery(deviceId, {
      fallback: target
    })
    if (this._batteryReadToken !== token) {
      return
    }

    const devices = (this.data.devices || []).map(item => {
      if (
        !item ||
        !(item.deviceId === deviceId || activeDevice.devicesMatch(item, target))
      ) {
        return item
      }
      const updated = Object.assign({}, item, batteryState)
      return Object.assign(updated, {
        batteryIcon: batteryUtil.batteryIconOf(updated),
        batteryText: batteryUtil.batteryText(updated)
      })
    })
    this.setData({ devices })
    const refreshed = devices.find(item =>
      item && (item.deviceId === deviceId || activeDevice.devicesMatch(item, target))
    )
    if (
      refreshed &&
      app.globalData.selectedDevice &&
      activeDevice.devicesMatch(refreshed, app.globalData.selectedDevice)
    ) {
      app.setSelectedDevice(
        Object.assign({}, app.globalData.selectedDevice, refreshed)
      )
    }
  },

  // 失败态「重新加载」：先回到 loading 转圈（即时反馈），再走一遍正常加载
  retryLoad() {
    this.setData({ loading: true, loadError: false })
    this.loadDevices()
  },

  // 设备硬件序列号(Device_ID)：跨扫描会话稳定，用于去重 / 匹配同一台物理设备。
  // 归一化（去分隔符 + 大写）以兼容后端与蓝牙广播两侧可能的格式差异。
  deviceSerial(device) {
    return String((device && (device.deviceNo || device.productDeviceId)) || '')
      .replace(/[:\-\s]/g, '')
      .toUpperCase()
  },

  // 按硬件序列号去重：同一台设备的多条绑定记录只保留一条。
  // 同序列号默认保留先出现的；若其中有当前选中设备，则换成选中的那条（保住连接显示）。
  // 没有序列号的记录用 id 兜底单独成键，避免把不同设备误并到一起。
  dedupeDevices(devices, selected) {
    const selectedId = selected ? String(selected.id) : ''
    const map = new Map()
    const order = []
    ;(devices || []).forEach(device => {
      const serial = this.deviceSerial(device)
      const key = serial ? `sn:${serial}` : `id:${device.id}`
      if (!map.has(key)) {
        map.set(key, device)
        order.push(key)
      } else if (selectedId && String(device.id) === selectedId) {
        map.set(key, device)
      }
    })
    return order.map(key => map.get(key))
  },

  setSystemMetrics() {
    this.setData(system.getLayoutMetrics())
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

  // 点击设备：选择模式下设为当前设备并返回；普通模式下进入设备详情
  selectDevice(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)

    if (!device) {
      return
    }

    if (this.data.selectMode) {
      // 选相框模式的调用方（首页 / 图库等）后续都按蓝牙投屏链路走，WiFi 版不能选进来；WiFi 投屏从卡片的「投屏」进
      if (device.isWifi) {
        toast.show({ title: 'WiFi版设备请点卡片上的「投屏」', icon: 'none' })
        return
      }
      app.setSelectedDevice(device)
      toast.show({
        title: '已切换电子纸设备',
        icon: 'none'
      })
      setTimeout(() => wx.navigateBack(), 350)
      return
    }

    // WiFi 版进 WiFi 设备详情（2026-10-27）；蓝牙版不变
    wx.navigateTo({
      url: device.isWifi
        ? `/subpackages/device/wifi-detail/wifi-detail?id=${id}`
        : `/subpackages/device/detail/detail?id=${id}`
    })
  },

  goBind() {
    wx.navigateTo({
      url: '/subpackages/device/bind/bind'
    })
  },

  // 某台设备的「投屏」：交互与设备详情页的「投屏」完全一致——先确保这台设备已连接
  // （未连接则自动扫描匹配并连接，连不上按标准规则提示），
  // 再弹出「拍照/相册」二选一，由用户选择投屏方式后进入投屏预览页。
  async startProjection(e) {
    const id = e.currentTarget.dataset.id
    let device = this.data.devices.find(item => item.id === id)
    if (!device) {
      return
    }
    // 不能只判断记录里的 BLE 句柄“是否连着”：旧缓存可能把 B 的句柄写进 A，
    // isConnected 只能证明 B 在线，不能证明它就是当前点击的 A。必须经完整设备 ID 认领。
    const liveId = activeDevice.findConnectedDeviceId(device)
    if (!liveId) {
      device = await this.connectDevice(device)
      if (!device) {
        return // 连接失败，提示已由 connectDevice 弹出
      }
    } else {
      device = Object.assign({}, device, {
        deviceId: liveId,
        bleDeviceId: liveId,
        connected: true
      })
      // 已连接这一支没走 connectDevice，低电量提醒在这里补（2026-08-21：主动点投屏就要提示）
      await lowBattery.warnIfLow(liveId, { device })
    }

    // 设为当前选中设备，预览/结果页据此连接并图传；记住本次投屏的设备供选图后使用
    app.setSelectedDevice(device)
    this._projectionDevice = device
    this.setData({ showMediaSheet: true, mediaSheetClosing: false })
  },

  // 关闭「拍照/相册」选择弹层（带退场动画，与详情页一致）
  hideMediaSheet() {
    if (this.data.mediaSheetClosing) {
      return
    }
    this.setData({ mediaSheetClosing: true })
    setTimeout(() => {
      this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    }, 220)
  },

  // 选「拍照」：调起相机拍一张后进入投屏
  chooseCamera() {
    return this.pickAndProject(() => media.chooseFromCamera())
  },

  // 选「相册」：从相册选图后进入投屏
  chooseAlbum() {
    return this.pickAndProject(() => media.chooseFromAlbum())
  },

  // 选「官方图库」（2026-12-14，同投屏结果页 chooseGallery）：去官方图库挑图，图库详情的「投屏」自己选设备、
  // 连接后进预览，与首页六宫格「官方图库」同一条路。本页不是流程终点，用 navigateTo（返回仍回到本页）
  chooseGallery() {
    this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    wx.navigateTo({ url: '/subpackages/gallery/list/list' })
  },

  // 选图（拍照/相册）后跳投屏预览：用户取消选择不报错；选到图先关弹层再带数据跳转。
  async pickAndProject(pickImages) {
    const device = this._projectionDevice
    if (!device) {
      return
    }

    let images
    try {
      images = await pickImages()
    } catch (error) {
      if (error && error.errMsg && error.errMsg.indexOf('cancel') > -1) {
        return // 用户取消选择不算错误，保留弹层让其重新选择
      }
      toast.warn({ title: '选择照片失败', icon: 'none' })
      return
    }
    if (!images || !images.length) {
      return
    }

    this.setData({ showMediaSheet: false, mediaSheetClosing: false })
    wx.setStorageSync('pendingProjection', { device, images })
    wx.navigateTo({
      url: '/subpackages/projection/preview/preview'
    })
  },

  async toggleConnection(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)

    if (!device) {
      return
    }

    if (device.connected) {
      if (device.deviceId) {
        deviceBle.disconnect(device.deviceId)
      }
      // 与连接路径同样走整组重算：连接态只认真实会话，不再逐行手写 true/false；
      // 断开后这台归到「未连接的蓝牙版」，跟着重排（2026-12-14 排序口径，在线的 WiFi 版在它上面）
      this.setData({
        devices: this.sortDevices(activeDevice.reconcileConnectionFlags(this.data.devices))
      })
      // 断开成功不再弹提示（按钮/卡片已切「未连接」态即为反馈）；仅失败时提示。
      return
    }

    await this.connectDevice(device)
  },

  // 扫描匹配并连接这台设备（「连接」按钮与「投屏」按钮共用）：
  // 主链在 active-device.connectBoundDevice：先认活动会话复用 → 命中本机直连缓存则短超时直连旧 deviceId
  //（2026-07-21，跳过扫描）→ 否则完整扫描拿当下有效 deviceId 再连。直连失败一律无损回落扫描，
  // 所以「直连不中也不会连不上」，只是慢一点。成功返回带有效 deviceId/实时信息的设备对象并刷新列表 UI；失败提示后返回 null。
  async connectDevice(device) {
    try {
      // 扫描+匹配+连接主链已收敛到 active-device.connectBoundDevice（首页/列表/详情共用一份）。
      // 只用完整 6 字节 ID 筛选/复核，不再按名称连接；复用活动会话前先读设备信息做活性校验。
      const res = await activeDevice.connectBoundDevice(device, {
        verifyReuse: true
      })
      const updated = this.applyConnectedDevice(device, res.deviceId, res.info)
      // 连接成功不再弹提示（卡片切「已连接」态即为反馈，投屏流程也直接继续）；仅连接失败时提示。
      // 例外是低电量：主动点「连接」/「投屏」时电量 ≤10% 要提醒一次（电量用本次连接读到的值，不多发 0x04）。
      await lowBattery.warnIfLow(res.deviceId, {
        device: updated,
        battery: res.info && res.info.battery
      })
      return updated
    } catch (error) {
      // 系统级「附近设备」权限被拒：弹引导去系统设置，而非笼统的「连接失败」
      activeDevice.showConnectError(error)
      return null
    }
  },

  // 连接成功后的统一收尾（新连接与复用活动会话共用）：合并设备实时信息 → 设为全局选中设备 → 刷新列表项。
  // info 的电量来自 15 秒缓存或本次 0x04；读取失败时保留设备卡已有有效值。
  applyConnectedDevice(device, deviceId, info) {
    const updatedBase = Object.assign(
      {},
      device,
      {
        deviceId, // 刷新成本次会话有效的 deviceId，供后续断开/图传复用
        bleDeviceId: deviceId,
        connected: true
      },
      info
        ? Object.assign(
            {
              usedMemory:
                info.imgCount === undefined ? device.usedMemory : info.imgCount,
              totalMemory:
                info.capacity === undefined
                  ? device.totalMemory
                  : protocol.capacityOf(device.broadcastId, info.screenType),
              playbackMode:
                info.playMode === undefined ? device.playbackMode : info.playMode,
              intervalSeconds:
                info.intervalSeconds === undefined
                  ? device.intervalSeconds
                  : info.intervalSeconds,
              intervalHours: info.intervalSeconds
                ? Math.max(1, Math.round(info.intervalSeconds / 3600))
                : device.intervalHours,
              firmwareVersion: info.firmwareVersion || device.firmwareVersion
            },
            batteryUtil.normalizeBattery(info.battery) === null
              ? null
              : batteryUtil.stampBattery(info.battery)
          )
        : null
    )
    const updated = activeDevice.applyConnectedIdentity(
      updatedBase,
      deviceId,
      info
    )

    // 连接成功即设为当前选中设备：设备是单连接，「正连着的」就是当前在用的。
    // 这样切到别的页面再回来、或自动重连时，都能据 selectedDevice.deviceId 认出这条活动会话。
    app.setSelectedDevice(updated)

    // 整张列表按真实会话重算连接态，而不是只刷被点的这一行：单连接下连 B 会先释放 A 的会话
    // （device-ble.disconnectOthers），只改 B 那行的话 A 会一直挂着「已连接」和「投屏/断开」按钮。
    const nextDevices = this.sortDevices(
      activeDevice
        .reconcileConnectionFlags(
          this.data.devices.map(item => item.id === device.id ? updated : item)
        )
        .map(item => Object.assign({}, item, {
          memoryPercent: memoryPercent(item),
          batteryIcon: batteryUtil.batteryIconOf(item),
          batteryText: batteryUtil.batteryText(item)
        }))
    )
    this.setData({
      devices: nextDevices,
      reorderingDeviceId: String(device.id)
    })
    // 连上的设备已被排到第一张（sortDevices），页面滚动位置要跟着平滑回到顶部，
    // 否则用户停在原位置看不到刚连上的那张卡和它的上浮动效（2026-11-02 产品要求）。
    this.scrollListToTop()
    if (this._reorderTimer) {
      clearTimeout(this._reorderTimer)
    }
    this._reorderTimer = setTimeout(() => {
      this._reorderTimer = null
      this.setData({ reorderingDeviceId: '' })
    }, 560)
    return updated
  },

  // 页面级滚动平滑回顶（本页不是 scroll-view，滚的是页面本身）
  scrollListToTop() {
    if (typeof wx.pageScrollTo !== 'function') {
      return
    }
    wx.pageScrollTo({ scrollTop: 0, duration: 300, fail: () => {} })
  },

  renameDevice(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)

    if (!device) {
      return
    }

    this.setData({
      renameVisible: true,
      renameDeviceId: String(id),
      renameValue: device.name || '',
      renameThumb: device.thumb || '',
      renameSaving: false
    })
  },

  cancelRename() {
    if (!this.data.renameSaving) {
      this.setData({ renameVisible: false })
    }
  },

  async confirmRename(e) {
    const id = this.data.renameDeviceId
    const checked = deviceName.validateDeviceName(e.detail.value)
    if (!checked.ok || !id) {
      toast.warn(checked.message || '电子纸设备信息异常')
      return
    }
    this.setData({ renameSaving: true })
    try {
      const newName = checked.name
      await api.renameDevice(id, newName)
      // 改名只合并名称，保留当前 BLE 会话身份。
      const selected = app.globalData.selectedDevice
      if (selected && String(selected.id) === String(id)) {
        app.setSelectedDevice(
          Object.assign({}, selected, { name: newName, productName: newName })
        )
      }
      this.setData({ renameVisible: false })
      await this.loadDevices()
      toast.show({ title: '名称已保存', icon: 'none' })
    } finally {
      this.setData({ renameSaving: false })
    }
  },

  deleteDevice(e) {
    const id = e.currentTarget.dataset.id
    const device = this.data.devices.find(item => item.id === id)

    wx.showModal({
      title: '删除设备',
      content: '删除电子纸设备后，电子纸设备上的照片将保留，如不再使用此电子纸设备，建议先清空所有照片',
      cancelText: '再想想',
      confirmText: '确认',
      confirmColor: '#ff4d4f',
      success: async res => {
        if (!res.confirm) {
          return
        }

        await api.deleteDevice(id)
        deviceIdentity.forget(id) // 解绑后清掉身份登记，避免主键复用时把旧设备的完整 ID 带回来

        // 删除的是当前已连接的设备：解绑成功后顺手断开 BLE，释放被占用的单连接。
        // 否则设备会一直被这条会话占着、不再广播，删除后既搜不到也无法重新绑定连接。
        const selected = app.globalData.selectedDevice
        const bleId = activeDevice.findConnectedDeviceId(device) ||
          (selected && String(selected.id) === String(id)
            ? activeDevice.findConnectedDeviceId(selected)
            : '')
        if (bleId) {
          deviceBle.disconnect(bleId)
        }

        if (selected && String(selected.id) === String(id)) {
          app.setSelectedDevice(null)
        }
        this.loadDevices()
      }
    })
  }
}, { startProjection: 'projection', startWifiProjection: 'projection', chooseCamera: 'pick', chooseAlbum: 'pick', chooseGallery: 'pick' })))
