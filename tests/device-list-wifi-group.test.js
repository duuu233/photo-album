// 我的设备按 WiFi 版 / 蓝牙版分组（2026-10-27）：
//   ① 已绑定记录按所属产品 broadcastId 认 WiFi 版（IJ_* 模板 / IJ_ 前缀），其余按蓝牙版；
//      2026-11-14 有意改口径：只认设备列表接口下发的 versionType（1=蓝牙版，2=wifi版），不再按 broadcastId 猜；
//      下面各用例的设备数据因此补上 versionType，原「IJ_* 是 WiFi 版」的判据挪到 versionType 上；
//   ② WiFi 版状态来自 IoT GET /api/device/info：在线 / 离线 / 查不到（状态未知），在线才显示信号格与电量；
//   ③ WiFi 版按钮：投屏不连蓝牙、直接弹拍照 / 相册；轮播设置进 WiFi 轮播页（V1.4 取代原「刷新状态」）；
//      两个按钮点击都要在线（2026-11-14，原「轮播设置不拦离线」撤掉）；
//      点卡片进 WiFi 详情；选相框模式不让选 WiFi 版；
//   ④ 模板：两组标题按数量显示，WiFi 卡用 WiFi 按钮，蓝牙卡仍是「投屏 / 连接」原样；
//      2026-11-06 有意改动：上下分组改为顶部 Tab 切换（同投屏记录页 record-tabs），分组标题删掉；
//      原「WiFi 版在前 / 有设备才显示该组」挪到 Tab 上：WiFi版 Tab 在前、默认 Tab 落在有设备的那一类；
//      当前 Tab 没设备显示默认设备图 + 加号，整块点击进搜索设备页（goBind → bind）；
//      2026-12-04：同时有 WiFi 版和蓝牙版才显示 Tab（showDeviceTabs），只有一类时不显示 Tab、直接列出那一类，
//      空态只在一台都没有时出现，标题「暂无设备」；
//      2026-12-11 有意改动（产品要求「不需要区分 WiFi版 和 蓝牙版，在线设备在上面」）：Tab 整个去掉，所有设备一个列表，
//      在线的排在上面（蓝牙版已连接、WiFi 版在线，WiFi 状态回来后重排）；原 Tab 各条判据挪到「一个列表 + 在线在上」上；
//      首页设备卡改为直接进设备详情（不再带 tab 进列表），对应用例改钉首页跳详情；
//      2026-12-14 有意改动（产品确认排序）：已连接蓝牙 → 在线 WiFi → 未连接蓝牙 → 离线 WiFi，每组按添加时间（userProductId）先后，
//      原「其余保持接口原顺序」「刚绑定的在前」撤掉；12-11 那组用例的期望顺序按新口径改写，判据（在线在上、状态回来重排、重拉不跳）不变；
//   ⑤ 状态推送（2026-10-27，utils/wifi-watch）：只订阅 WiFi 版（去冒号），收到 device.status 只重查那一台，
//      长连接重连成功全部重查，onHide 退订并不再响应；已被别处订阅的不重复订阅、不替它退订。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
const match = require('../utils/broadcast-match')
const signal = require('../utils/signal')

let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }
const plain = value => JSON.parse(JSON.stringify(value))

