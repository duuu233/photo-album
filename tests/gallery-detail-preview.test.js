// 官方图库：列表 → 详情带比例与缩略图（2026-12-09 需求：横图点进详情有时加载很久；
// 加载过程中横图先被撑高、加载完又缩回去，不要这种交互，直接展示最终效果）。
//
// 原因：详情大图首屏按 3:4 竖图兜底占位（后端不给宽高），横图要等原图下载完 bindload 才校正——
// 原图越大，「先高后矮」的那一段越长。现在：
//   ① 列表 / 收藏页点卡片时把已量到的比例和缩略图交给详情（gallery-api rememberPreview / previewOf）；
//   ② 详情有比例就首屏按真实比例占位（heroSized），先铺缩略图 + 「加载中」角标，原图到了撤掉这一层；
//   ③ 没有比例（缩略图还没加载完就点了 / 直接打开）先量缩略图，量到前大图和白卡隐去只转圈，
//      最多等 HERO_PENDING_MAX_MS 就按兜底比例先显示；
//   ④ 原图加载失败保留缩略图，角标改成失败提示。
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const stubModule = (request, exports) => {
  const filename = require.resolve(request)
  require.cache[filename] = { id: filename, filename, loaded: true, children: [], paths: [], exports }
}

const imageInfoCalls = []
global.wx = {
  getStorageSync: () => undefined,
  setStorageSync: () => {},
  navigateBack: () => {},
  getImageInfo: options => imageInfoCalls.push(options)
}
global.getApp = () => ({ requireLogin: () => true, globalData: {} })

const timers = []
const cleared = []
global.setTimeout = (fn, ms) => {
  timers.push({ fn, ms })
  return timers.length
}
global.clearTimeout = id => cleared.push(id)

const details = {
  10: { productImgId: 10, img: 'https://oss/10.jpg', imgThumb: 'https://oss/10-thumb.jpg' },
  11: { productImgId: 11, img: 'https://oss/11.jpg', imgThumb: 'https://oss/11-thumb.jpg' },
  12: { productImgId: 12, img: 'https://oss/12.jpg', imgThumb: 'https://oss/12-thumb.jpg' }
}
stubModule('../utils/request', {
  get: async (url, query) => details[query && query.id] || null,
  post: async () => true
})
stubModule('../utils/fold-adapt', { adapt: options => options })
stubModule('../utils/toast', { show: () => {}, warn: () => {} })
stubModule('../utils/api', { getDevices: async () => [] })
stubModule('../utils/active-device', {
  getActiveDevice: () => null,
  isDeviceConnected: () => false,
  findConnectedDeviceId: () => '',
  ensureConnectedForAction: async () => '',
  applyConnectedIdentity: device => device
})
stubModule('../utils/low-battery', { warnIfLow: async () => {} })
stubModule('../utils/wifi-status', { ensureOnline: async () => true, fetchFields: async () => ({}) })

const galleryApi = require('../utils/gallery-api')

let pageOptions = null
global.Page = options => {
  pageOptions = options
}
require('../subpackages/gallery/detail/detail.js')

function newPage() {
  const ctx = Object.create(pageOptions)
  ctx.data = JSON.parse(JSON.stringify(pageOptions.data))
  ctx.setData = patch => Object.assign(ctx.data, patch)
  return ctx
}
const flush = () => new Promise(resolve => setImmediate(resolve))

