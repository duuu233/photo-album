// WiFi 版设备状态弹框（2026-12-04）：离线 / 已关机时各处操作不再 toast，改弹框。
//   ① utils/wifi-state-dialog（只在已离线 / 已关机时用）：离线「我知道了 / 重新联网」、已关机只有「我知道了」；
//      当前页有 #wifiStateDialog 组件就打开组件，没有退回 wx.showModal（一个按钮时不显示取消）；
//      「重新联网」进连接准备页，页面栈满时改 redirectTo；没有配置的状态不弹；
//   ② utils/wifi-status（只判断状态）：明确离线 / 已关机交给它，休眠 / 本地模式 / 查不到照旧 toast，在线主流程不变；
//      offerDialog(tip) 只认离线 / 关机提示；投屏严格口径 projectBlockedTip 明确离线给离线提示，其余不变；
//   ③ 弹框组件：按配置画按钮（一个 / 两个），「我知道了」先播退场再卸载，「重新联网」关框并跳转，退场期间连点不重复处理；
//   ④ 连接准备页：「下一步」进搜索设备页（之后走原配网流程），栈满改 redirectTo，转场期间连点被 tap-guard 挡住；
//   ⑤ 接入点：所有会触发弹框的页面都放了组件；示意图只标 LED / BUTTON / RESET 三处，SVG 不写字。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const RECONNECT_PAGE = '/subpackages/device/wifi-reconnect/wifi-reconnect'
let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }

// 小程序环境桩：页面栈、弹框、跳转都记到 state 里。
// 注意：沙箱里产生的数组原型与本进程不同，deepEqual 前一律用 Array.from 转成本进程数组
function makeEnv() {
  const state = { modals: [], navs: [], redirects: [], pages: [], navFail: false }
  const wx = {
    showLoading() {},
    hideLoading() {},
    showModal: options => state.modals.push(options),
    navigateTo: options => {
      state.navs.push(options.url)
      if (state.navFail && options.fail) options.fail({ errMsg: 'navigateTo:fail webview count limit exceed' })
    },
    redirectTo: options => state.redirects.push(options.url)
  }
  return { state, wx }
}

function loadStateDialog(env) {
  const sandbox = { module: { exports: {} }, wx: env.wx, getCurrentPages: () => env.state.pages }
  vm.runInNewContext(read('utils/wifi-state-dialog.js'), sandbox, { filename: 'wifi-state-dialog.js' })
  return sandbox.module.exports
}

// 当前页放了组件：记下每次 open 的状态
function pageWithDialog(opened) {
  return { selectComponent: id => (id === '#wifiStateDialog' ? { open: state => opened.push(state) } : null) }
}

// utils/wifi-status.js 按真实源码装配，wifi-state-dialog 也用真实源码，其余依赖用桩
function loadWifiStatus(env) {
  const toasts = []
  const reply = { online: null }
  const modules = {
    'iot-api': {
      getDeviceOnline: async () => {
        if (reply.online instanceof Error) throw reply.online
        return reply.online
      },
      getDeviceInfo: async () => ({})
    },
    toast: { show: value => toasts.push(value.title) },
    'wifi-state-dialog': loadStateDialog(env),
    battery: { normalizeBattery: () => null, getBatteryIcon: () => '' },
    signal: { rssiToLevel: () => 0 }
  }
  const sandbox = {
    module: { exports: {} },
    require: target => modules[target.split('/').at(-1)],
    console: { log() {}, warn() {} },
    wx: env.wx
  }
  vm.runInNewContext(read('utils/wifi-status.js'), sandbox, { filename: 'wifi-status.js' })
  return { wifiStatus: sandbox.module.exports, toasts, reply }
}

