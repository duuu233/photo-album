// 「提示没有位置 / 蓝牙权限，授权了也还是提示」紧急修复（2026-12-12）：
//   ① 微信隐私保护拦截（errno 104 未同意 / 112 后台未声明）单独识别，弹隐私引导，不再说成「没授权」；
//   ② 蓝牙报错先判隐私：「privacy permission is not authorized」含 authorized，以前被「小程序蓝牙授权被拒」吃掉；
//   ③ 定位：已授权却取不到位置时按真实原因提示（隐私 / 手机定位没开 / 超时），不再一律「请先授权定位」，调用方不再叠提示；
//   ④ 原始报错写控制台 + 实时日志。
// 用真实的 utils/privacy、permission、bluetooth、active-device，wx / getCurrentPages 用全局桩。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.join(__dirname, '..')
let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }

// ── 全局 wx 桩：每个场景改 behavior，记录弹框 / toast / 实时日志 ──
const log = { modals: [], toasts: [], rt: [], openSetting: 0, getLocation: 0, authorize: 0, requirePrivacy: 0 }
let behavior = {}
function reset(next) {
  behavior = next || {}
  log.modals.length = 0
  log.toasts.length = 0
  log.rt.length = 0
  log.openSetting = 0
  log.getLocation = 0
  log.authorize = 0
  log.requirePrivacy = 0
}
global.getCurrentPages = () => []
global.wx = {
  showModal(options) {
    log.modals.push(options.title)
    const confirm = behavior.modalConfirm === true
    options.success && options.success({ confirm, cancel: !confirm })
  },
  showToast(options) { log.toasts.push(options.title) },
  hideToast() {},
  getSetting(options) { options.success({ authSetting: { 'scope.userLocation': !!behavior.authorized } }) },
  authorize(options) {
    log.authorize++
    if (behavior.authorizeError) options.fail(behavior.authorizeError)
    else options.success({})
  },
  openSetting(options) {
    log.openSetting++
    options.success({ authSetting: { 'scope.userLocation': !!behavior.grantInSetting } })
  },
  getLocation(options) {
    log.getLocation++
    if (behavior.locationError) options.fail(behavior.locationError)
    else options.success({ latitude: 22.5, longitude: 114 })
  },
  getPrivacySetting(options) { options.success({ needAuthorization: !!behavior.needPrivacy }) },
  requirePrivacyAuthorize(options) {
    log.requirePrivacy++
    if (behavior.privacyAgree) options.success({})
    else options.fail({ errMsg: 'requirePrivacyAuthorize:fail privacy permission is not authorized', errno: 104 })
  },
  getRealtimeLogManager() {
    return { warn: (...args) => log.rt.push(args.join(' ')), addFilterMsg() {} }
  }
}

const privacy = require('../utils/privacy')
const permission = require('../utils/permission')