async function main() {
  // ① 列表交过来的预览
  {
    const columns = [[{ id: '1', ratio: 0.75, thumbUrl: 't1' }], [{ id: '2', ratio: 1.5, thumbUrl: 't2' }]]
    assert.strictEqual(galleryApi.findInColumns(columns, 2), columns[1][0], '按 id 找回那一张（数字 / 字符串都认）')
    assert.strictEqual(galleryApi.findInColumns(columns, 'x'), null)
    galleryApi.rememberPreview(columns[1][0])
    assert.deepStrictEqual(galleryApi.previewOf('2'), { ratio: 1.5, thumbUrl: 't2' })
    galleryApi.rememberPreview({ id: '3', ratio: 0, thumbUrl: 't3' })
    assert.deepStrictEqual(galleryApi.previewOf(3), { ratio: 0, thumbUrl: 't3' }, '比例没量到只记缩略图')
    galleryApi.rememberPreview(null)
    assert.strictEqual(galleryApi.previewOf('nope'), null)
    for (const file of ['subpackages/gallery/list/list.js', 'subpackages/gallery/favorites/favorites.js']) {
      assert.ok(
        /galleryApi\.rememberPreview\(galleryApi\.findInColumns\(this\.data\.columns, id\)\)[\s\S]{0,40}wx\.navigateTo/.test(read(file)),
        `${file} 点卡片先把比例与缩略图交给详情再跳转`
      )
    }
    const detail = await galleryApi.getPhotoDetail(10)
    assert.strictEqual(detail.thumbUrl, 'https://oss/10-thumb.jpg', '详情也带缩略图（直接打开时用）')
  }

  // ② 有比例：首屏即最终版式（横图 4:3 → heroPad 75），不等原图、不转圈
  {
    galleryApi.rememberPreview({ id: '10', ratio: 4 / 3, thumbUrl: 'thumb-10' })
    timers.length = 0
    imageInfoCalls.length = 0
    const page = newPage()
    page.onLoad({ id: '10' })
    assert.strictEqual(page.data.heroPad, 75, '横图首屏就按真实比例占位，不再先按 3:4 撑高')
    assert.strictEqual(page.data.heroSized, true)
    assert.strictEqual(page.data.heroThumb, 'thumb-10', '先铺列表里的缩略图')
    assert.strictEqual(page.data.heroLoaded, false, '原图没到前盖着缩略图层与「加载中」')
    assert.strictEqual(timers.length, 0, '比例已知不用等')
    assert.strictEqual(imageInfoCalls.length, 0, '比例已知不用量缩略图')
    await flush()
    assert.strictEqual(page.data.photo.url, 'https://oss/10.jpg')
    page.onHeroLoad({ detail: { width: 1600, height: 1200 } })
    assert.strictEqual(page.data.heroLoaded, true, '原图到了撤掉缩略图层')
    assert.strictEqual(page.data.heroPad, 75, '版式不动')
  }

  // ③ 只有缩略图：先量缩略图，量到前隐去大图与白卡；量到即定版式
  {
    galleryApi.rememberPreview({ id: '11', ratio: 0, thumbUrl: 'thumb-11' })
    timers.length = 0
    cleared.length = 0
    imageInfoCalls.length = 0
    const page = newPage()
    page.onLoad({ id: '11' })
    assert.strictEqual(page.data.heroSized, false, '比例未定：页面处于等待态')
    assert.strictEqual(page.data.heroThumb, 'thumb-11')
    assert.strictEqual(imageInfoCalls.length, 1)
    assert.strictEqual(imageInfoCalls[0].src, 'thumb-11', '量的是缩略图（已在手机上，快）')
    assert.strictEqual(timers.length, 1)
    assert.strictEqual(timers[0].ms, 3000, '最多等 3 秒')
    imageInfoCalls[0].success({ width: 1600, height: 900 })
    assert.strictEqual(page.data.heroPad, 56.25)
    assert.strictEqual(page.data.heroSized, true)
    assert.strictEqual(cleared.length, 1, '定下来就取消超时')
  }

  // ④ 什么都没有（直接打开）：详情给了缩略图就量它；超时按兜底比例先显示；原图失败保留缩略图
  {
    timers.length = 0
    imageInfoCalls.length = 0
    const page = newPage()
    page.onLoad({ id: '12' })
    assert.strictEqual(page.data.heroSized, false)
    assert.strictEqual(page.data.heroThumb, '')
    await flush()
    assert.strictEqual(page.data.heroThumb, 'https://oss/12-thumb.jpg', '详情接口的缩略图先铺上')
    assert.strictEqual(imageInfoCalls.length, 1)
    timers[0].fn()
    assert.strictEqual(page.data.heroSized, true, '超时按兜底比例先显示，不让整页一直空着')
    page.onHeroError()
    assert.strictEqual(page.data.heroFailed, true)
    assert.strictEqual(page.data.heroLoaded, false, '失败时缩略图层留着')
  }

  // ⑤ 版式：缩略图层与大图同高同封顶；等待态隐去大图、缩略图层与白卡
  {
    const wxml = read('subpackages/gallery/detail/detail.wxml')
    const wxss = read('subpackages/gallery/detail/detail.wxss')
    assert.ok(/binderror="onHeroError"/.test(wxml))
    assert.ok(
      /<view wx:if="\{\{!heroLoaded\}\}" class="detail-hero-cover" style="height: \{\{heroPad\}\}vw">/.test(wxml),
      '缩略图层与大图用同一个 heroPad'
    )
    assert.ok(wxml.indexOf('class="detail-hero"') < wxml.indexOf('class="detail-hero-cover"'), '缩略图层写在大图后面，叠在上面')
    assert.ok(/heroFailed \? '原图加载失败' : '加载中'/.test(wxml))
    assert.ok(/detail-shell--pending/.test(wxml) && /<view wx:if="\{\{!heroSized\}\}" class="detail-pending">/.test(wxml))
    assert.ok(/\.detail-hero-cover\s*\{[^}]*max-height:\s*var\(--hero-max\)/.test(wxss), '缩略图层与大图同源封顶')
    assert.ok(
      /\.detail-shell--pending \.detail-hero,\s*\.detail-shell--pending \.detail-hero-cover,\s*\.detail-shell--pending \.detail-body\s*\{[^}]*opacity:\s*0/.test(wxss),
      '等待态大图、缩略图层与白卡都隐去'
    )
  }

  console.log('gallery-detail-preview.test.js: all passed')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
