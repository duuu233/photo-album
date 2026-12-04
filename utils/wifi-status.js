// WiFi 版设备的云端状态（2026-10-27）：我的设备、首页设备卡、投屏入口共用。
// 不走蓝牙：在线 / 信号 / 电量都来自 IoT GET /api/device/info（在线与影子一次拿全）。
//   status：loading 查询中 / online 在线 / sleeping 休眠中 / shutdown 已关机 / local 本地模式 / offline 离线 /
//           unknown 查不到（403 未绑定、503、网络失败等）或不认识的状态值
// 休眠中（2026-10-27，docs/wifi/休眠状态对接说明.md）：接口与 WS 新增 status=ONLINE / OFFLINE / SLEEPING，
//   SLEEPING 时 online=false；旧服务端没有 status 时按 online 回退。休眠中设备收不到指令（接口仍回 4041），
//   入口直接提示「设备休眠中，唤醒后可操作」，不提示「设备离线，请检查网络」。
// 已关机（V1.4 更新说明三）：设备主动关机上报后 status=SHUTDOWN（灰色「已关机」），不再发离线通知；
//   开机重新登录后恢复 ONLINE。优先级 ONLINE > SHUTDOWN > SLEEPING > OFFLINE 由服务端算好，前端照抄。
// 本地模式（2026-10-29，docs/wifi/前端对接20261029.md）：设备切到 TF 卡本地播放后 status=LOCAL_TF（online=false），
//   显示「本地模式」，远程操作一律提示「当前设备状态：本地模式，请恢复设备网络再试」；恢复只能在设备端重新入网。
//   优先级 ONLINE > SHUTDOWN > LOCAL_TF > SLEEPING > OFFLINE。同一文档要求：不认识的新枚举值按「状态未知」降级。
const iotApi = require('./iot-api')
const toast = require('./toast')
const batteryUtil = require('./battery')
const signal = require('./signal')

const STATUS_TEXT = { loading: '查询中', online: '在线', sleeping: '休眠中', shutdown: '已关机', local: '本地模式', offline: '离线', unknown: '状态未知' }
const OFFLINE_TIP = '设备已离线，请检查设备网络'
const SLEEPING_TIP = '设备休眠中，唤醒后可操作'
const SHUTDOWN_TIP = '设备已关机，开机后可操作'
const LOCAL_TIP = '当前设备状态：本地模式，请恢复设备网络再试'
const NOT_ONLINE_TIP = '设备不在线'
const STATE_OF = { ONLINE: 'online', SLEEPING: 'sleeping', SHUTDOWN: 'shutdown', OFFLINE: 'offline', LOCAL_TF: 'local' }
// 离线弹框（2026-12-04 产品要求）：点击入口时设备明确离线，不再 toast，改弹「设备已离线」框，
// 「重新联网」进连接准备页（教用户连按按钮让设备进入联网模式，下一步搜索设备、重新配网）。
// 当前页放了 <offline-dialog id="offlineDialog">（app.json 全局注册）就用它，版式同详情页确认框；没放退回 wx.showModal。
const RECONNECT_PAGE = '/subpackages/device/wifi-reconnect/wifi-reconnect'
const OFFLINE_DIALOG_ID = '#offlineDialog'
const OFFLINE_DIALOG = {
  title: '设备已离线',
  content: '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。',
  cancelText: '我知道了',
  confirmText: '重新联网'
}

// 接口 / WS 返回 → online / sleeping / shutdown / local / offline / unknown：
// 认 status；没有 status（旧服务端）按 online 回退；有但不认识按「状态未知」降级（2026-10-29 对接文档一.4）
function deviceState(info) {
  const status = String((info && info.status) || '').toUpperCase()
  if (STATE_OF[status]) {
    return STATE_OF[status]
  }
  if (status) {
    return 'unknown'
  }
  return info && info.online ? 'online' : 'offline'
}

// 不能操作时的提示（休眠 / 关机 / 本地模式 / 离线）；其余返回空串
function blockedTip(status) {
  if (status === 'local') {
    return LOCAL_TIP
  }
  if (status === 'sleeping') {
    return SLEEPING_TIP
  }
  if (status === 'shutdown') {
    return SHUTDOWN_TIP
  }
  return status === 'offline' ? OFFLINE_TIP : ''
}

