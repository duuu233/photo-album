// 搜索 / 连接设备前「能不能搜、怎么提示」分四层（2026-12-12，utils/scan-guide.js + utils/permission.ensureScanReady）：
//   1 系统总开关（蓝牙 / 定位服务）            → 拦，提示打开
//   2 系统给「微信」的权限（蓝牙 / 位置）       → 拦，「去设置」打开微信的权限
//   3 微信给「这个小程序」的授权（蓝牙 / 位置） → 拦，「去设置」打开本小程序的授权
//   4 手机网络不通，已授权但无法查询到位置坐标  → 不拦，提示一句
// 起因：现场复现两种情况会被说成「没有权限」——定位总开关没开；定位给了但网络不通（安卓 wx.getLocation 直接报错，
// 苹果给旧坐标），后者以前被拦下不能搜。本用例由 2026-12-12 上午的 privacy-permission.test.js 改写而来：
// 隐私协议在登录时已强制同意，与本问题无关，隐私那套处理已撤掉，判据换成四层。
// 用真实的 permission / scan-guide / bluetooth / active-device，wx / getCurrentPages 用全局桩。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.join(__dirname, '..')
let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }

const log = { modals: [], toasts: [], rt: [], openSetting: 0, openApp: 0, openBt: 0, getLocation: 0, authorize: 0 }
let state = {}
function reset(next) {
  state = Object.assign({
    platform: 'android',
    system: { bluetoothEnabled: true, locationEnabled: true },
    app: { bluetoothAuthorized: 'authorized', locationAuthorized: 'authorized' },
    auth: { 'scope.userLocation': true },
    networkType: 'wifi'
  }, next || {})
  Object.keys(log).forEach(key => { log[key] = Array.isArray(log[key]) ? [] : 0 })
}
global.getCurrentPages = () => []
global.wx = {
  getDeviceInfo: () => ({ platform: state.platform, system: state.platform === 'ios' ? 'iOS 17' : 'Android 14' }),
  getSystemSetting: () => state.system,
  getAppAuthorizeSetting: () => state.app,
  getSetting(options) { options.success({ authSetting: Object.assign({}, state.auth) }) },
  authorize(options) {
    log.authorize++
    if (state.authorizeError) options.fail(state.authorizeError)
    else options.success({})
  },
  showModal(options) {
    log.modals.push(options.title)
    const confirm = state.modalConfirm === true
    options.success && options.success({ confirm, cancel: !confirm })
  },
  showToast(options) { log.toasts.push(options.title) },
  hideToast() {},
  openSetting(options) {
    log.openSetting++
    options.success({ authSetting: Object.assign({}, state.auth, state.grantInSetting || {}) })
  },
  openAppAuthorizeSetting() { log.openApp++ },
  openSystemBluetoothSetting() { log.openBt++ },
  getNetworkType(options) { options.success({ networkType: state.networkType }) },
  getLocation(options) {
    log.getLocation++
    if (state.locationError) options.fail(state.locationError)
    else options.success({ latitude: 22.5, longitude: 114 })
  },
  getRealtimeLogManager() {
    return { warn: (...args) => log.rt.push(args.join(' ')), addFilterMsg() {} }
  }
}

const permission = require('../utils/permission')

