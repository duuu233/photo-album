// 设备图按机型区分（2026-10-22）：EB-169（圆屏）→ home-device-circle-thumb，
// EC-370 → home-device-rectangle-thumb，其余机型与认不出的 → 默认图。
// 2026-12-18 新版 UI 有意改口径：默认图（EF6-370 / EF6-589 / 认不出的）由 home-device-thumb 换成产品给的
// icon-device.jpg（旧图已删）；圆屏 / EC-370 / WiFi 三档文件名不变、按新版风格重画，见 ⑥。
// 2026-12-22：icon-device.jpg 只有 56×51 发虚，按 3.7 寸正面线稿重画成 icon-device.png，也纳入 ⑥。
// 同日 EB-169 改按圆屏挂件线稿单独重画：文件名仍是 home-device-circle-thumb，只换内容，机型判断口径不变。
//
// 锁四件事：
//   ① 机型判断口径：broadcastId 优先；搜索结果才看蓝牙广播名；已绑定记录的 name 是用户起的，不参与；
//      都取不到时 shapeType === 1 按圆屏；
//   ② 设备列表接口直接下发 productId / broadcastId（2026-11-14 后端补上）：getDevices 只调列表接口，
//      按记录自带的 broadcastId 出图，不再拉产品列表、不再逐台调详情补机型（原 ②③' 回查逻辑有意删除）；
//   ③ 设备详情接口不带 broadcastId：getDeviceDetail 按 productId 从产品列表回填，不按产品图等其它字段猜；
//      产品列表拉不到不能挡住详情，也不弹错误，设备图退回默认；失败不缓存，下次还能拿到；成功整次会话复用；
//   ④ 三张图都真实存在（引用不存在的图小程序不报错，只会渲染成空白）；
//   ⑤ WiFi 版（2026-12-18）：先于机型判断，按 sizeModel 分大 / 中 / 小三张相框图（≥ 12 寸大、≥ 9 寸中、其余小，
//      没配或读不出数字用大图）；认 WiFi 版的口径与全项目一致——versionType 2 / isWifi: true / 搜索结果 commType 'WIFI'。
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const deviceThumb = require('../utils/device-thumb')
const http = require('../utils/request')
const api = require('../utils/api')

const DEFAULT = '/assets/images/icon-device.png'
const CIRCLE = '/assets/images/home-device-circle-thumb.png'
const RECTANGLE = '/assets/images/home-device-rectangle-thumb.png'
const WIFI_LARGE = '/assets/images/home-device-wifi-large-thumb.png'
const WIFI_MEDIUM = '/assets/images/home-device-wifi-medium-thumb.png'
const WIFI_SMALL = '/assets/images/home-device-wifi-small-thumb.png'

// ── ④ 图都在 ─────────────────────────────────────────────
for (const file of [DEFAULT, CIRCLE, RECTANGLE, WIFI_LARGE, WIFI_MEDIUM, WIFI_SMALL]) {
  assert.ok(fs.existsSync(path.join(root, file.slice(1))), `${file} 必须存在`)
}
assert.equal(deviceThumb.DEFAULT_THUMB, DEFAULT)
// EB-169 是圆屏挂件，有自己的线稿，不能和默认的方形相框是同一张图
assert.ok(!fs.readFileSync(path.join(root, CIRCLE.slice(1))).equals(fs.readFileSync(path.join(root, DEFAULT.slice(1)))), 'EB-169 设备图不能与默认图相同')

