// WiFi 版设备离线重新联网（2026-12-04）：
//   ① utils/wifi-reconnect（流程入口，只在已离线时用）：当前页有 #offlineDialog 组件就打开组件，没有退回 wx.showModal；
//      「重新联网」进连接准备页，页面栈满时改 redirectTo；文案与地址只在这里定义；
//   ② utils/wifi-status（只判断状态）：明确离线交给 wifi-reconnect，休眠 / 关机 / 本地模式 / 查不到照旧 toast；
//      offerReconnect(tip) 只认离线提示；投屏严格口径 projectBlockedTip 明确离线给离线提示，其余不变；
//   ③ 离线弹框组件：文案取自 wifi-reconnect，「我知道了」先播退场再卸载，「重新联网」关框并跳转，退场期间连点不重复跳；
//   ④ 连接准备页：「下一步」进搜索设备页（之后走原配网流程），栈满改 redirectTo，转场期间连点被 tap-guard 挡住；
//   ⑤ 接入点：所有会触发离线弹框的页面都放了组件；示意图只标 LED / BUTTON / RESET 三处，SVG 不写字。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }

// 小程序环境桩：页面栈、弹框、跳转都记到 state 里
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

function loadReconnect(env) {
  const sandbox = { module: { exports: {} }, wx: env.wx, getCurrentPages: () => env.state.pages }
  vm.runInNewContext(read('utils/wifi-reconnect.js'), sandbox, { filename: 'wifi-reconnect.js' })
  return sandbox.module.exports
}