async function main() {
  {
    reset()
    assert.equal(await permission.ensureScanReady(), true, '四层都满足：可以搜')
    assert.deepEqual(log.modals, [])
    assert.deepEqual(log.toasts, [])
    checked('四层都满足直接放行')
  }
  {
    reset({ system: { bluetoothEnabled: true, locationEnabled: false } })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['手机定位未打开'], '第 1 层：定位总开关没开（现场复现的情况一）')
    assert.equal(log.getLocation, 0)

    reset({ system: { bluetoothEnabled: false, locationEnabled: true }, modalConfirm: true })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['手机蓝牙未打开'], '第 1 层：蓝牙总开关没开')
    assert.equal(log.openBt, 1, '安卓可直接拉起系统蓝牙设置')

    reset({ platform: 'ios', system: { bluetoothEnabled: false, locationEnabled: true }, modalConfirm: true })
    await permission.ensureScanReady()
    assert.equal(log.openBt, 0, 'iOS 没有系统蓝牙设置接口，只说清楚去哪开')
    checked('第 1 层：系统总开关')
  }
  {
    reset({ app: { bluetoothAuthorized: 'authorized', locationAuthorized: 'denied' }, modalConfirm: true })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['微信没有定位权限'], '第 2 层：系统没给微信定位权限')
    assert.equal(log.openApp, 1, '「去设置」打开微信的系统权限页')
    assert.equal(log.openSetting, 0, '不是小程序设置页')

    reset({ app: { bluetoothAuthorized: 'denied', locationAuthorized: 'authorized' } })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['微信没有蓝牙权限'])

    reset({ app: { bluetoothAuthorized: 'not determined', locationAuthorized: 'not determined' } })
    assert.equal(await permission.ensureScanReady(), true, '还没问过的不拦（系统会在微信调用时弹窗）')
    checked('第 2 层：系统给微信的权限')
  }
  {
    reset({ auth: { 'scope.userLocation': true, 'scope.bluetooth': false }, modalConfirm: true })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['小程序没有蓝牙授权'], '第 3 层：小程序蓝牙授权拒过')
    assert.equal(log.openSetting, 1, '「去设置」打开本小程序的设置页')

    reset({ auth: {}, authorizeError: { errMsg: 'authorize:fail auth deny' }, modalConfirm: false })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['小程序没有位置授权'], '第 3 层：小程序位置没授权')
    assert.ok(log.rt.some(line => line.includes('authorize:fail auth deny')), '原始报错写进实时日志')

    reset({ auth: {}, authorizeError: { errMsg: 'authorize:fail auth deny' }, modalConfirm: true, grantInSetting: { 'scope.userLocation': true } })
    assert.equal(await permission.ensureScanReady(), true, '去设置页打开后继续')

    reset({ auth: {} })
    assert.equal(await permission.ensureScanReady(), true, '没问过的先申请，同意就继续')
    assert.equal(log.authorize, 1)
    checked('第 3 层：微信给本小程序的授权')
  }
  {
    reset({ networkType: 'none' })
    assert.equal(await permission.ensureScanReady(), true, '第 4 层：没网也照常搜（现场复现的情况二）')
    assert.equal(log.getLocation, 0, '没网不去取坐标（安卓会直接报错）')
    assert.deepEqual(log.toasts, ['手机网络不通，已授权但无法查询到位置坐标，可继续搜索设备'])
    assert.deepEqual(log.modals, [])

    reset({ locationError: { errMsg: 'getLocation:fail:ERROR_NETWORK' } })
    assert.equal(await permission.ensureScanReady(), true, '有网络类型但查不到坐标：不拦')
    assert.deepEqual(log.toasts, ['手机网络不通，已授权但无法查询到位置坐标，可继续搜索设备'])
    assert.ok(log.rt.some(line => line.includes('ERROR_NETWORK')), '原始报错写进实时日志')

    reset({ locationError: { errMsg: 'getLocation:fail timeout' } })
    assert.equal(await permission.ensureScanReady(), true, '超时同样不拦')
    checked('第 4 层：网络不通、已授权但查不到坐标——不拦，提示一句')
  }
  {
    // 旧基础库读不到第 1 / 2 层状态时，getLocation 的报错兜底分层
    reset({ system: null, app: null, locationError: { errMsg: 'getLocation:fail:ERROR_NOCELL&WIFI_LOCATIONSWITCHOFF' } })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['手机定位未打开'])
    reset({ system: null, app: null, locationError: { errMsg: 'getLocation:fail system permission denied' } })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['微信没有定位权限'])
    reset({ system: null, app: null, locationError: { errMsg: 'getLocation:fail auth deny' } })
    assert.equal(await permission.ensureScanReady(), false)
    assert.deepEqual(log.modals, ['小程序没有位置授权'])
    assert.equal(permission.locationFailureLayer({ errMsg: 'getLocation:fail unknown' }), 4)
    checked('读不到预检状态时按 getLocation 报错兜底分层')
  }
  {
    // 蓝牙报错（真实 bluetooth.js；scan-guide / realtime-log 用真模块，其余空桩）按层引导
    const modules = { './scan-guide': require('../utils/scan-guide'), './realtime-log': require('../utils/realtime-log') }
    const sandbox = { module: { exports: {} }, require: target => modules[target] || {}, console: { log() {}, warn() {} }, setTimeout, clearTimeout,
      wx: { openBluetoothAdapter: options => options.fail(state.adapterError) } }
    vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/bluetooth.js'), 'utf8'), sandbox, { filename: 'bluetooth.js' })
    const bluetooth = sandbox.module.exports
    const fail = async error => {
      reset({ adapterError: error })
      return bluetooth.openAdapter().then(() => null, err => err)
    }
    const unavailable = await fail({ errMsg: 'openBluetoothAdapter:fail not available', errCode: 10001 })
    assert.equal(unavailable.code, 'UNAVAILABLE')
    assert.ok(log.rt.some(line => line.includes('errCode=10001')), '原始报错写进实时日志')
    assert.equal(bluetooth.showErrorGuide(unavailable), true)
    assert.deepEqual(log.modals, ['手机蓝牙未打开'], '不可用 → 第 1 层')
    const denied = await fail({ errMsg: 'openBluetoothAdapter:fail system permission denied' })
    bluetooth.showErrorGuide(denied)
    assert.deepEqual(log.modals, ['微信没有蓝牙权限'], '系统权限 → 第 2 层')
    const mp = await fail({ errMsg: 'openBluetoothAdapter:fail auth deny' })
    bluetooth.showErrorGuide(mp)
    assert.deepEqual(log.modals, ['小程序没有蓝牙授权'], '小程序授权 → 第 3 层')
    assert.equal(bluetooth.showErrorGuide({ code: 'UNKNOWN' }), false, '其它原因交给调用方如实 toast')
    checked('蓝牙报错按四层引导')
  }
  {
    const activeDevice = require('../utils/active-device')
    reset()
    activeDevice.showConnectError(Object.assign(new Error('x'), { code: 'SCAN_NOT_READY', handled: true }))
    assert.deepEqual(log.modals, [])
    assert.deepEqual(log.toasts, [], '原因已按层提示过的不再叠提示')
    const source = fs.readFileSync(path.join(root, 'utils/active-device.js'), 'utf8')
    assert.ok(/await permission\.ensureScanReady\(\)/.test(source), '连接前走四层检查')
    assert.ok(!fs.existsSync(path.join(root, 'utils/privacy.js')), '隐私那套处理已撤掉（登录时已强制同意）')
    for (const file of ['subpackages/device/bind/bind.js', 'subpackages/device/debug/debug.js']) {
      const code = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*\/\/.*$/gm, '')
      assert.ok(/await permission\.ensureScanReady\(\)/.test(code), `${file} 搜索前走四层检查`)
      assert.ok(!/title: '请先授权定位'/.test(code), `${file} 不再叠「请先授权定位」`)
      assert.ok(/bluetooth\.showErrorGuide\(error\)/.test(code), `${file} 搜索失败按层引导`)
    }
    checked('搜索 / 连接入口：走四层检查，不重复提示')
  }
  console.log(`scan-permission-layers: ${checks} groups passed`)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