// ── ⑥ 新版风格（2026-12-18）：重画的图只有线稿、不带原来的桃色底块 ─────────────
// 判据：屏幕 / 相框开口正中是透明的（旧图那里是实心桃色底）；描边是 #FF5D00、按 59% 不透明度烘进 alpha。
{
  const zlib = require('zlib')
  const decode = file => {
    const buf = fs.readFileSync(path.join(root, file.slice(1)))
    const w = buf.readUInt32BE(16)
    const h = buf.readUInt32BE(20)
    assert.equal(buf[25], 6, `${file} 要是带透明通道的 RGBA PNG`)
    const chunks = []
    for (let pos = 8; pos < buf.length; ) {
      const len = buf.readUInt32BE(pos)
      if (buf.toString('ascii', pos + 4, pos + 8) === 'IDAT') chunks.push(buf.slice(pos + 8, pos + 8 + len))
      pos += 12 + len
    }
    const raw = zlib.inflateSync(Buffer.concat(chunks))
    const stride = w * 4
    const px = Buffer.alloc(stride * h)
    for (let y = 0; y < h; y++) {
      const f = raw[y * (stride + 1)]
      for (let x = 0; x < stride; x++) {
        const v = raw[y * (stride + 1) + 1 + x]
        const a = x >= 4 ? px[y * stride + x - 4] : 0
        const b = y ? px[(y - 1) * stride + x] : 0
        const c = x >= 4 && y ? px[(y - 1) * stride + x - 4] : 0
        const p = a + b - c
        const pred = [0, a, b, (a + b) >> 1, Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : (Math.abs(p - b) <= Math.abs(p - c) ? b : c)][f]
        px[y * stride + x] = (v + pred) & 255
      }
    }
    return { w, px, at: (x, y) => [...px.slice((y * w + x) * 4, (y * w + x) * 4 + 4)] }
  }
  for (const file of [DEFAULT, CIRCLE, RECTANGLE, WIFI_LARGE, WIFI_MEDIUM, WIFI_SMALL]) {
    const img = decode(file)
    assert.ok(img.w >= 192, `${file} 要够 3 倍屏显示（64pt → 192px）`)
    const mid = Math.floor(img.w / 2)
    assert.equal(img.at(mid, Math.floor(img.w * 0.58))[3], 0, `${file} 屏幕正中透明，不再垫底块`)
    let strongest = [0, 0, 0, 0]
    for (let k = 0; k < img.px.length; k += 4) if (img.px[k + 3] > strongest[3]) strongest = [...img.px.slice(k, k + 4)]
    assert.deepEqual(strongest.slice(0, 3), [0xff, 0x5d, 0x00], `${file} 线稿色同 icon-device（#FF5D00）`)
    assert.ok(Math.abs(strongest[3] - 150) <= 2, `${file} 按 59% 不透明度显示（同设计稿里 icon-device 的图层透明度）`)
  }
}

// ── ① 判断口径 ───────────────────────────────────────────
{
  const { thumbOf } = deviceThumb
  assert.equal(thumbOf({ broadcastId: 'EB-169' }), CIRCLE)
  assert.equal(thumbOf({ broadcastId: 'eb-169' }), CIRCLE, '大小写不敏感，与扫描白名单同口径')
  assert.equal(thumbOf({ broadcastId: 'EC-370' }), RECTANGLE)
  // EF6-370 与 EC-370 只差前缀，老机型不能被认成新机型
  assert.equal(thumbOf({ broadcastId: 'EF6-370' }), DEFAULT)
  assert.equal(thumbOf({ broadcastId: 'EF6-589' }), DEFAULT)
  assert.equal(thumbOf(null), DEFAULT)
  assert.equal(thumbOf({}), DEFAULT)

  // 搜索结果：广播名带前后缀照样认（包含匹配），name / localName 都看
  assert.equal(thumbOf({ realBluetooth: true, name: 'EB-169-5A44' }), CIRCLE)
  assert.equal(thumbOf({ realBluetooth: true, name: '设备 0B37', localName: 'EC-370' }), RECTANGLE)
  assert.equal(thumbOf({ realBluetooth: true, name: 'EF6-589' }), DEFAULT)

  // 已绑定记录的 name 是用户起的：碰巧写成机型名也不能据此换图，否则改个名图就变了
  assert.equal(thumbOf({ name: 'EB-169', productName: 'EB-169' }), DEFAULT)
  // broadcastId 比广播名可靠：两者都有时以 broadcastId 为准
  assert.equal(thumbOf({ realBluetooth: true, name: 'EB-169', broadcastId: 'EC-370' }), RECTANGLE)

  // 兜底：后台「形状类型」圆形（数字 1，与投屏预览同口径）
  assert.equal(thumbOf({ shapeType: 1 }), CIRCLE)
  assert.equal(thumbOf({ shapeType: 0 }), DEFAULT)
  assert.equal(thumbOf({ shapeType: '1' }), DEFAULT)
  assert.equal(thumbOf({ shapeType: 1, broadcastId: 'EC-370' }), RECTANGLE, '认得出机型就不看形状')
}