// 进连接准备页；页面栈满（10 层）时 navigateTo 会失败，改为替换当前页
function openReconnect() {
  wx.navigateTo({
    url: RECONNECT_PAGE,
    fail: () => wx.redirectTo({ url: RECONNECT_PAGE })
  })
}

function currentOfflineDialog() {
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const page = pages && pages.length ? pages[pages.length - 1] : null
  const dialog = page && typeof page.selectComponent === 'function' ? page.selectComponent(OFFLINE_DIALOG_ID) : null
  return dialog && typeof dialog.open === 'function' ? dialog : null
}

// 弹「设备已离线」框：我知道了 = 关掉；重新联网 = 进连接准备页
function showOfflineDialog() {
  const dialog = currentOfflineDialog()
  if (dialog) {
    dialog.open(Object.assign({ url: RECONNECT_PAGE }, OFFLINE_DIALOG))
    return
  }
  if (typeof wx.showModal !== 'function') {
    return
  }
  wx.showModal(Object.assign({}, OFFLINE_DIALOG, {
    confirmColor: '#ff6a20',
    success: res => {
      if (res && res.confirm) {
        openReconnect()
      }
    }
  }))
}

// 点击入口被拦下后的提示：明确离线弹离线框；休眠 / 关机 / 本地模式照旧 toast 各自的提示；
// 其余（查不到等）toast fallbackTip，没给就不提示
function notifyBlocked(status, fallbackTip) {
  if (status === 'offline') {
    showOfflineDialog()
    return
  }
  const tip = blockedTip(status) || fallbackTip || ''
  if (tip) {
    toast.show({ title: tip, icon: 'none' })
  }
}

// 卡片展示字段（字段名带 wifi 前缀，与蓝牙版的 connected / batteryText 互不干扰）
function statusFields(status, info) {
  const shadow = (info && info.shadow) || {}
  const online = status === 'online'
  const battery = online ? batteryUtil.normalizeBattery(shadow.battery) : null
  return {
    wifiStatus: status,
    wifiStatusText: STATUS_TEXT[status] || STATUS_TEXT.unknown,
    wifiSignalLevel: online ? signal.rssiToLevel(shadow.wifiRssi) : 0,
    wifiBatteryText: battery === null ? '' : `${battery}%`,
    wifiBatteryIcon: battery === null ? '' : batteryUtil.getBatteryIcon(battery)
  }
}

// 查一台设备的状态字段；失败给「状态未知」，不弹错误
function fetchFields(device) {
  return iotApi
    .getDeviceInfo((device && (device.productDeviceId || device.deviceNo)) || '', { showError: false })
    .then(info => statusFields(deviceState(info), info))
    .catch(error => {
      console.warn('[WiFi状态] 查询失败', error && error.code, error && error.message)
      return statusFields('unknown')
    })
}

// 轮播是否开启中（2026-11-02，我的设备 / WiFi 详情「轮播设置」旁的轮播中标记）：GET /api/device/strategy 的 running。
// 只要权限、离线也能查。查不到（403 / 503 / 网络）返回 null，调用方保持原来的显示，不弹错。
function fetchSlideshowRunning(device) {
  const deviceNo = (device && (device.productDeviceId || device.deviceNo)) || ''
  return Promise.resolve()
    .then(() => iotApi.getStrategy(deviceNo, { showError: false }))
    .then(res => !!(res && res.running))
    .catch(error => {
      console.warn('[WiFi轮播] 状态查询失败', error && error.code, error && error.message)
      return null
    })
}

// 投屏入口用：确认在线才往下走。明确离线 / 休眠时提示并返回 false；查不到（503 / 网络等）放行，由投屏接口裁决（离线回 4041）
// 2026-12-04：明确离线改弹离线框（notifyBlocked），其余照旧 toast
async function ensureOnline(device) {
  let state = ''
  try {
    const res = await iotApi.getDeviceOnline((device && (device.productDeviceId || device.deviceNo)) || '', undefined, { showError: false })
    state = deviceState(res)
  } catch (error) {
    return true
  }
  if (blockedTip(state)) {
    notifyBlocked(state)
    return false
  }
  return true
}