async function main() {
  {
    assert.equal(privacy.privacyCodeOf({ errMsg: 'openBluetoothAdapter:fail privacy permission is not authorized', errno: 104 }), 'PRIVACY_NOT_AGREED')
    assert.equal(privacy.privacyCodeOf({ errMsg: 'getLocation:fail privacy permission is not authorized' }), 'PRIVACY_NOT_AGREED', '不带 errno 也认原文')
    assert.equal(privacy.privacyCodeOf({ errMsg: 'getLocation:fail api scope is not declared in the privacy agreement', errno: 112 }), 'PRIVACY_NOT_DECLARED')
    assert.equal(privacy.privacyCodeOf({ errno: 112 }), 'PRIVACY_NOT_DECLARED')
    assert.equal(privacy.privacyCodeOf({ errMsg: 'openBluetoothAdapter:fail auth deny' }), '', '真正的授权被拒不是隐私类')
    assert.equal(privacy.privacyCodeOf(null), '')
    checked('隐私类报错识别：errno 104 / 112 与原文')
  }
  {
    // 蓝牙：用真实 bluetooth.js（依赖里只有 privacy / realtime-log 用真模块，其余给空桩）
    const modules = { './privacy': privacy, './realtime-log': require('../utils/realtime-log') }
    const run = error => {
      const sandbox = { module: { exports: {} }, require: target => modules[target] || {}, console: { log() {}, warn() {} }, setTimeout, clearTimeout,
        wx: { openBluetoothAdapter: options => options.fail(error) } }
      vm.runInNewContext(fs.readFileSync(path.join(root, 'utils/bluetooth.js'), 'utf8'), sandbox, { filename: 'bluetooth.js' })
      return sandbox.module.exports.openAdapter().then(() => null, err => err)
    }
    reset()
    const privacyErr = await run({ errMsg: 'openBluetoothAdapter:fail privacy permission is not authorized', errno: 104 })
    assert.equal(privacyErr.code, 'PRIVACY_NOT_AGREED', '隐私未同意不再被当成「小程序蓝牙授权被拒」')
    assert.ok(log.rt.some(line => line.includes('privacy permission is not authorized') && line.includes('errno=104')), '原始报错写进实时日志')
    assert.equal((await run({ errMsg: 'openBluetoothAdapter:fail api scope is not declared in the privacy agreement', errno: 112 })).code, 'PRIVACY_NOT_DECLARED')
    assert.equal((await run({ errMsg: 'openBluetoothAdapter:fail auth deny' })).code, 'MP_BLUETOOTH_DENIED', '真正的小程序蓝牙授权被拒照旧')
    assert.equal((await run({ errMsg: 'openBluetoothAdapter:fail not available', errCode: 10001 })).code, 'UNAVAILABLE', '蓝牙没开照旧')
    assert.equal((await run({ errMsg: 'openBluetoothAdapter:fail system permission denied' })).code, 'PERMISSION_DENIED', '系统附近设备权限照旧')
    checked('蓝牙报错先判隐私，其余分类不变')
  }
  {
    reset({ authorized: true })
    const location = await permission.getCurrentLocation()
    assert.equal(location.latitude, 22.5, '正常情况拿到位置')
    assert.deepEqual(log.modals, [])
    assert.deepEqual(log.toasts, [])

    reset({ needPrivacy: true, privacyAgree: true, authorized: true })
    assert.ok(await permission.getCurrentLocation(), '需要同意隐私时先拉起微信隐私弹窗，同意后继续')
    assert.equal(log.requirePrivacy, 1)

    reset({ needPrivacy: true, privacyAgree: false, authorized: true })
    assert.equal(await permission.getCurrentLocation(), null)
    assert.deepEqual(log.modals, ['需要同意隐私保护指引'], '没同意：弹隐私引导，不弹「需要授权」')
    assert.equal(log.getLocation, 0, '没同意不再往下取位置')
    assert.deepEqual(log.toasts, [], '不再叠「请先授权定位」')
    checked('定位：先确认隐私保护指引已同意')
  }
  {
    reset({ authorized: true, locationError: { errMsg: 'getLocation:fail privacy permission is not authorized', errno: 104 } })
    assert.equal(await permission.getCurrentLocation(), null)
    assert.deepEqual(log.modals, ['需要同意隐私保护指引'], '已授权、取位置被隐私拦截：隐私引导')
    assert.equal(log.openSetting, 0, '不再把用户引去设置页开权限')
    assert.ok(log.rt.some(line => line.includes('取位置失败') && line.includes('errno=104')), '原始报错写进实时日志')

    reset({ authorized: true, locationError: { errMsg: 'getLocation:fail system permission denied' } })
    assert.equal(await permission.getCurrentLocation(), null)
    assert.deepEqual(log.modals, ['请开启手机定位'], '手机定位没开 / 没给微信：提示开定位')

    reset({ authorized: true, locationError: { errMsg: 'getLocation:fail:ERROR_NOCELL&WIFI_LOCATIONSWITCHOFF' } })
    await permission.getCurrentLocation()
    assert.deepEqual(log.modals, ['请开启手机定位'])

    reset({ authorized: true, locationError: { errMsg: 'getLocation:fail timeout' } })
    await permission.getCurrentLocation()
    assert.deepEqual(log.toasts, ['小程序-定位超时，请稍后重试'])
    assert.deepEqual(log.modals, [])

    reset({ authorized: true, locationError: { errMsg: 'getLocation:fail unknown' } })
    await permission.getCurrentLocation()
    assert.equal(log.toasts.length, 1)
    assert.ok(!/请先授权/.test(log.toasts[0]), '已授权取不到位置不再说「请先授权」')
    checked('定位：已授权却取不到位置按真实原因提示')
  }
  {
    reset({ authorized: false, authorizeError: { errMsg: 'authorize:fail api scope is not declared in the privacy agreement', errno: 112 } })
    assert.equal(await permission.getCurrentLocation(), null)
    assert.deepEqual(log.modals, ['暂时无法使用'], '后台隐私指引没声明：提示联系客服')
    assert.equal(log.openSetting, 0)

    reset({ authorized: false, authorizeError: { errMsg: 'authorize:fail auth deny' }, modalConfirm: false })
    assert.equal(await permission.getCurrentLocation(), null)
    assert.deepEqual(log.modals, ['需要授权'], '真正没授权：照旧引导去设置')
    assert.deepEqual(log.toasts, ['小程序-未授权位置信息，无法搜索附近设备'])

    reset({ authorized: false, authorizeError: { errMsg: 'authorize:fail auth deny' }, modalConfirm: true, grantInSetting: true })
    assert.ok(await permission.getCurrentLocation(), '去设置页打开后继续取位置')
    assert.equal(log.openSetting, 1)
    checked('授权：隐私拦截不再引导去设置页，真正被拒照旧')
  }
  {
    const activeDevice = require('../utils/active-device')
    reset()
    activeDevice.showConnectError(Object.assign(new Error('未获取到位置，无法搜索设备'), { code: 'LOCATION_UNAVAILABLE', handled: true }))
    assert.deepEqual(log.modals, [])
    assert.deepEqual(log.toasts, [], '原因已就地提示过的不再叠提示')
    activeDevice.showConnectError(Object.assign(new Error('x'), { code: 'PRIVACY_NOT_AGREED' }))
    assert.deepEqual(log.modals, ['需要同意隐私保护指引'], '连接失败遇隐私拦截弹隐私引导')
    const source = fs.readFileSync(path.join(root, 'utils/active-device.js'), 'utf8')
    assert.ok(!source.includes("throw new Error('请先授权定位后再连接')"), '连接前取不到位置不再抛笼统的「请先授权定位」')
    for (const file of ['subpackages/device/bind/bind.js', 'subpackages/device/debug/debug.js']) {
      const code = fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*\/\/.*$/gm, '')
      assert.ok(!/title: '请先授权定位'/.test(code), `${file} 不再叠「请先授权定位」`)
      assert.ok(/bluetooth\.showErrorGuide\(error\)/.test(code), `${file} 搜索失败走统一引导（含隐私）`)
    }
    checked('连接 / 搜索页：不重复提示，隐私拦截有引导')
  }
  console.log(`privacy-permission: ${checks} groups passed`)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