// ── ⑤ WiFi 版按屏幕尺寸 ──────────────────────────────────
{
  const { thumbOf } = deviceThumb
  assert.deepEqual(deviceThumb.WIFI_THUMB, { large: WIFI_LARGE, medium: WIFI_MEDIUM, small: WIFI_SMALL })
  assert.equal(thumbOf({ versionType: 2, sizeModel: '13.3寸' }), WIFI_LARGE)
  assert.equal(thumbOf({ versionType: '2', sizeModel: '12寸' }), WIFI_LARGE, '12 寸起算大图；versionType 字符串也认')
  assert.equal(thumbOf({ versionType: 2, sizeModel: '10.1寸' }), WIFI_MEDIUM)
  assert.equal(thumbOf({ versionType: 2, sizeModel: '9寸' }), WIFI_MEDIUM, '9 寸起算中图')
  assert.equal(thumbOf({ versionType: 2, sizeModel: '7.3寸' }), WIFI_SMALL)
  assert.equal(thumbOf({ versionType: 2, sizeModel: ' 约7.3 寸' }), WIFI_SMALL, '数字前后带字也读得出')
  assert.equal(thumbOf({ versionType: 2 }), WIFI_LARGE, '没配尺寸用大图（线稿本身是 13 寸）')
  assert.equal(thumbOf({ versionType: 2, sizeModel: '--寸' }), WIFI_LARGE, '读不出数字用大图')
  assert.equal(thumbOf({ isWifi: true, sizeModel: '10.1寸' }), WIFI_MEDIUM, '下游打上的 isWifi 也认')
  assert.equal(thumbOf({ commType: 'WIFI', realBluetooth: true, name: 'IJ_E348C21ED428', sizeModel: '10.1寸' }), WIFI_MEDIUM, '搜索结果')
  // WiFi 版先于机型：产品 broadcastId 写错成蓝牙机型也不能出蓝牙版的图
  assert.equal(thumbOf({ versionType: 2, broadcastId: 'EC-370', sizeModel: '7.3寸' }), WIFI_SMALL)
  // versionType 1 是蓝牙版：哪怕带了 isWifi 或尺寸，也照机型出图
  assert.equal(thumbOf({ versionType: 1, isWifi: true, broadcastId: 'EC-370', sizeModel: '13.3寸' }), RECTANGLE)
  assert.equal(thumbOf({ sizeModel: '13.3寸' }), DEFAULT, '没有 WiFi 标记的不按尺寸出 WiFi 图')
}

