// WiFi 版设备离线重新联网（2026-12-04）：
//   ① 点击入口明确离线：不再 toast，弹「设备已离线」框（我知道了 / 重新联网）；当前页有 #offlineDialog 组件就用组件，
//      没有退回 wx.showModal；「重新联网」进连接准备页，页面栈满时改 redirectTo；休眠 / 关机 / 本地模式 / 查不到照旧 toast；
//   ② 离线弹框组件：open 带文案与跳转地址，「我知道了」先播退场再卸载，「重新联网」关框并跳转；
//   ③ 连接准备页：「下一步」进搜索设备页（之后走原配网流程），栈满改 redirectTo；「设备没有进入联网模式？」默认展开可收起；
//   ④ 注册与模板：页面 / 组件已在 app.json 注册，调 requireOnline / ensureOnline 的页面都放了组件，
//      示意图只标 LED / BUTTON / RESET 三处，SVG 不写字。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }

// utils/wifi-status.js 按真实源码装配，依赖用桩；getCurrentPages / wx 由每个用例控制
function loadWifiStatus() {
  const state = { toasts: [], modals: [], navs: [], redirects: [], pages: [], onlineReply: null, navFail: false }
  const modules = {
    'iot-api': {
      getDeviceOnline: async () => {
        if (state.onlineReply instanceof Error) throw state.onlineReply
        return state.onlineReply
      },
      getDeviceInfo: async () => ({})
    },
    toast: { show: value => state.toasts.push(value.title) },
    battery: { normalizeBattery: () => null, getBatteryIcon: () => '' },
    signal: { rssiToLevel: () => 0 }
  }
  const sandbox = {
    module: { exports: {} },
    require: target => modules[target.split('/').at(-1)],
    console: { log() {}, warn() {} },
    getCurrentPages: () => state.pages,
    wx: {
      showLoading() {},
      hideLoading() {},
      showModal: options => state.modals.push(options),
      navigateTo: options => {
        state.navs.push(options.url)
        if (state.navFail && options.fail) options.fail({ errMsg: 'navigateTo:fail webview count limit exceed' })
      },
      redirectTo: options => state.redirects.push(options.url)
    }
  }
  vm.runInNewContext(read('utils/wifi-status.js'), sandbox, { filename: 'wifi-status.js' })
  return { wifiStatus: sandbox.module.exports, state }
}