function loadListPage(options = {}) {
  let definition
  const state = { toasts: [], modals: [], infoCalls: [], navs: [], selected: null, subs: [], unsubs: [], disconnects: [], timers: [], preSubscribed: options.preSubscribed || [] }
  const wsHandlers = {}
  state.emit = (type, payload) => (wsHandlers[type] || []).slice().forEach(fn => fn(payload))
  const ws = {
    on(type, fn) { (wsHandlers[type] = wsHandlers[type] || []).push(fn); return () => { wsHandlers[type] = wsHandlers[type].filter(item => item !== fn) } },
    subscribe(id) { state.subs.push(id) },
    unsubscribe(id) { state.unsubs.push(id) },
    getSubscriptions: () => state.preSubscribed.slice()
  }
  const devices = options.devices || [
    { id: '1', name: '客厅WiFi', broadcastId: 'IJ_*', versionType: 2, productDeviceId: 'E3:48:C2:1E:D4:28', deviceNo: 'E3:48:C2:1E:D4:28' },
    { id: '2', name: '卧室蓝牙', broadcastId: 'EF6-370', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:01', deviceNo: 'AA:BB:CC:DD:EE:01' },
    { id: '3', name: '书房WiFi', broadcastId: 'IJ_', versionType: 2, productDeviceId: 'D0:CF:13:F0:2F:F8', deviceNo: 'D0:CF:13:F0:2F:F8' }
  ]
  const modules = {
    api: { getDevices: async () => devices.map(item => Object.assign({}, item)) },
    toast: { show: value => state.toasts.push(value.title), warn: value => state.toasts.push(value.title || value) },
    system: { getLayoutMetrics: () => ({}) },
    battery: {
      normalizeBattery: value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Math.round(Number(value))),
      getBatteryIcon: value => `icon-${value}`,
      batteryIconOf: () => 'icon-none',
      batteryText: () => '--',
      readLatestBattery: async () => ({})
    },
    'low-battery': {}, 'device-ble': { disconnect: id => state.disconnects.push(id) }, 'frame-protocol': {}, media: {}, 'device-name': {}, 'device-identity': {},
    'active-device': {
      // 连接态按 options.connectedIds 现算（断开用例会改它）；没设 connectedIds 时全部未连接，与改动前一样
      reconcileConnectionFlags: list => list.map(item => Object.assign({}, item, { connected: (options.connectedIds || []).includes(item.id) })),
      devicesMatch: () => false,
      inheritStableIdentity: item => item,
      // 蓝牙版已连接（2026-12-11 排序用例）：options.connectedIds 里的记录按已连接处理
      findConnectedDeviceId: item => ((options.connectedIds || []).includes(item.id) ? `ble-${item.id}` : '')
    },
    'tap-guard': require('../utils/tap-guard'),
    'fold-adapt': { adapt: value => value },
    'broadcast-match': match,
    'iot-api': {
      // 点击入口要在线（2026-11-14）：状态未知时 requireOnline 现查一次
      getDeviceOnline: async deviceNo => (state.onlineReplies || {})[deviceNo] || { online: false, status: 'OFFLINE' },
      getDeviceInfo: (deviceNo, opts) => {
        state.infoCalls.push([deviceNo, opts && opts.showError])
        if (state.hang) return new Promise(() => {})
        return Promise.resolve().then(() => {
          const reply = (options.info || {})[deviceNo]
          if (reply instanceof Error) throw reply
          return reply || { deviceNo, online: false, shadow: {} }
        })
      }
    },
    signal
  }
  // 状态字段来自共用的 utils/wifi-status.js：按真实源码装配，依赖用上面同一组桩
  const statusWx = { showLoading() {}, hideLoading() {}, showModal: value => state.modals.push(value.title) }
  // 状态弹框（utils/wifi-state-dialog，2026-12-04 从 wifi-status 拆出）：同样按真实源码装配，弹框退回 wx.showModal 记下标题
  const dialogSandbox = { module: { exports: {} }, wx: statusWx }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/wifi-state-dialog.js'), 'utf8'), dialogSandbox, { filename: 'wifi-state-dialog.js' })
  modules['wifi-state-dialog'] = dialogSandbox.module.exports
  const statusSandbox = { module: { exports: {} }, require: target => modules[target.split('/').at(-1)], console: { log() {}, warn() {} }, wx: statusWx }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/wifi-status.js'), 'utf8'), statusSandbox, { filename: 'wifi-status.js' })
  modules['wifi-status'] = statusSandbox.module.exports
  const watchSandbox = { module: { exports: {} }, require: target => ({ './iot-ws': ws })[target], console: { log() {}, warn() {} } }
  vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/wifi-watch.js'), 'utf8'), watchSandbox, { filename: 'wifi-watch.js' })
  modules['wifi-watch'] = watchSandbox.module.exports
  vm.runInNewContext(fs.readFileSync(path.join(root, 'subpackages/device/list/list.js'), 'utf8'), {
    require: target => modules[target.split('/').at(-1)],
    getApp: () => ({ globalData: { selectedDevice: null }, setSelectedDevice: value => { state.selected = value } }),
    Page: value => { definition = value },
    wx: {
      getStorageSync: () => '',
      navigateTo: value => state.navs.push(value.url),
      navigateBack() {}
    },
    console: { log() {}, warn() {} },
    // 定时器只记下、不自动执行（与原来的空实现行为一样）；需要时用例自己触发，如 WiFi 状态等待超时（2026-12-19）
    setTimeout: (fn, ms) => state.timers.push({ fn, ms, cleared: false }),
    clearTimeout: id => { if (state.timers[id - 1]) state.timers[id - 1].cleared = true }
  }, { filename: 'list.js' })
  const page = { ...definition, data: plain(definition.data), setData(values) { Object.assign(this.data, values) } }
  return { page, state }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

async function main() {
  {
    assert.equal(match.isWifiBroadcastId('IJ_*'), true)
    assert.equal(match.isWifiBroadcastId('ij_*abc'), true, '其它 * 模板也是 WiFi 版')
    assert.equal(match.isWifiBroadcastId('IJ_'), true, '后台写成 IJ_ 前缀也认')
    assert.equal(match.isWifiBroadcastId('EF6-370'), false)
    assert.equal(match.isWifiBroadcastId('EB-169'), false)
    assert.equal(match.isWifiBroadcastId(''), false, '认不出广播 ID 的记录按蓝牙版，行为不变')
    assert.equal(match.isWifiBroadcastId(undefined), false)
    checked('按产品 broadcastId 认 WiFi 版')
  }
  {
    // 只认 versionType（2026-11-14，用户口径）：产品列表还没回来、记录里没有 broadcastId 时也认得出
    assert.equal(match.isWifiDevice({ versionType: 2 }), true)
    assert.equal(match.isWifiDevice({ versionType: '2' }), true, '字符串也认')
    assert.equal(match.isWifiDevice({ versionType: 1, broadcastId: 'IJ_*' }), false, 'versionType 说是蓝牙版就按蓝牙版')
    assert.equal(match.isWifiDevice({ versionType: 2, broadcastId: 'EF6-370' }), true, 'versionType 说是 WiFi 版就按 WiFi 版')
    assert.equal(match.isWifiDevice({ broadcastId: 'IJ_*' }), false, '不再按 broadcastId 猜 WiFi 版')
    assert.equal(match.isWifiDevice({ isWifi: true }), true, '已按 versionType 判过、往下游传的 isWifi 标记照认')
    assert.equal(match.isWifiDevice({}), false)
    assert.equal(match.isWifiDevice(null), false)

    const { page } = loadListPage({
      devices: [
        { id: '7', name: '13.3寸', versionType: 2, productDeviceId: 'D0:CF:13:F0:28:04', deviceNo: 'D0:CF:13:F0:28:04' },
        { id: '8', name: '蓝牙', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:02', deviceNo: 'AA:BB:CC:DD:EE:02' }
      ]
    })
    await page.loadDevices()
    await flush()
    assert.equal(page.data.devices.find(item => item.id === '7').isWifi, true, '没有 broadcastId 也按 versionType 认 WiFi 版')
    assert.equal(page.data.devices.find(item => item.id === '8').isWifi, false)
    assert.equal(page.data.devices.length, 2, '两类同在一个列表（2026-12-11 去掉 Tab）')
    checked('按接口 versionType 认 WiFi 版')
  }
  {
    const { page, state } = loadListPage({
      info: {
        'E3:48:C2:1E:D4:28': { online: true, shadow: { battery: 86, wifiRssi: -46 } },
        'D0:CF:13:F0:2F:F8': Object.assign(new Error('无该设备操作权限'), { code: 403 })
      }
    })
    await page.loadDevices()
    await flush()
    const byId = id => page.data.devices.find(item => item.id === id)
    assert.equal(page.data.devices.filter(item => item.isWifi).length, 2)
    assert.equal(page.data.devices.filter(item => !item.isWifi).length, 1)
    assert.equal(byId('1').isWifi, true)
    assert.equal(byId('2').isWifi, false)
    assert.equal(byId('3').isWifi, true)
    assert.equal(byId('2').wifiStatus, undefined, '蓝牙版不带 WiFi 字段')
    assert.deepEqual(plain(state.infoCalls), [['E3:48:C2:1E:D4:28', false], ['D0:CF:13:F0:2F:F8', false]], '只查 WiFi 版，静默不弹错')
    assert.equal(byId('1').wifiStatus, 'online')
    assert.equal(byId('1').wifiStatusText, '在线')
    assert.equal(byId('1').wifiSignalLevel, 4, '-46dBm 满格')
    assert.equal(byId('1').wifiBatteryText, '86%')
    assert.equal(byId('3').wifiStatus, 'unknown', '403 等查不到 → 状态未知')
    assert.equal(byId('3').wifiStatusText, '状态未知')
    assert.equal(byId('3').wifiBatteryText, '', '不在线不显示电量')
    checked('WiFi 版状态来自 IoT 设备信息：在线显示信号与电量，查不到为状态未知')

    // 2026-12-19 有意改口径：重拉列表改为先等 WiFi 状态（最多 3 秒）再一次渲染。新查询一直不回来时：
    // 等待期间旧列表原样留着；等满 3 秒照常渲染，没等到的那台沿用上次状态并补查。判据「不闪『查询中』」不变
    state.hang = true
    const reloading = page.loadDevices()
    await flush()
    assert.equal(byId('1').wifiStatus, 'online', '等待期间旧列表原样留着')
    const wait = state.timers.filter(item => item.ms === 3000 && !item.cleared).at(-1)
    assert.ok(wait, '最多等 3 秒')
    wait.fn()
    await reloading
    assert.equal(byId('1').wifiStatus, 'online', '重新拉列表、新查询还没回来时沿用上次状态，不闪「查询中」')
    assert.equal(byId('1').wifiBatteryText, '86%')
    state.hang = false

    // V1.4 更新说明 1.5：原「刷新状态」改为「轮播设置」。
    // 2026-11-14 有意改口径：点击要在线（原「状态未知 / 离线也能进」撤掉）——状态未知现查一次，在线才进，离线提示不进
    state.onlineReplies = { 'D0:CF:13:F0:2F:F8': { online: false, status: 'OFFLINE' } }
    await page.openWifiSlideshow({ currentTarget: { dataset: { id: '3' } } })
    assert.equal(state.navs.length, 0, '状态未知、现查离线：不进')
    // 2026-12-04 有意改口径：明确离线不再 toast，改弹「设备已离线」框（我知道了 / 重新联网），判据挪到弹框上
    assert.equal(state.modals.at(-1), '设备已离线', '现查离线弹离线框')
    state.onlineReplies = { 'D0:CF:13:F0:2F:F8': { online: true, status: 'ONLINE' } }
    await page.openWifiSlideshow({ currentTarget: { dataset: { id: '3' } } })
    assert.equal(state.navs.at(-1), '/subpackages/device/wifi-slideshow/wifi-slideshow?id=3', '现查在线：进 WiFi 轮播设置页')
    // 2026-11-13 产品改口：强制升级去掉，列表页投屏 / 轮播设置不再做固件升级判断（「取消就不进」各条随之撤掉）
    assert.ok(!/firmware-gate|guardAction/.test(fs.readFileSync(path.join(root, 'subpackages/device/list/list.js'), 'utf8')), '列表页不做固件升级判断')
    const navCount = state.navs.length
    await page.openWifiSlideshow({ currentTarget: { dataset: { id: '2' } } })
    assert.equal(state.navs.length, navCount, '蓝牙版不走 WiFi 轮播页')
    assert.equal(typeof page.refreshWifiDevice, 'undefined', '「刷新状态」按钮已撤掉')
    checked('轮播设置进 WiFi 轮播页')

    await page.startWifiProjection({ currentTarget: { dataset: { id: '1' } } })
    assert.equal(page.data.showMediaSheet, true, '在线的 WiFi 版点投屏直接弹拍照 / 相册')
    assert.equal(page._projectionDevice.id, '1')
    assert.equal(state.selected, null, '不改当前选中设备')
    page.data.showMediaSheet = false
    await page.startWifiProjection({ currentTarget: { dataset: { id: '1' } } })
    assert.equal(page.data.showMediaSheet, false, '紧接着再点一次投屏被防重复点击挡下（tap-guard 冷却中）')
    page.__tapGuard = {} // 模拟冷却已过，下面测离线拦截
    page.data.devices = page.data.devices.map(item => (item.id === '1' ? Object.assign({}, item, { wifiStatus: 'offline' }) : item))
    const modalCount = state.modals.length
    await page.startWifiProjection({ currentTarget: { dataset: { id: '1' } } })
    assert.equal(page.data.showMediaSheet, false, '离线先拦下')
    assert.equal(state.modals.length, modalCount + 1, '已知离线弹离线框（2026-12-04 起不再 toast）')
    assert.equal(state.modals.at(-1), '设备已离线')

    page.selectDevice({ currentTarget: { dataset: { id: '1' } } })
    assert.equal(state.navs.at(-1), '/subpackages/device/wifi-detail/wifi-detail?id=1', '点 WiFi 卡进 WiFi 详情')
    page.selectDevice({ currentTarget: { dataset: { id: '2' } } })
    assert.equal(state.navs.at(-1), '/subpackages/device/detail/detail?id=2', '蓝牙卡仍进原详情')

    page.data.selectMode = true
    page.selectDevice({ currentTarget: { dataset: { id: '1' } } })
    assert.equal(state.selected, null, '选相框模式不让选 WiFi 版')
    assert.ok(/WiFi版设备请点卡片上的「投屏」/.test(state.toasts.at(-1)))
    checked('WiFi 版投屏弹拍照 / 相册、离线拦下；卡片进 WiFi 详情；选相框模式不让选')
  }
  {
    // ⑤ 状态推送
    const { page, state } = loadListPage({ preSubscribed: ['D0CF13F02FF8'] })
    await page.loadDevices()
    await flush()
    assert.deepEqual(plain(state.subs), ['E348C21ED428'], '只订阅 WiFi 版、去冒号；已被别处订阅的（D0CF…）不重复订阅')
    state.infoCalls.length = 0
    state.emit('device.status', { type: 'device.status', deviceNo: 'D0CF13F02FF8', online: false })
    await flush()
    assert.deepEqual(plain(state.infoCalls), [['D0:CF:13:F0:2F:F8', false]], '推送只重查那一台')
    state.emit('device.status', { type: 'device.status', deviceNo: 'AABBCCDDEE01', online: true })
    await flush()
    assert.equal(state.infoCalls.length, 1, '不在本页关心范围（蓝牙版）的推送不理')
    state.infoCalls.length = 0
    state.emit('state', { state: 'open', reconnect: false })
    await flush()
    assert.equal(state.infoCalls.length, 0, '首次连上不重查（进页已查过）')
    state.emit('state', { state: 'open', reconnect: true })
    await flush()
    assert.equal(state.infoCalls.length, 2, '重连成功全部重查')
    page.onHide()
    assert.deepEqual(plain(state.unsubs), ['E348C21ED428'], '隐藏时只退订自己订阅的')
    state.infoCalls.length = 0
    state.emit('device.status', { type: 'device.status', deviceNo: 'E348C21ED428', online: false })
    await flush()
    assert.equal(state.infoCalls.length, 0, '隐藏后不再响应推送')
    checked('状态推送：订阅 / 推送重查一台 / 重连全部重查 / 隐藏退订')
  }
  {
    const { page, state } = loadListPage({ devices: [{ id: '9', name: '蓝牙', broadcastId: 'EB-169', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:09' }] })
    await page.loadDevices()
    assert.deepEqual(state.subs, [], '纯蓝牙版用户不订阅、不建长连接')
    // 2026-12-11：原「只有蓝牙版时默认落在蓝牙版 Tab」随 Tab 去掉，判据挪到「直接列出、不出空态」
    assert.equal(page.data.devices.length, 1, '只有蓝牙版：直接列出')
    assert.equal(page.data.devices[0].isWifi, false)
    assert.equal(page.data.deviceTab, undefined, '不再有 Tab 状态')
    checked('只有蓝牙版时直接列出')
  }
  {
    // 2026-12-11：不分 WiFi版 / 蓝牙版，一个列表，在线的在上面（原 2026-11-06 起的 Tab 各条撤掉）。
    // 正连着的蓝牙版永远第一（2026-11-02 起的规则），其次在线的 WiFi 版（状态回来后挪上去）。
    // 2026-12-14 有意改口径：其后是未连接的蓝牙版，不在线（含状态还在查）的 WiFi 版排最后，原「其余保持接口原顺序」撤掉
    const { page, state } = loadListPage({
      devices: [
        { id: '1', name: 'WiFi离线', versionType: 2, productDeviceId: 'E3:48:C2:1E:D4:28', deviceNo: 'E3:48:C2:1E:D4:28' },
        { id: '2', name: '蓝牙未连', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:01' },
        { id: '3', name: 'WiFi在线', versionType: 2, productDeviceId: 'D0:CF:13:F0:2F:F8', deviceNo: 'D0:CF:13:F0:2F:F8' },
        { id: '4', name: '蓝牙已连', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:04' }
      ],
      connectedIds: ['4'],
      info: { 'D0:CF:13:F0:2F:F8': { online: true, shadow: { battery: 50 } } }
    })
    // 2026-12-19：进页先等 WiFi 状态再渲染；一直查不回来时等满 3 秒照常渲染（这里手动触发等待超时），
    // 还在查的 WiFi 版排最后——判据不变
    state.hang = true
    const entering = page.loadDevices()
    await flush()
    state.timers.filter(item => item.ms === 3000 && !item.cleared).at(-1).fn()
    await entering
    assert.deepEqual(plain(page.data.devices.map(item => item.id)), ['4', '2', '1', '3'], '进页：已连接的蓝牙版在最上，未连接的蓝牙版其次，状态还在查的 WiFi 版在最后')
    state.hang = false
    await page.loadDevices()
    await flush()
    assert.deepEqual(plain(page.data.devices.map(item => item.id)), ['4', '3', '2', '1'], 'WiFi 状态回来：在线的 WiFi 版挪到未连接的蓝牙版上面（正连着的蓝牙版仍第一），离线的在最后')
    await page.loadDevices()
    assert.deepEqual(plain(page.data.devices.map(item => item.id)), ['4', '3', '2', '1'], '重拉列表沿用上次的 WiFi 状态，顺序不跳')
    assert.equal(page.switchDeviceTab, undefined, '没有 Tab 切换了')
    assert.equal(page.data.showDeviceTabs, undefined)
    const empty = loadListPage({ devices: [] })
    await empty.page.loadDevices()
    assert.equal(empty.page.data.devices.length, 0, '没有设备：显示空态')
    empty.page.goBind()
    assert.deepEqual(empty.state.navs, ['/subpackages/device/bind/bind'], '空态点击进搜索设备页')
    const tabbed = loadListPage()
    tabbed.page.onLoad({ tab: 'ble' })
    await tabbed.page.loadDevices()
    assert.equal(tabbed.page.data.devices.length, 3, '旧入口带 tab 也照样列出全部设备')
    checked('一个列表：在线的在上（蓝牙已连接 / WiFi 在线），不再有 Tab')
  }
  {
    // 2026-12-14 产品确认的排序：已连接蓝牙 > 在线 WiFi（多台按添加时间）> 未连接蓝牙（按添加时间）> 离线 WiFi（按添加时间）。
    // 接口不下发添加时间，按 userProductId 先后（先添加的在前）；接口返回顺序打乱也一样，取不到数字的排在组末
    const options = {
      devices: [
        { id: '15', name: '蓝牙未连B', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:15' },
        { id: '3', name: 'WiFi离线A', versionType: 2, productDeviceId: 'D0:CF:13:F0:00:03', deviceNo: 'D0:CF:13:F0:00:03' },
        { id: '20', name: 'WiFi在线B', versionType: 2, productDeviceId: 'D0:CF:13:F0:00:20', deviceNo: 'D0:CF:13:F0:00:20' },
        { id: 'AA:BB:CC:DD:EE:99', name: '蓝牙未连没主键', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:99' },
        { id: '8', name: '蓝牙未连A', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:08' },
        { id: '12', name: 'WiFi在线A', versionType: 2, productDeviceId: 'D0:CF:13:F0:00:12', deviceNo: 'D0:CF:13:F0:00:12' },
        { id: '7', userProductId: 5, name: 'WiFi休眠', versionType: 2, productDeviceId: 'D0:CF:13:F0:00:05', deviceNo: 'D0:CF:13:F0:00:05' },
        { id: '9', name: '蓝牙已连', versionType: 1, productDeviceId: 'AA:BB:CC:DD:EE:09' }
      ],
      connectedIds: ['9'],
      info: {
        'D0:CF:13:F0:00:20': { online: true, shadow: {} },
        'D0:CF:13:F0:00:12': { online: true, shadow: {} },
        'D0:CF:13:F0:00:05': { online: false, status: 'SLEEPING', shadow: {} }
      }
    }
    const { page, state } = loadListPage(options)
    await page.loadDevices()
    await flush()
    const ids = () => plain(page.data.devices.map(item => item.id))
    assert.deepEqual(ids(), ['9', '12', '20', '8', '15', 'AA:BB:CC:DD:EE:99', '3', '7'],
      '已连接蓝牙 → 在线 WiFi（12 < 20）→ 未连接蓝牙（8 < 15，没主键的在组末）→ 离线 / 休眠 WiFi（userProductId 3 < 5）')
    assert.equal(page.data.devices.find(item => item.id === '7').wifiStatus, 'sleeping', '休眠也归不在线一组')
    // 断开：这台归到未连接的蓝牙版，按添加时间落在 8 和 15 之间（真实会话已释放，连接态按会话现算）
    options.connectedIds = []
    await page.toggleConnection({ currentTarget: { dataset: { id: '9' } } })
    assert.deepEqual(plain(state.disconnects), ['ble-9'], '断开的是这台的蓝牙会话')
    assert.deepEqual(ids(), ['12', '20', '8', '9', '15', 'AA:BB:CC:DD:EE:99', '3', '7'], '断开后立即重排，在线的 WiFi 版在它上面')
    checked('排序：已连接蓝牙 > 在线 WiFi > 未连接蓝牙 > 离线 WiFi，组内按添加时间先后')
  }
  {
    // 2026-12-19（产品反馈：列表先按接口顺序出来、WiFi 状态回来后又跳成新排序，页面会闪）：
    // WiFi 版状态先查回来再排序、一次渲染——第一次渲染出来就是最终顺序，之后不再因为状态回来而重排
    const { page } = loadListPage({
      devices: [
        { id: '2', name: '卧室蓝牙', broadcastId: 'EF6-370', versionType: 1, userProductId: 2, productDeviceId: 'AA:BB:CC:DD:EE:01' },
        { id: '1', name: '客厅WiFi', broadcastId: 'IJ_*', versionType: 2, userProductId: 1, productDeviceId: 'E3:48:C2:1E:D4:28' }
      ],
      info: { 'E3:48:C2:1E:D4:28': { online: true, status: 'ONLINE', shadow: {} } }
    })
    const renders = []
    const setData = page.setData
    page.setData = function (values) {
      if (values.devices) renders.push(values.devices.map(item => item.id).join())
      setData.call(this, values)
    }
    await page.loadDevices()
    assert.equal(renders[0], '1,2', '接口顺序是蓝牙在前，但第一次渲染就已把在线的 WiFi 版排在未连接的蓝牙版上面')
    assert.equal(page.data.devices[0].wifiStatus, 'online', '渲染时 WiFi 状态已经带上，不是「查询中」')
    assert.equal(page.data.loading, false)
    await flush()
    assert.ok(renders.every(order => order === '1,2'), `之后不再重排：${renders.join(' → ')}`)
    checked('WiFi 状态先查回来再排序渲染，列表不闪')
  }
  {
    // 首页设备卡（2026-12-11）：直接进这台设备的详情（WiFi 版进 WiFi 详情），不再进设备列表；六宫格「我的设备」仍进列表、不带 tab
    const homeTpl = fs.readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8')
    const homeJs = fs.readFileSync(path.join(root, 'pages/home/home.js'), 'utf8')
    assert.ok(/class="device-carousel" data-id="\{\{item\.id\}\}" data-wifi="\{\{item\.isWifi \? '1' : ''\}\}" bindtap="goDeviceDetail"/.test(homeTpl), '首页设备卡点了进详情')
    const detailFn = homeJs.slice(homeJs.indexOf('  goDeviceDetail(event) {'), homeJs.indexOf('  // 六大入口的统一点击分发'))
    assert.ok(detailFn.includes('`/subpackages/device/wifi-detail/wifi-detail?id=${id}`') && detailFn.includes('`/subpackages/device/detail/detail?id=${id}`'), 'WiFi 版进 WiFi 详情、蓝牙版进蓝牙详情')
    assert.ok(/this\.navigatingDeviceList/.test(detailFn), '与进设备列表共用防连点锁')
    assert.ok(!/list\?tab=/.test(homeJs), '不再带 tab 进设备列表')
    checked('首页设备卡直接进设备详情')
  }
  {
    const tpl = fs.readFileSync(path.join(root, 'subpackages/device/list/list.wxml'), 'utf8')
    // 2026-12-11：Tab 去掉，所有设备一个列表；原「Tab / 指示器 / 当前 Tab 有设备才出列表」各条挪到一个列表上
    assert.equal(tpl.indexOf('device-group-title'), -1, '分组标题已删')
    assert.equal(tpl.indexOf('device-tabs'), -1, 'Tab 已删（2026-12-11）')
    assert.equal(tpl.indexOf('switchDeviceTab'), -1)
    const toolbarAt = tpl.indexOf('<view class="device-toolbar">')
    assert.ok(toolbarAt > -1 && toolbarAt < tpl.indexOf('class="device-list"'), '添加按钮一行在列表上方')
    assert.ok(tpl.slice(toolbarAt, tpl.indexOf('class="device-list"')).indexOf('bindtap="goBind"') > -1, '添加按钮仍进搜索设备页')
    assert.ok(/wx:if="\{\{devices\.length\}\}" class="device-list"/.test(tpl), '有设备才出列表')
    assert.ok(/共 \{\{devices\.length\}\} 台设备/.test(tpl), '设备数是全部设备')
    // 2026-12-18 新版 UI：空态卡片由半透明 glass-panel 换成新版白卡 nui-card（类名随之改，判据不变）
    const emptyTab = tpl.slice(tpl.indexOf('class="empty-tab nui-card"'))
    assert.ok(/^class="empty-tab nui-card"[^>]*bindtap="goBind"/.test(emptyTab), '空态整块点击进搜索设备页')
    assert.ok(/empty_device_art\.png/.test(emptyTab) && /home-add-icon\.png/.test(emptyTab), '空态：默认设备图 + 加号')
    assert.ok(/wx:else class="empty-tab nui-card"/.test(tpl), '空态是列表的 wx:else')
    assert.ok(/<view class="empty-tab__title">暂无设备<\/view>/.test(tpl), '空态标题「暂无设备」')
    const list = tpl.slice(tpl.indexOf('class="device-list"'), tpl.indexOf('class="empty-tab nui-card"'))
    assert.equal((list.match(/wx:for="\{\{devices\}\}"/g) || []).length, 1, '两类卡片在同一个循环里渲染')
    const bleStart = tpl.indexOf('wx:if="{{!item.isWifi}}"')
    const wifiCard = tpl.slice(tpl.indexOf('wx:if="{{item.isWifi}}"'), bleStart)
    assert.ok(/catchtap="startWifiProjection"/.test(wifiCard) && /catchtap="openWifiSlideshow"/.test(wifiCard), 'WiFi 卡：投屏 + 轮播设置')
    assert.ok(/<text>轮播设置<\/text>/.test(wifiCard) && wifiCard.indexOf('刷新状态</text>') === -1, '按钮文案改为轮播设置')
    assert.equal(wifiCard.indexOf('toggleConnection'), -1, 'WiFi 卡没有蓝牙连接 / 断开')
    const bleCard = tpl.slice(tpl.indexOf('wx:if="{{!item.isWifi}}"'))
    assert.ok(/catchtap="startProjection"/.test(bleCard) && /catchtap="toggleConnection"/.test(bleCard), '蓝牙卡按钮不变：投屏 + 连接 / 断开')
    const json = JSON.parse(fs.readFileSync(path.join(root, 'subpackages/device/list/list.json'), 'utf8'))
    assert.equal(json.usingComponents['signal-bars'], '/components/signal-bars/signal-bars')
    const css = fs.readFileSync(path.join(root, 'subpackages/device/list/list.wxss'), 'utf8')
    assert.equal(/\.device-tab/.test(css), false, 'Tab 样式一并删掉')
    assert.ok(/\.empty-tab__plus \{[^}]*position: absolute/.test(css), '加号压在设备图右下')
    checked('模板：一个列表、空态、WiFi 卡按钮、蓝牙卡按钮不变')
  }
  console.log(`device-list-wifi-group: ${checks} groups passed`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