async function main() {
  {
    const env = makeEnv()
    const dialogs = loadStateDialog(env)
    assert.equal(dialogs.RECONNECT_PAGE, RECONNECT_PAGE)
    const offline = dialogs.DIALOGS.offline
    assert.equal(offline.title, '设备已离线')
    assert.equal(offline.content, '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。')
    assert.deepEqual(Array.from(offline.buttons, item => [item.text, item.type, item.url]), [['我知道了', 'cancel', ''], ['重新联网', 'primary', RECONNECT_PAGE]])
    const shutdown = dialogs.DIALOGS.shutdown
    assert.equal(shutdown.title, '设备已关机')
    assert.equal(shutdown.content, '设备已关机，请长按button3秒，开机后可继续操作。')
    assert.deepEqual(Array.from(shutdown.buttons, item => [item.text, item.type, item.url]), [['我知道了', 'primary', '']], '已关机只有一个「我知道了」')
    assert.ok(['sleeping', 'local', 'unknown', 'online', '', undefined].every(state => !dialogs.has(state)), '其余状态没有弹框')

    // 当前页没放组件：退回原生弹框
    assert.equal(dialogs.show('offline'), true)
    const modal = env.state.modals[0]
    assert.equal(modal.title, '设备已离线')
    assert.equal(modal.showCancel, true)
    assert.equal(modal.cancelText, '我知道了')
    assert.equal(modal.confirmText, '重新联网')
    modal.success({ confirm: false, cancel: true })
    assert.equal(env.state.navs.length, 0, '我知道了：只关框')
    modal.success({ confirm: true })
    assert.deepEqual(env.state.navs, [RECONNECT_PAGE], '重新联网：进连接准备页')
    env.state.navFail = true
    modal.success({ confirm: true })
    assert.deepEqual(env.state.redirects, [RECONNECT_PAGE], '页面栈满改 redirectTo')
    env.state.navFail = false

    assert.equal(dialogs.show('shutdown'), true)
    const shutdownModal = env.state.modals[1]
    assert.equal(shutdownModal.title, '设备已关机')
    assert.equal(shutdownModal.content, '设备已关机，请长按button3秒，开机后可继续操作。')
    assert.equal(shutdownModal.showCancel, false, '已关机只有一个按钮')
    assert.equal(shutdownModal.confirmText, '我知道了')
    const navCount = env.state.navs.length
    shutdownModal.success({ confirm: true })
    assert.equal(env.state.navs.length, navCount, '已关机「我知道了」不跳转')

    assert.equal(dialogs.show('sleeping'), false, '没有配置的状态不弹')
    assert.equal(env.state.modals.length, 2)

    // 当前页放了组件：打开组件，不用原生弹框
    const opened = []
    env.state.pages = [pageWithDialog(opened)]
    dialogs.show('offline')
    dialogs.show('shutdown')
    assert.deepEqual(opened, ['offline', 'shutdown'], '当前页有组件就打开组件')
    assert.equal(env.state.modals.length, 2, '有组件不再用原生弹框')
    env.state.pages = [{ selectComponent: () => null }]
    dialogs.show('shutdown')
    assert.equal(env.state.modals.length, 3, '页面没放组件仍能弹（原生弹框）')
    checked('wifi-state-dialog：离线两个按钮、已关机一个按钮，组件优先、原生弹框兜底')
  }
  {
    const env = makeEnv()
    const { wifiStatus, toasts, reply } = loadWifiStatus(env)
    const opened = []
    env.state.pages = [pageWithDialog(opened)]
    reply.online = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, '', { fresh: true }), false, '现查离线拦下')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'offline'), false, '已知离线拦下')
    assert.equal(await wifiStatus.ensureOnline({ productDeviceId: 'X' }), false, '投屏选设备入口拦下')
    reply.online = { online: false, status: 'SHUTDOWN' }
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, '', { fresh: true }), false, '现查已关机拦下')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'shutdown'), false, '已知已关机拦下')
    assert.equal(await wifiStatus.ensureOnline({ productDeviceId: 'X' }), false)
    assert.deepEqual(opened, ['offline', 'offline', 'offline', 'shutdown', 'shutdown', 'shutdown'], '离线 / 已关机都弹对应的框')
    assert.equal(toasts.length, 0, '离线 / 已关机不再 toast')
    for (const [status, tip] of [['sleeping', wifiStatus.SLEEPING_TIP], ['local', wifiStatus.LOCAL_TIP]]) {
      assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, status), false)
      assert.equal(toasts.at(-1), tip, `${status} 照旧 toast`)
    }
    reply.online = new Error('503')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'unknown'), false)
    assert.equal(toasts.at(-1), wifiStatus.NOT_ONLINE_TIP, '查不到照旧 toast「设备不在线」')
    reply.online = { online: true, status: 'ONLINE' }
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'online'), true, '在线主流程不受影响')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, '', { fresh: true }), true)
    assert.equal(await wifiStatus.ensureOnline({ productDeviceId: 'X' }), true)
    assert.equal(opened.length, 6, '只有明确离线 / 已关机才弹框')

    assert.equal(wifiStatus.offerDialog(wifiStatus.OFFLINE_TIP), true, '离线提示：弹离线框')
    assert.equal(wifiStatus.offerDialog(wifiStatus.SHUTDOWN_TIP), true, '关机提示：弹关机框')
    assert.deepEqual(opened.slice(6), ['offline', 'shutdown'])
    for (const tip of [wifiStatus.SLEEPING_TIP, wifiStatus.LOCAL_TIP, wifiStatus.NOT_ONLINE_TIP, '保存失败，请稍后重试', '', undefined, 'toString']) {
      assert.equal(wifiStatus.offerDialog(tip), false, `其余提示交回页面：${tip}`)
    }
    assert.equal(opened.length, 8, '其余提示不弹框')

    reply.online = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.OFFLINE_TIP, '投屏严格口径：明确离线给离线提示')
    reply.online = { online: false, status: 'SHUTDOWN' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.SHUTDOWN_TIP, '已关机给关机提示（原样）')
    reply.online = { online: false, status: 'LOCAL_TF' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.NOT_ONLINE_TIP, '本地模式仍是「设备不在线」')
    reply.online = new Error('503')
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.NOT_ONLINE_TIP, '查不到仍是「设备不在线」')
    reply.online = { online: true, status: 'ONLINE' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), '', '在线照常放行')
    assert.equal(opened.length, 8, 'projectBlockedTip 只给文案，不自己弹框')
    checked('wifi-status：离线 / 已关机交给弹框，其余提示与在线主流程不变')
  }
  {
    const env = makeEnv()
    const modules = { 'wifi-state-dialog': loadStateDialog(env) }
    let definition
    const timers = []
    vm.runInNewContext(read('components/wifi-state-dialog/wifi-state-dialog.js'), {
      require: target => modules[target.split('/').at(-1)],
      Component: value => { definition = value },
      setTimeout: fn => { timers.push(fn); return timers.length },
      clearTimeout() {}
    }, { filename: 'wifi-state-dialog.js' })
    const dialog = Object.assign({ data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values) } }, definition.methods)
    const tap = index => dialog.tapButton({ currentTarget: { dataset: { index } } })
    assert.equal(dialog.data.visible, false)
    tap(0)
    assert.equal(env.state.navs.length, 0, '没打开时点不处理')
    dialog.open('sleeping')
    assert.equal(dialog.data.visible, false, '没有配置的状态不打开')

    dialog.open('shutdown')
    assert.equal(dialog.data.visible, true)
    assert.equal(dialog.data.title, '设备已关机', '内容取自 wifi-state-dialog')
    assert.equal(dialog.data.icon, '/assets/images/device-power-off.svg')
    assert.deepEqual(Array.from(dialog.data.buttons, item => item.text), ['我知道了'], '已关机一个按钮')
    tap(0)
    assert.equal(dialog.data.closing, true, '我知道了：先播退场动画')
    assert.equal(env.state.navs.length, 0, '我知道了不跳转')
    timers.shift()()
    assert.equal(dialog.data.visible, false, '动画后卸载')

    dialog.open('offline')
    dialog.open('offline')
    assert.equal(dialog.data.visible, true, '重复打开只保持打开')
    assert.equal(dialog.data.title, '设备已离线')
    assert.equal(dialog.data.icon, '/assets/images/wifi-offline.svg')
    assert.deepEqual(Array.from(dialog.data.buttons, item => [item.text, item.type]), [['我知道了', 'cancel'], ['重新联网', 'primary']])
    dialog.close()
    assert.equal(dialog.data.closing, true, '点遮罩：先播退场动画')
    timers.shift()()
    assert.equal(dialog.data.visible, false)

    dialog.open('offline')
    tap(1)
    tap(1)
    assert.deepEqual(env.state.navs, [RECONNECT_PAGE], '重新联网：跳一次，退场期间连点不重复跳')
    assert.equal(dialog.data.closing, true, '同时关框')
    checked('状态弹框组件：一个 / 两个按钮、退场、重新联网跳转')
  }
  {
    let definition
    const navs = []
    const redirects = []
    let navFail = false
    const modules = {
      system: { getLayoutMetrics: () => ({ statusBarHeight: 44, safeBottom: 34 }) },
      'fold-adapt': { adapt: value => value },
      'tap-guard': require('../utils/tap-guard')
    }
    vm.runInNewContext(read('subpackages/device/wifi-reconnect/wifi-reconnect.js'), {
      require: target => modules[target.split('/').at(-1)],
      Page: value => { definition = value },
      wx: {
        navigateTo: options => {
          navs.push(options.url)
          if (navFail && options.fail) options.fail({})
        },
        redirectTo: options => redirects.push(options.url)
      }
    }, { filename: 'wifi-reconnect.js' })
    const page = Object.assign({}, definition, { data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values) } })
    page.onLoad({})
    assert.equal(page.data.statusBarHeight, 44)
    assert.equal(page.data.helpOpen, true, '「设备没有进入联网模式？」默认展开')
    page.toggleHelp()
    assert.equal(page.data.helpOpen, false, '可收起')
    await page.goSearch()
    await page.goSearch()
    assert.deepEqual(navs, ['/subpackages/device/bind/bind'], '下一步进搜索设备页，转场期间连点被挡住')
    page.__tapGuard = {} // 模拟冷却已过
    navFail = true
    await page.goSearch()
    assert.deepEqual(redirects, ['/subpackages/device/bind/bind'], '页面栈满改 redirectTo')
    checked('连接准备页：下一步进搜索设备页')
  }
  {
    const app = JSON.parse(read('app.json'))
    assert.equal(app.usingComponents['wifi-state-dialog'], '/components/wifi-state-dialog/wifi-state-dialog', '状态弹框全局注册')
    const device = app.subpackages.find(item => item.root === 'subpackages/device')
    assert.ok(device.pages.includes('wifi-reconnect/wifi-reconnect'), '连接准备页已注册')
    // 会触发弹框的页面都要放组件：没放会退回原生弹框，版式对不上
    const pages = app.pages.slice()
    app.subpackages.forEach(pkg => pkg.pages.forEach(page => pages.push(`${pkg.root}/${page}`)))
    const trigger = /wifiStatus\.(requireOnline|ensureOnline|offerDialog)\(|stateDialog\.show\(/
    const sourceOf = page => {
      // 预览页逻辑在 preview-page.js（preview.js 只负责注册）
      const files = [`${page}.js`, `${page}-page.js`].map(file => path.join(root, file)).filter(file => fs.existsSync(file))
      return files.map(file => fs.readFileSync(file, 'utf8')).join('\n')
    }
    const triggers = pages.filter(page => trigger.test(sourceOf(page)))
    const expected = [
      'pages/home/home',
      'subpackages/device/list/list',
      'subpackages/device/wifi-detail/wifi-detail',
      'subpackages/device/wifi-info/wifi-info',
      'subpackages/device/wifi-tf/wifi-tf',
      'subpackages/device/wifi-slideshow/wifi-slideshow',
      'subpackages/device/wifi-sleep/wifi-sleep',
      'subpackages/device/wifi-ota/wifi-ota',
      'subpackages/album/list/list',
      'subpackages/projection/preview/preview',
      'subpackages/projection/wifi-result/wifi-result',
      'subpackages/ai/chat/chat',
      'subpackages/gallery/detail/detail'
    ]
    assert.deepEqual(expected.filter(page => !triggers.includes(page)), [], '这些页面都接入了状态弹框')
    const missing = triggers.filter(page => !/<wifi-state-dialog id="wifiStateDialog"><\/wifi-state-dialog>/.test(read(`${page}.wxml`)))
    assert.deepEqual(missing, [], '会触发弹框的页面都放了组件')

    const tpl = read('subpackages/device/wifi-reconnect/wifi-reconnect.wxml')
    assert.deepEqual([...tpl.matchAll(/class="figure-label__en">([^<]+)<\/text>/g)].map(match => match[1]), ['LED', 'BUTTON', 'RESET'], '示意图只标三处')
    assert.ok(/<image class="figure-art" src="\/assets\/images\/wifi-reconnect-device\.svg"/.test(tpl), '示意图')
    assert.ok(!/<text/.test(read('assets/images/wifi-reconnect-device.svg')), 'SVG 不写字（标注在模板里）')
    assert.ok(['快速连按设备按钮两次', '确认设备已进入联网模式', '蓝色缓慢闪烁', '配网指引图', '设备没有进入联网模式？'].every(text => tpl.indexOf(text) > -1), '步骤与排查说明')
    assert.ok(/bindtap="goSearch">下一步</.test(tpl), '下一步按钮')
    assert.ok(/<debug-log><\/debug-log>/.test(tpl), '日志浮窗')
    const dialogTpl = read('components/wifi-state-dialog/wifi-state-dialog.wxml')
    assert.ok(/wx:for="\{\{buttons\}\}"[^>]*bindtap="tapButton">\{\{item\.text\}\}/.test(dialogTpl), '按钮按配置画')
    assert.ok(/buttons\.length === 1 \? 'is-single' : ''/.test(dialogTpl), '一个按钮时占满一行')
    ;['assets/images/wifi-offline.svg', 'assets/images/device-power-off.svg'].forEach(icon => assert.ok(fs.existsSync(path.join(root, icon)), `${icon} 存在`))
    assert.ok(!/RECONNECT_PAGE|showModal|navigateTo/.test(read('utils/wifi-status.js')), 'wifi-status 只判断状态，弹框与跳转都在 wifi-state-dialog')
    checked('注册、接入点与模板')
  }
  console.log(`wifi-state-dialog: ${checks} groups passed`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