async function main() {
  {
    const { wifiStatus, state } = loadWifiStatus()
    assert.equal(wifiStatus.RECONNECT_PAGE, '/subpackages/device/wifi-reconnect/wifi-reconnect')
    state.onlineReply = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, '', { fresh: true }), false, '现查离线拦下')
    assert.equal(state.toasts.length, 0, '不再 toast')
    assert.equal(state.modals.length, 1, '当前页没有组件时退回 wx.showModal')
    const modal = state.modals[0]
    assert.equal(modal.title, '设备已离线')
    assert.equal(modal.content, '当前设备已离线，请检查网络。如果设备网络环境已更换，请重新为设备配网。')
    assert.equal(modal.cancelText, '我知道了')
    assert.equal(modal.confirmText, '重新联网')
    modal.success({ confirm: false, cancel: true })
    assert.equal(state.navs.length, 0, '我知道了：只关框')
    modal.success({ confirm: true })
    assert.deepEqual(state.navs, [wifiStatus.RECONNECT_PAGE], '重新联网：进连接准备页')
    state.navFail = true
    modal.success({ confirm: true })
    assert.deepEqual(state.redirects, [wifiStatus.RECONNECT_PAGE], '页面栈满改 redirectTo')
    checked('离线弹框：退回原生弹框，重新联网进连接准备页')
  }
  {
    const { wifiStatus, state } = loadWifiStatus()
    const opened = []
    state.pages = [{ selectComponent: id => (id === '#offlineDialog' ? { open: options => opened.push(options) } : null) }]
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'offline'), false, '已知离线拦下')
    assert.equal(state.modals.length, 0, '有组件就不用原生弹框')
    assert.equal(opened.length, 1)
    assert.equal(opened[0].url, wifiStatus.RECONNECT_PAGE, '跳转地址交给组件')
    assert.equal(opened[0].title, '设备已离线')
    assert.equal(opened[0].cancelText, '我知道了')
    assert.equal(opened[0].confirmText, '重新联网')
    state.onlineReply = { online: false, status: 'OFFLINE' }
    assert.equal(await wifiStatus.ensureOnline({ productDeviceId: 'X' }), false, '投屏选设备入口同样拦下')
    assert.equal(opened.length, 2, '投屏选设备入口同样弹离线框')
    for (const [status, tip] of [['sleeping', wifiStatus.SLEEPING_TIP], ['shutdown', wifiStatus.SHUTDOWN_TIP], ['local', wifiStatus.LOCAL_TIP]]) {
      assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, status), false)
      assert.equal(state.toasts.at(-1), tip, `${status} 照旧 toast`)
    }
    state.onlineReply = new Error('503')
    assert.equal(await wifiStatus.requireOnline({ productDeviceId: 'X' }, 'unknown'), false)
    assert.equal(state.toasts.at(-1), wifiStatus.NOT_ONLINE_TIP, '查不到照旧 toast「设备不在线」')
    assert.equal(opened.length, 2, '只有明确离线才弹框')
    checked('离线弹框：当前页有组件就用组件，只有明确离线才弹')
  }
  {
    let definition
    const timers = []
    const navs = []
    const redirects = []
    let navFail = false
    vm.runInNewContext(read('components/offline-dialog/offline-dialog.js'), {
      Component: value => { definition = value },
      setTimeout: fn => { timers.push(fn); return timers.length },
      clearTimeout() {},
      wx: {
        navigateTo: options => {
          navs.push(options.url)
          if (navFail && options.fail) options.fail({})
        },
        redirectTo: options => redirects.push(options.url)
      }
    }, { filename: 'offline-dialog.js' })
    const dialog = Object.assign({ data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values) } }, definition.methods)
    dialog.open({ title: '设备已离线', content: '内容', cancelText: '我知道了', confirmText: '重新联网', url: '/p' })
    assert.equal(dialog.data.visible, true)
    assert.equal(dialog.data.title, '设备已离线')
    assert.equal(dialog.data.confirmText, '重新联网')
    dialog.close()
    assert.equal(dialog.data.closing, true, '先播退场动画')
    assert.equal(dialog.data.visible, true)
    timers.shift()()
    assert.equal(dialog.data.visible, false, '动画后卸载')
    dialog.open({ url: '/p' })
    dialog.confirm()
    assert.deepEqual(navs, ['/p'], '重新联网：跳转')
    assert.equal(dialog.data.closing, true, '同时关框')
    navFail = true
    dialog.open({ url: '/p' })
    dialog.confirm()
    assert.deepEqual(redirects, ['/p'], '页面栈满改 redirectTo')
    checked('离线弹框组件：打开、退场、重新联网跳转')
  }
  {
    let definition
    const navs = []
    const redirects = []
    let navFail = false
    const modules = {
      system: { getLayoutMetrics: () => ({ statusBarHeight: 44, safeBottom: 34 }) },
      'fold-adapt': { adapt: value => value }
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
    page.goSearch()
    assert.deepEqual(navs, ['/subpackages/device/bind/bind'], '下一步进搜索设备页')
    navFail = true
    page.goSearch()
    assert.deepEqual(redirects, ['/subpackages/device/bind/bind'], '页面栈满改 redirectTo')
    checked('连接准备页：下一步进搜索设备页')
  }
  {
    const app = JSON.parse(read('app.json'))
    assert.equal(app.usingComponents['offline-dialog'], '/components/offline-dialog/offline-dialog', '离线弹框全局注册')
    const device = app.subpackages.find(item => item.root === 'subpackages/device')
    assert.ok(device.pages.includes('wifi-reconnect/wifi-reconnect'), '连接准备页已注册')
    // 调 requireOnline / ensureOnline 的页面都要放组件：没放会退回原生弹框，版式对不上
    const pages = app.pages.slice()
    app.subpackages.forEach(pkg => pkg.pages.forEach(page => pages.push(`${pkg.root}/${page}`)))
    const callers = pages.filter(page => {
      const file = path.join(root, `${page}.js`)
      return fs.existsSync(file) && /wifiStatus\.(requireOnline|ensureOnline)\(/.test(fs.readFileSync(file, 'utf8'))
    })
    assert.ok(callers.includes('pages/home/home') && callers.includes('subpackages/device/wifi-detail/wifi-detail'), '首页、WiFi 详情都在内')
    const missing = callers.filter(page => !/<offline-dialog id="offlineDialog"><\/offline-dialog>/.test(read(`${page}.wxml`)))
    assert.deepEqual(missing, [], '调在线判断的页面都放了离线弹框')

    const tpl = read('subpackages/device/wifi-reconnect/wifi-reconnect.wxml')
    assert.deepEqual([...tpl.matchAll(/class="figure-label__en">([^<]+)<\/text>/g)].map(match => match[1]), ['LED', 'BUTTON', 'RESET'], '示意图只标三处')
    assert.ok(/<image class="figure-art" src="\/assets\/images\/wifi-reconnect-device\.svg"/.test(tpl), '示意图')
    assert.ok(!/<text/.test(read('assets/images/wifi-reconnect-device.svg')), 'SVG 不写字（标注在模板里）')
    assert.ok(['快速连按设备按钮两次', '确认设备已进入联网模式', '蓝色缓慢闪烁', '配网指引图', '设备没有进入联网模式？'].every(text => tpl.indexOf(text) > -1), '步骤与排查说明')
    assert.ok(/bindtap="goSearch">下一步</.test(tpl), '下一步按钮')
    assert.ok(/<debug-log><\/debug-log>/.test(tpl), '日志浮窗')
    const dialogTpl = read('components/offline-dialog/offline-dialog.wxml')
    assert.ok(/bindtap="close">\{\{cancelText\}\}/.test(dialogTpl) && /bindtap="confirm">\{\{confirmText\}\}/.test(dialogTpl), '弹框两个按钮')
    checked('注册与模板')
  }
  console.log(`wifi-reconnect: ${checks} groups passed`)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
