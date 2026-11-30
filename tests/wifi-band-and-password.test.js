// 选择 WiFi 页频段与记住密码（2026-11-30）：
//   ① 默认只列 2.4G（和没带信道、分不出频段的），5G 收起，列表末尾「查看更多」点开后接在后面（同日去掉「5G」标签，不加标识）；
//      扫描中点开：已收到的 5G 一次亮出，之后来的照常逐条亮出；重新搜索时收起；
//   ② 双频合一：同名设备既在 2.4G 信道又在 5G 信道扫到 → band 'dual'（标「双频」），算 2.4G、信号取 2.4G 那路；
//   ③ 手机当前连接的 WiFi（utils/phone-wifi）：在列表里就置顶并标「当前连接」（5G 的在 5G 部分置顶），晚到也会重排；
//      取名称失败时用 partialInfo 再取一次，仍失败返回空串；
//   ④ 记住密码（utils/wifi-passwords）：配网成功才记，账号密码页名称对上就带出；手动输入时预填手机 WiFi；
//      自动带出的密码随名称变化，用户自己输入的不动。
// 页面在 vm 沙箱里跑，沙箱里建的数组和本进程不是同一个 Array 原型，比较前一律 Array.from。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')

let checks = 0
function checked(name) { checks++; console.log('PASS ' + name) }
const flush = () => new Promise(resolve => setImmediate(resolve))
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

function manualTimers() {
  let next = 1
  const queue = new Map()
  const tick = () => {
    const first = queue.entries().next()
    if (!first.done) {
      queue.delete(first.value[0])
      first.value[1]()
    }
  }
  return {
    setTimeout: fn => { const id = next++; queue.set(id, fn); return id },
    clearTimeout: id => { queue.delete(id) },
    tick,
    drain: () => { while (queue.size) tick() },
    size: () => queue.size
  }
}

function loadPage(file, dependencies, wxExtra, timers) {
  let definition
  const state = { navs: [], toasts: [] }
  vm.runInNewContext(read(file), {
    require: target => dependencies(state)[target.split('/').at(-1)],
    getApp: () => ({ globalData: {}, setSelectedDevice() {} }),
    Page: value => { definition = value },
    wx: Object.assign({ navigateTo: options => state.navs.push(options) }, wxExtra),
    console: { log() {}, warn() {} },
    setTimeout: timers ? timers.setTimeout : () => 0,
    clearTimeout: timers ? timers.clearTimeout : () => {}
  }, { filename: path.basename(file) })
  const page = { ...definition, data: JSON.parse(JSON.stringify(definition.data)), setData(values) { Object.assign(this.data, values) } }
  return { page, state }
}

function loadModule(file, wx) {
  const sandbox = { module: { exports: {} }, console: { log() {}, warn() {} }, wx }
  vm.runInNewContext(read(file), sandbox, { filename: path.basename(file) })
  return sandbox.module.exports
}

// 列表页：rounds 手动驱动设备扫描（每轮 { onBatch, resolve }），phone 为手机当前 WiFi 的 Promise
function loadList({ timers, rounds, phone }) {
  return loadPage('subpackages/device/wifi-list/wifi-list.js', () => ({
    system: { getLayoutMetrics: () => ({ statusBarHeight: 20, safeBottom: 0 }) },
    'fold-adapt': { adapt: value => value },
    bluetooth: { async openAdapter() {}, async whenScanStopped() {} },
    blufi: {
      async connect() {
        return {
          scanWifi: (timeout, onBatch) => new Promise(resolve => rounds.push({ onBatch, resolve })),
          close() {}
        }
      },
      is24GChannel: require('../utils/blufi').is24GChannel
    },
    signal: require('../utils/signal'),
    'phone-wifi': { getConnectedSsid: () => phone || Promise.resolve('') },
    'wifi-provision': { getTarget: () => ({ bleDeviceId: 'ble-w1', deviceNo: 'E348C21ED428' }) }
  }), {}, timers)
}

const rows = page => Array.from(page.data.wifiList, item => `${item.ssid}|${item.band}${item.current ? '|当前' : ''}`)