// ── ② 设备列表按记录自带字段 ─────────────────────────────
// ── ③ 设备详情按 productId 回查产品列表 ──────────────────
;(async () => {
  const originalGet = http.get
  const originalList = api.getUserProductList
  const originalDetail = api.getUserProductDetail
  const catalog = [
    { productId: 11, broadcastId: 'EB-169', productImg: 'https://oss/round.png' },
    { productId: 12, broadcastId: 'EC-370', productImg: 'https://oss/rect.png' },
    { productId: 13, broadcastId: 'EF6-589', productImg: 'https://oss/frame.png' },
    { productId: 14, broadcastId: 'EF6-370', productImg: 'https://oss/frame.png' }
  ]
  // 设备列表接口的实际形态（2026-11-14）：productId 与 broadcastId 一起下发
  const records = [
    { userProductId: 'r-rect', productId: 12, broadcastId: 'EC-370', productName: '书房', versionType: 1 },
    { userProductId: 'r-round', productId: 11, broadcastId: 'eb-169', productName: '卧室', versionType: 1 },
    { userProductId: 'r-frame', productId: 14, broadcastId: 'EF6-370', productName: '客厅', versionType: 1 },
    { userProductId: 'r-wifi', productId: 31, broadcastId: 'IJ_*', productName: 'IJ_101', versionType: 2 },
    // 没带 broadcastId 的记录不再回查：默认图（圆形产品按 shapeType 兜底）
    { userProductId: 'r-none', productId: 12, productName: '没带' },
    { userProductId: 'r-none-round', shapeType: 1, productName: '圆的' },
    // 用户起的名字碰巧是机型名也不能据此换图
    { userProductId: 'r-user-name', productName: 'EB-169' }
  ]
  const calls = []
  let lastOptions = null
  try {
    api.getUserProductList = () => Promise.resolve(records)
    http.get = (url, data, options) => {
      calls.push(url)
      lastOptions = options
      if (url === '/Client/Product/getProductList') {
        return Promise.reject(new Error('网络异常'))
      }
      return Promise.reject(new Error('意外的接口 ' + url))
    }

    // ② 设备列表：只调列表接口，按自带 broadcastId 出图
    const devices = await api.getDevices()
    const byId = id => devices.find(item => item.userProductId === id)
    assert.deepEqual(calls, [], '设备列表不拉产品列表、不调详情')
    assert.equal(byId('r-rect').thumb, RECTANGLE)
    assert.equal(byId('r-round').thumb, CIRCLE, '大小写不敏感')
    assert.equal(byId('r-frame').thumb, DEFAULT)
    // 原断言是 DEFAULT：2026-12-18 起 WiFi 版有了自己的相框图（有意改口径，见 ⑤）。
    // 原判据「WiFi 记录不能被 IJ_* 广播模板误认成某个蓝牙机型」保留：落到的是 WiFi 图，不是圆屏 / 长方屏。
    assert.equal(byId('r-wifi').thumb, WIFI_LARGE)
    assert.equal(byId('r-wifi').productId, 31, 'productId 透传（投屏取渲染模式用）')
    assert.equal(byId('r-none').thumb, DEFAULT, '没带 broadcastId 不再回查')
    assert.equal(byId('r-none-round').thumb, CIRCLE)
    assert.equal(byId('r-user-name').thumb, DEFAULT)

    // ③ 详情：产品列表失败照常返回、默认图、不弹错误
    api.getUserProductDetail = () => Promise.resolve({ userProductId: 'd-1', productId: 11, productName: '圆屏' })
    const offline = await api.getDeviceDetail('d-1')
    assert.equal(offline.thumb, DEFAULT)
    assert.equal(lastOptions.showError, false, '拉产品列表失败不能弹错误提示')
    const failedCalls = calls.length

    // 失败不缓存：下次能拿到，按 productId 回填
    http.get = (url, data, options) => {
      calls.push(url)
      assert.equal(url, '/Client/Product/getProductList')
      return Promise.resolve({ pageData: catalog })
    }
    const detail = await api.getDeviceDetail('d-1')
    assert.equal(calls.length, failedCalls + 1)
    assert.equal(detail.broadcastId, 'EB-169')
    assert.equal(detail.thumb, CIRCLE)

    // 详情自带 broadcastId 时不被覆盖；成功后整次会话复用，不再重复拉
    api.getUserProductDetail = () => Promise.resolve({ userProductId: 'd-2', productId: 11, broadcastId: 'EC-370' })
    assert.equal((await api.getDeviceDetail('d-2')).thumb, RECTANGLE)
    api.getUserProductDetail = () => Promise.resolve({ userProductId: 'd-3', productImg: 'https://oss/round.png' })
    assert.equal((await api.getDeviceDetail('d-3')).thumb, DEFAULT, '没有 productId / broadcastId 不按产品图猜机型')
    assert.equal(calls.length, failedCalls + 1, '产品列表整次会话只拉一次')
  } finally {
    http.get = originalGet
    api.getUserProductList = originalList
    api.getUserProductDetail = originalDetail
  }
  console.log('device-thumb ok')
})().catch(error => {
  console.error(error)
  process.exit(1)
})