// 投屏严格口径（2026-10-29：「我的上传」投屏、预览页「开始投屏」）：只放行在线；离线 / 本地模式 / 查不到（状态未知）
// 一律给 NOT_ONLINE_TIP，休眠 / 关机沿用各自提示。返回给用户看的提示，可投时返回空串。
async function projectBlockedTip(device) {
  let state = 'unknown'
  try {
    const res = await iotApi.getDeviceOnline((device && (device.productDeviceId || device.deviceNo)) || '', undefined, { showError: false })
    state = deviceState(res)
  } catch (error) {
    state = 'unknown'
  }
  if (state === 'online') {
    return ''
  }
  if (state === 'sleeping' || state === 'shutdown') {
    return blockedTip(state)
  }
  return NOT_ONLINE_TIP
}

// 保存类操作前查一次（轮播保存等）：明确不可操作给对应提示；查不到返回空串，交给接口裁决
async function queryBlockedTip(device) {
  try {
    const res = await iotApi.getDeviceOnline((device && (device.productDeviceId || device.deviceNo)) || '', undefined, { showError: false })
    return blockedTip(deviceState(res))
  } catch (error) {
    return ''
  }
}

// 点击入口前确认在线（2026-11-14 产品要求）：WiFi 版投屏、轮播设置、固件升级、优雅刷新升级点击时必须在线，不在线不能进
// （TF卡切换在 wifi-tf 开关里本就现查在线；一键清空、删除设备、解绑设备不判断）。
//   knownStatus：页面上已有的状态（进页查询 + WS 推送保持最新），明确离线 / 休眠 / 关机 / 本地模式直接提示，不发请求；
//   已知在线直接放行（options.fresh 时仍现查一次）；查询中 / 状态未知 / fresh 时现查一次（loading「检查设备」），
//   只有在线放行，否则提示（查不到给「设备不在线」）。返回 Promise<boolean>。
//   2026-12-04：明确离线（已知或现查）改弹离线框（我知道了 / 重新联网），弹框不等用户选择、直接返回 false。
async function requireOnline(device, knownStatus, options) {
  const o = options || {}
  if (blockedTip(knownStatus)) {
    notifyBlocked(knownStatus)
    return false
  }
  if (knownStatus === 'online' && !o.fresh) {
    return true
  }
  let state = 'unknown'
  wx.showLoading({ title: '检查设备', mask: true })
  try {
    const res = await iotApi.getDeviceOnline((device && (device.productDeviceId || device.deviceNo)) || '', undefined, { showError: false })
    state = deviceState(res)
  } catch (error) {
    state = 'unknown'
  } finally {
    wx.hideLoading()
  }
  if (state === 'online') {
    return true
  }
  notifyBlocked(state, NOT_ONLINE_TIP)
  return false
}

// 选择投屏设备列表（AI 生图、官方图库，2026-10-29）：WiFi 版查一次状态，离线 / 本地模式 / 状态未知的不进列表；
// 蓝牙版原样保留。isWifi(item) 由调用方给（broadcast-match.isWifiDevice），这里不依赖蓝牙模块。
const PICKER_HIDDEN = ['offline', 'local', 'unknown']
function filterPickable(devices, isWifi) {
  const list = devices || []
  return Promise.all(list.map(item => {
    if (!isWifi(item)) {
      return true
    }
    return fetchFields(item).then(fields => PICKER_HIDDEN.indexOf(fields.wifiStatus) === -1)
  })).then(keep => list.filter((item, index) => keep[index]))
}

module.exports = {
  STATUS_TEXT,
  OFFLINE_TIP,
  SLEEPING_TIP,
  SHUTDOWN_TIP,
  LOCAL_TIP,
  NOT_ONLINE_TIP,
  RECONNECT_PAGE,
  OFFLINE_DIALOG,
  deviceState,
  blockedTip,
  showOfflineDialog,
  notifyBlocked,
  statusFields,
  fetchFields,
  fetchSlideshowRunning,
  ensureOnline,
  projectBlockedTip,
  queryBlockedTip,
  requireOnline,
  filterPickable
}