async function main() {
  // ── ①② 频段、双频合一、查看更多（扫描结束后点开） ──
  {
    const rounds = []
    const { page } = loadList({ rounds })
    page.onLoad({})
    await flush()
    await flush()
    const all = [
      { ssid: 'Home', rssi: -40, channel: 149 }, // 双频合一：同名 5G 那路更强，信号仍取 2.4G 那路
      { ssid: 'Home', rssi: -58, channel: 6 },
      { ssid: 'Office', rssi: -45, channel: 11 },
      { ssid: 'Cafe_5G', rssi: -50, channel: 36 },
      { ssid: 'Far_5G', rssi: -80, channel: 165 },
      { ssid: 'Legacy', rssi: -70 } // 乐鑫标准格式没带信道：分不出，照常显示
    ]
    rounds[0].resolve(all)
    await flush()
    assert.equal(page.data.scanning, false)
    assert.deepEqual(rows(page), ['Office|24', 'Home|dual', 'Legacy|'], '默认只列 2.4G 与分不出频段的，按信号排序')
    const home = Array.from(page.data.wifiList).find(item => item.ssid === 'Home')
    assert.equal(home.rssi, -58, '双频合一的信号取 2.4G 那路')
    assert.equal(home.level, 3)
    assert.equal(page.data.moreCount, 2, '收起 2 个 5G')
    assert.equal(page.data.showMore, false)
    page.showMoreWifi()
    assert.equal(page.data.showMore, true)
    assert.deepEqual(rows(page), ['Office|24', 'Home|dual', 'Legacy|', 'Cafe_5G|5', 'Far_5G|5'], '查看更多：5G 接在后面、按信号排序')
    page.showMoreWifi()
    assert.equal(page.data.wifiList.length, 5, '重复点不重复加')
    checked('默认只列 2.4G，双频合一算 2.4G（信号取 2.4G 那路），查看更多后 5G 接在后面')
  }

  // ── ① 扫描中点开查看更多；重新搜索收起；只有 5G 时 2.4G 部分为空 ──
  {
    const timers = manualTimers()
    const rounds = []
    const { page } = loadList({ timers, rounds })
    page.onLoad({})
    await flush()
    await flush()
    const batch1 = [{ ssid: 'A', rssi: -30, channel: 1 }, { ssid: 'B_5G', rssi: -35, channel: 44 }, { ssid: 'C', rssi: -60, channel: 6 }]
    rounds[0].onBatch(batch1, batch1)
    assert.deepEqual(rows(page), ['A|24'], '先亮一条 2.4G，5G 不进逐条亮出')
    assert.equal(page.data.moreCount, 1, '扫描中就出「查看更多」')
    page.showMoreWifi()
    assert.deepEqual(rows(page), ['A|24', 'B_5G|5'], '扫描中点开：已收到的 5G 一次亮出，未亮完的 2.4G 照常排队')
    timers.drain()
    assert.deepEqual(rows(page), ['A|24', 'C|24', 'B_5G|5'])
    const batch2 = [{ ssid: 'D_5G', rssi: -40, channel: 149 }]
    const all = batch1.concat(batch2)
    rounds[0].onBatch(all, batch2)
    assert.deepEqual(rows(page), ['A|24', 'C|24', 'B_5G|5', 'D_5G|5'], '展开后新来的 5G 照常亮出')
    rounds[0].resolve(all)
    await flush()
    assert.deepEqual(rows(page), ['A|24', 'C|24', 'B_5G|5', 'D_5G|5'], '扫描结束保持展开')
    page.rescan()
    assert.equal(page.data.showMore, false, '重新搜索收起 5G')
    assert.equal(page.data.moreCount, 0)
    await flush()
    await flush()
    const only5 = [{ ssid: 'E_5G', rssi: -50, channel: 36 }]
    rounds[1].resolve(only5)
    await flush()
    assert.deepEqual(rows(page), [], '只扫到 5G：默认列表为空')
    assert.equal(page.data.moreCount, 1, '靠「查看更多」看 5G')
    assert.equal(page.data.tip, '', '扫到了网络，不出「没有搜到」提示')
    checked('扫描中可点查看更多，重新搜索收起；只扫到 5G 时靠查看更多显示')
  }

  // ── ③ 手机当前连接：置顶并标注；晚到也重排；5G 的只在 5G 部分置顶 ──
  {
    let answer
    const phone = new Promise(resolve => { answer = resolve })
    const rounds = []
    const { page } = loadList({ rounds, phone })
    page.onLoad({})
    await flush()
    await flush()
    rounds[0].resolve([
      { ssid: 'Strong', rssi: -30, channel: 1 },
      { ssid: 'MyHome', rssi: -75, channel: 11 },
      { ssid: 'MyHome', rssi: -60, channel: 157 }
    ])
    await flush()
    assert.deepEqual(rows(page), ['Strong|24', 'MyHome|dual'], '手机 WiFi 还没取到：按信号排')
    answer('MyHome')
    await flush()
    await flush()
    assert.equal(page.data.phoneSsid, 'MyHome')
    assert.deepEqual(rows(page), ['MyHome|dual|当前', 'Strong|24'], '取到后置顶并标「当前连接」')

    const rounds5 = []
    const five = loadList({ rounds: rounds5, phone: Promise.resolve('Net_5G') })
    five.page.onLoad({})
    await flush()
    await flush()
    rounds5[0].resolve([{ ssid: 'Net', rssi: -50, channel: 6 }, { ssid: 'Other_5G', rssi: -40, channel: 36 }, { ssid: 'Net_5G', rssi: -70, channel: 149 }])
    await flush()
    assert.deepEqual(rows(five.page), ['Net|24'], '手机连的是单独的 5G 名称：默认不提到 2.4G 部分')
    five.page.showMoreWifi()
    assert.deepEqual(rows(five.page), ['Net|24', 'Net_5G|5|当前', 'Other_5G|5'], '展开后在 5G 部分置顶')
    checked('手机当前连接的 WiFi 置顶并标注（晚到也重排），5G 的只在 5G 部分置顶')
  }

  // ── 模板与样式 ──
  {
    const tpl = read('subpackages/device/wifi-list/wifi-list.wxml').replace(/<!--[\s\S]*?-->/g, '')
    const css = read('subpackages/device/wifi-list/wifi-list.wxss').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(/wx:if="\{\{item\.band === 'dual'\}\}" class="wifi-item__tag wifi-item__tag--dual">双频</.test(tpl), '双频合一标「双频」')
    // 2026-11-30 同日产品要求去掉 5G 标识（原断言「展开的 5G 标「5G」」改为不出现）
    assert.ok(!/item\.band === '5'/.test(tpl) && !/>5G</.test(tpl), '展开的 5G 不加标识')
    assert.ok(/wx:if="\{\{item\.current\}\}" class="wifi-item__tag wifi-item__tag--current">当前连接</.test(tpl), '手机当前连接标「当前连接」')
    assert.ok(/wx:if="\{\{moreCount && !showMore\}\}" class="wifi-more"[^>]*bindtap="showMoreWifi"[\s\S]*?查看更多/.test(tpl), '有收起的 5G 且未展开时显示「查看更多」')
    assert.ok(tpl.indexOf('class="wifi-more"') > tpl.indexOf('class="wifi-item"') && tpl.indexOf('class="wifi-more"') < tpl.indexOf('class="wifi-manual-text"'), '「查看更多」在列表末尾、手动输入之上')
    assert.ok(/\.wifi-item__main\s*\{[^}]*flex:\s*1[^}]*min-width:\s*0/.test(css), '名称 + 标签占满中间，可收缩')
    assert.ok(/\.wifi-item__name\s*\{[^}]*text-overflow:\s*ellipsis/.test(css), '名称过长省略号')
    assert.ok(/\.wifi-item__tag\s*\{[^}]*flex-shrink:\s*0/.test(css), '标签不被挤掉')
    checked('模板：双频 / 当前连接标签（5G 不加标识），列表末尾「查看更多」')
  }

  // ── ③ utils/phone-wifi ──
  {
    const calls = []
    const make = behaviour => loadModule('utils/phone-wifi.js', {
      startWifi: options => { calls.push('start'); behaviour.start ? options.fail(behaviour.start) : options.success({}) },
      getConnectedWifi: options => {
        calls.push(options.partialInfo ? 'partial' : 'full')
        const result = options.partialInfo ? behaviour.partial : behaviour.full
        result instanceof Error || (result && result.errCode) ? options.fail(result) : options.success({ wifi: result })
      }
    })
    assert.equal(await make({ full: { SSID: 'Home', frequency: 2437 } }).getConnectedSsid(), 'Home')
    assert.deepEqual(calls.splice(0), ['start', 'full'])
    assert.equal(await make({ full: { errCode: 12010, errMsg: "can't gain current wifi" }, partial: { SSID: 'Home' } }).getConnectedSsid(), 'Home', '完整信息拿不到时用 partialInfo 只取名称')
    assert.deepEqual(calls.splice(0), ['start', 'full', 'partial'])
    assert.equal(await make({ full: { errCode: 12006 }, partial: { errCode: 12006 } }).getConnectedSsid(), '', '都失败返回空串')
    assert.equal(await make({ start: { errCode: 12001 } }).getConnectedSsid(), '', 'startWifi 失败返回空串')
    assert.equal(await make({ full: { SSID: '<unknown ssid>' } }).getConnectedSsid(), '', '安卓占位名称不算')
    const { normalizeSsid } = make({})
    assert.equal(normalizeSsid('"MyWiFi"'), 'MyWiFi', '去掉包着的双引号')
    assert.equal(normalizeSsid('  Cafe  '), 'Cafe')
    assert.equal(await loadModule('utils/phone-wifi.js', {}).getConnectedSsid(), '', '接口不存在返回空串')
    checked('phone-wifi：取当前 WiFi 名称，失败用 partialInfo 再取，仍失败返回空串')
  }

  // ── ④ utils/wifi-passwords ──
  {
    const storage = {}
    const store = loadModule('utils/wifi-passwords.js', {
      getStorageSync: key => storage[key],
      setStorageSync: (key, value) => { storage[key] = JSON.parse(JSON.stringify(value)) }
    })
    assert.equal(store.recall('Home'), '', '没记过')
    store.remember('Home', 'pw-1')
    store.remember(' Office ', 'pw-2')
    assert.equal(store.recall('Home'), 'pw-1')
    assert.equal(store.recall('Office'), 'pw-2', '名称去首尾空白')
    store.remember('Home', 'pw-3')
    assert.equal(store.recall('Home'), 'pw-3', '同名覆盖')
    assert.deepEqual(storage[store.STORAGE_KEY].map(item => item.ssid), ['Home', 'Office'], '最近的在前')
    store.remember('Office', '')
    assert.equal(store.recall('Office'), '', '配网成功时密码为空（开放网络）删掉原来记的')
    for (let i = 0; i < 15; i++) store.remember(`Net${i}`, `p${i}`)
    assert.equal(storage[store.STORAGE_KEY].length, store.MAX_ENTRIES, `最多记 ${store.MAX_ENTRIES} 个`)
    assert.equal(store.recall('Net14'), 'p14')
    assert.equal(store.recall('Home'), '', '超出上限挤掉最久的')
    store.remember('', 'x')
    assert.equal(storage[store.STORAGE_KEY].length, store.MAX_ENTRIES, '名称为空不记')
    const broken = loadModule('utils/wifi-passwords.js', { getStorageSync: () => { throw new Error('io') }, setStorageSync() { throw new Error('io') } })
    assert.equal(broken.recall('Home'), '', '读缓存出错按没记过')
    broken.remember('Home', 'pw')
    checked('wifi-passwords：按名称记最近 10 个，同名覆盖，开放网络删除，读写出错不影响配网')
  }

  // ── ④ 账号密码页：带出记住的密码、手动输入预填手机 WiFi ──
  {
    const saved = { Home: 'pw-home', Office: 'pw-office' }
    const loadConfig = phone => loadPage('subpackages/device/wifi-config/wifi-config.js', () => ({
      toast: { warn() {} },
      system: { getLayoutMetrics: () => ({ statusBarHeight: 20, safeBottom: 0 }) },
      'fold-adapt': { adapt: value => value },
      'wifi-provision': { getTarget: () => ({ deviceNo: 'E348C21ED428' }), setCredentials() {} },
      'phone-wifi': { getConnectedSsid: () => phone || Promise.resolve('') },
      'wifi-passwords': { recall: ssid => saved[ssid] || '' }
    })).page

    const picked = loadConfig(Promise.resolve('Office'))
    picked.onLoad({ ssid: 'Home' })
    await flush()
    assert.equal(picked.data.ssid, 'Home', '从列表选的名称不被手机 WiFi 覆盖')
    assert.equal(picked.data.password, 'pw-home', '名称对上记住的密码就带出')
    picked.onSsidInput({ detail: { value: 'Office' } })
    assert.equal(picked.data.password, 'pw-office', '自动带出的密码随名称换')
    picked.onSsidInput({ detail: { value: 'Unknown' } })
    assert.equal(picked.data.password, '', '新名称没记过：清掉自动带出的')
    picked.onPasswordInput({ detail: { value: 'typed' } })
    picked.onSsidInput({ detail: { value: 'Home' } })
    assert.equal(picked.data.password, 'typed', '用户自己输入的密码不动')

    const manual = loadConfig(Promise.resolve('Home'))
    manual.onLoad({ ssid: '' })
    await flush()
    assert.equal(manual.data.ssid, 'Home', '手动输入：预填手机当前连接的 WiFi')
    assert.equal(manual.data.password, 'pw-home', '预填的名称也带出记住的密码')

    let answer
    const typedFirst = loadConfig(new Promise(resolve => { answer = resolve }))
    typedFirst.onLoad({})
    typedFirst.onSsidInput({ detail: { value: 'Mine' } })
    answer('Home')
    await flush()
    await flush()
    assert.equal(typedFirst.data.ssid, 'Mine', '等手机 WiFi 期间用户已输入就不覆盖')

    const none = loadConfig(Promise.resolve(''))
    none.onLoad({})
    await flush()
    assert.equal(none.data.ssid, '', '取不到手机 WiFi 就留空')
    checked('账号密码页：带出记住的密码（随名称换、不动手输的），手动输入预填手机 WiFi')
  }

  // ── ④ 配网状态页：成功才记密码 ──
  {
    const remembered = []
    const loadProvision = run => loadPage('subpackages/device/wifi-provision/wifi-provision.js', () => ({
      system: { getLayoutMetrics: () => ({ statusBarHeight: 20, safeBottom: 0 }) },
      'fold-adapt': { adapt: value => value },
      'wifi-provision': {
        STEP_TEXTS: ['1', '2', '3', '4'],
        getJob: () => ({ bleDeviceId: 'ble-w1', deviceNo: 'E348C21ED428', ssid: 'Home', password: 'pw-ok' }),
        run
      },
      'wifi-passwords': { remember: (ssid, password) => remembered.push([ssid, password]) }
    })).page
    const ok = loadProvision(async () => ({ device: { id: 1 } }))
    ok.onLoad({})
    await flush()
    await flush()
    assert.equal(ok.data.phase, 'success')
    assert.deepEqual(remembered.splice(0), [['Home', 'pw-ok']], '配网成功（设备上云）后记住名称与密码')
    const fail = loadProvision(async () => { throw Object.assign(new Error('设备联网超时，请检查WiFi密码或信号后重试'), { step: 3 }) })
    fail.onLoad({})
    await flush()
    await flush()
    assert.equal(fail.data.phase, 'failed')
    assert.equal(remembered.length, 0, '配网失败不记（密码可能是错的）')
    checked('配网状态页：成功才记住密码，失败不记')
  }

  console.log(`wifi-band-and-password: ${checks} groups passed`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