// utils/wifi-status.js 按真实源码装配，wifi-reconnect 也用真实源码，其余依赖用桩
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
    'wifi-reconnect': loadReconnect(env),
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
    const reconnect = loadReconnect(env)
    assert.equal(reconnect.PAGE_URL, '/subpackages/device/wifi-reconnect/wifi-reconnect')
    assert.deepEqual(Object.assign({}, reconnect.TEXT), {
      title: '设备已离线',
      content: '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。',
      cancelText: '我知道了',
      confirmText: '重新联网'
    })
    reconnect.showDialog()
    assert.equal(env.state.modals.length, 1, '当前页没有组件时退回 wx.showModal')
    const modal = env.state.modals[0]
    assert.equal(modal.title, '设备已离线')
    assert.equal(modal.cancelText, '我知道了')
    assert.equal(modal.confirmText, '重新联网')
    modal.success({ confirm: false, cancel: true })
    assert.equal(env.state.navs.length, 0, '我知道了：只关框')
    modal.success({ confirm: true })
    assert.deepEqual(env.state.navs, [reconnect.PAGE_URL], '重新联网：进连接准备页')
    env.state.navFail = true
    modal.success({ confirm: true })
    assert.deepEqual(env.state.redirects, [reconnect.PAGE_URL], '页面栈满改 redirectTo')

    let opened = 0
    env.state.pages = [{ selectComponent: id => (id === '#offlineDialog' ? { open: () => { opened++ } } : null) }]
    reconnect.showDialog()
    assert.equal(opened, 1, '当前页有组件就打开组件')
    assert.equal(env.state.modals.length, 1, '有组件不再用原生弹框')
    env.state.pages = [{ selectComponent: () => null }]
    reconnect.showDialog()
    assert.equal(env.state.modals.length, 2, '页面没放组件仍能弹（原生弹框）')
    checked('wifi-reconnect：组件优先、原生弹框兜底、重新联网跳转')
  }
  {
    const env = makeEnv()
    const { wifiStatus, toasts, reply } = loadWifiStatus(env)
    let opened = 0
    env.state.pages = [{ selectComponent: id => (id === '#offlineDialog' ? { open: () => { opened++ } } : null) }]
    reply.online = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, '', { fresh: true }), false, '现查离线拦下')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'offline'), false, '已知离线拦下')
    assert.equal(await wifiStatus.ensureOnline({ productDeviceId: 'X' }), false, '投屏选设备入口拦下')
    assert.equal(opened, 3, '三处都弹离线框')
    assert.equal(toasts.length, 0, '离线不再 toast')
    for (const [status, tip] of [['sleeping', wifiStatus.SLEEPING_TIP], ['shutdown', wifiStatus.SHUTDOWN_TIP], ['local', wifiStatus.LOCAL_TIP]]) {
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
    assert.equal(opened, 3, '只有明确离线才弹框')

    assert.equal(wifiStatus.offerReconnect(wifiStatus.OFFLINE_TIP), true, '离线提示：弹框')
    assert.equal(opened, 4)
    for (const tip of [wifiStatus.SLEEPING_TIP, wifiStatus.SHUTDOWN_TIP, wifiStatus.LOCAL_TIP, wifiStatus.NOT_ONLINE_TIP, '保存失败，请稍后重试', '', undefined]) {
      assert.equal(wifiStatus.offerReconnect(tip), false, `其余提示交回页面：${tip}`)
    }
    assert.equal(opened, 4, '其余提示不弹框')

    reply.online = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.OFFLINE_TIP, '投屏严格口径：明确离线给离线提示')
    reply.online = { online: false, status: 'LOCAL_TF' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.NOT_ONLINE_TIP, '本地模式仍是「设备不在线」')
    reply.online = new Error('503')
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), wifiStatus.NOT_ONLINE_TIP, '查不到仍是「设备不在线」')
    reply.online = { online: true, status: 'ONLINE' }
    assert.equal(await wifiStatus.projectBlockedTip({ productDeviceId: 'X' }), '', '在线照常放行')
    assert.equal(opened, 4, 'projectBlockedTip 只给文案，不自己弹框')
    checked('wifi-status：明确离线交给 wifi-reconnect，其余提示与在线主流程不变')
  }
  {
    const env = makeEnv()
    const modules = { 'wifi-reconnect': loadReconnect(env) }
    let definition
    const timers = []
    vm.runInNewContext(read('components/offline-dialog/offline-dialog.js'), {
      require: target => modules[target.split('/').at(-1)],
      Component: value => { definition = value },
      setTimeout: fn => { timers.push(fn); return timers.length },
      clearTimeout() {}
    }, { filename: 'offline-dialog.js' })
    const dialog = Object.assign({ data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values) } }, definition.methods)
    assert.equal(dialog.data.visible, false)
    assert.equal(dialog.data.title, '设备已离线', '文案取自 wifi-reconnect')
    assert.equal(dialog.data.cancelText, '我知道了')
    assert.equal(dialog.data.confirmText, '重新联网')
    dialog.confirm()
    assert.equal(env.state.navs.length, 0, '没打开时点不跳')
    dialog.open()
    dialog.open()
    assert.equal(dialog.data.visible, true, '重复打开只保持打开')
    dialog.close()
    assert.equal(dialog.data.closing, true, '先播退场动画')
    assert.equal(dialog.data.visible, true)
    timers.shift()()
    assert.equal(dialog.data.visible, false, '动画后卸载')
    dialog.open()
    dialog.confirm()
    dialog.confirm()
    assert.deepEqual(env.state.navs, ['/subpackages/device/wifi-reconnect/wifi-reconnect'], '重新联网：跳一次，退场期间连点不重复跳')
    assert.equal(dialog.data.closing, true, '同时关框')
    checked('离线弹框组件：打开、退场、重新联网跳转')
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
    assert.equal(app.usingComponents['offline-dialog'], '/components/offline-dialog/offline-dialog', '离线弹框全局注册')
    const device = app.subpackages.find(item => item.root === 'subpackages/device')
    assert.ok(device.pages.includes('wifi-reconnect/wifi-reconnect'), '连接准备页已注册')
    // 会触发离线弹框的页面都要放组件：没放会退回原生弹框，版式对不上
    const pages = app.pages.slice()
    app.subpackages.forEach(pkg => pkg.pages.forEach(page => pages.push(`${pkg.root}/${page}`)))
    const trigger = /wifiStatus\.(requireOnline|ensureOnline|offerReconnect)\(|wifiReconnect\.showDialog\(/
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
    assert.deepEqual(expected.filter(page => !triggers.includes(page)), [], '这些页面都接入了离线弹框')
    const missing = triggers.filter(page => !/<offline-dialog id="offlineDialog"><\/offline-dialog>/.test(read(`${page}.wxml`)))
    assert.deepEqual(missing, [], '会触发离线弹框的页面都放了组件')

    const tpl = read('subpackages/device/wifi-reconnect/wifi-reconnect.wxml')
    assert.deepEqual([...tpl.matchAll(/class="figure-label__en">([^<]+)<\/text>/g)].map(match => match[1]), ['LED', 'BUTTON', 'RESET'], '示意图只标三处')
    assert.ok(/<image class="figure-art" src="\/assets\/images\/wifi-reconnect-device\.svg"/.test(tpl), '示意图')
    assert.ok(!/<text/.test(read('assets/images/wifi-reconnect-device.svg')), 'SVG 不写字（标注在模板里）')
    assert.ok(['快速连按设备按钮两次', '确认设备已进入联网模式', '蓝色缓慢闪烁', '配网指引图', '设备没有进入联网模式？'].every(text => tpl.indexOf(text) > -1), '步骤与排查说明')
    assert.ok(/bindtap="goSearch">下一步</.test(tpl), '下一步按钮')
    assert.ok(/<debug-log><\/debug-log>/.test(tpl), '日志浮窗')
    const dialogTpl = read('components/offline-dialog/offline-dialog.wxml')
    assert.ok(/bindtap="close">\{\{cancelText\}\}/.test(dialogTpl) && /bindtap="confirm">\{\{confirmText\}\}/.test(dialogTpl), '弹框两个按钮')
    assert.ok(!/RECONNECT_PAGE|showModal|navigateTo/.test(read('utils/wifi-status.js')), 'wifi-status 只判断状态，弹框与跳转都在 wifi-reconnect')
    checked('注册、接入点与模板')
  }
  console.log(`wifi-reconnect: ${checks} groups passed`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
