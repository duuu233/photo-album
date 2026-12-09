// 官方图库：列表 → 详情带缩略图，原图到之前先铺缩略图 + 转圈图标（第四轮起不再有「加载中」文字）。
//
// 2026-12-09 两轮需求：
//   上午：横图点进详情有时加载很久，加载过程中先被撑高、加载完又缩回去 —— 详情大图原按 3:4 兜底、
//         等原图 bindload 才按比例校正。当时改为列表交比例与缩略图、比例未知先隐去转圈。
//   下午（有意改口径）：详情改为大图固定占首屏 3/4、aspectFill 居中裁切（见 gallery-detail-hero.test.js）。
//         高度固定后不再有「先高后矮」，比例与「比例未知先隐去」都不需要了，本文件相应改判据：
//   ① 列表 / 收藏页点卡片时把缩略图交给详情（gallery-api rememberPreview / previewOf，比例照记、详情不用）；
//   ② 详情先铺缩略图 +「加载中」角标，原图 bindload 后撤掉这一层；不量图、不等、不隐去；
//   ③ 直接打开（没有列表交来的缩略图）用详情接口的 imgThumb；
//   ④ 原图加载失败保留缩略图，角标改成失败提示。
//   第三轮（同日）：横图（宽 > 高）不裁不拉伸——宽满屏、高按自身比例；第五轮起在导航栏下沿与白卡之间
//   上下居中（原来贴着白卡）；版式依次按列表比例 / 缩略图 bindload / 原图 bindload（以原图为准）定；横图时导航不沉浸。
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
global.setTimeout = (fn, ms) => {
  timers.push({ fn, ms })
  return timers.length
}
global.clearTimeout = () => {}

const details = {
  10: { productImgId: 10, img: 'https://oss/10.jpg', imgThumb: 'https://oss/10-thumb.jpg' },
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
const LANDSCAPE_4_3 = 'top: calc((var(--hero-h) + var(--nav-h, 64px) - 75vw) / 2); height: 75vw;'

// 第五轮：横图在「导航栏下沿 ~ 白卡上沿」之间上下居中——按机型把内联样式算成 px，上下留白相等
function landscapeGaps(style, vp) {
  const toPx = expr =>
    // eslint-disable-next-line no-new-func
    Function(`"use strict"; return (${expr
      .replace(/var\(--hero-h\)/g, `${vp.vh * 0.7}`)
      .replace(/var\(--nav-h, 64px\)/g, `${vp.navHeight}`)
      .replace(/calc\(/g, '(')
      .replace(/([\d.]+)vw/g, (_, n) => `(${n} * ${vp.vw / 100})`)})`)()
  const top = toPx(/top: (calc\(.*?\));/.exec(style)[1])
  const height = toPx(/height: ([\d.]+vw);/.exec(style)[1])
  return { above: top - vp.navHeight, below: vp.vh * 0.7 - (top + height) }
}

async function main() {
  // ① 列表交过来的预览
  {
    const columns = [[{ id: '1', ratio: 0.75, thumbUrl: 't1' }], [{ id: '2', ratio: 1.5, thumbUrl: 't2' }]]
    assert.strictEqual(galleryApi.findInColumns(columns, 2), columns[1][0], '按 id 找回那一张（数字 / 字符串都认）')
    assert.strictEqual(galleryApi.findInColumns(columns, 'x'), null)
    galleryApi.rememberPreview(columns[1][0])
    assert.deepStrictEqual(galleryApi.previewOf('2'), { ratio: 1.5, thumbUrl: 't2' })
    galleryApi.rememberPreview(null)
    assert.strictEqual(galleryApi.previewOf('nope'), null)
    for (const file of ['subpackages/gallery/list/list.js', 'subpackages/gallery/favorites/favorites.js']) {
      assert.ok(
        /galleryApi\.rememberPreview\(galleryApi\.findInColumns\(this\.data\.columns, id\)\)[\s\S]{0,40}wx\.navigateTo/.test(read(file)),
        `${file} 点卡片先把缩略图交给详情再跳转`
      )
    }
    const detail = await galleryApi.getPhotoDetail(10)
    assert.strictEqual(detail.thumbUrl, 'https://oss/10-thumb.jpg', '详情也带缩略图（直接打开时用）')
  }

  // ② 有列表缩略图：先铺它，不量图、不等、不隐去；原图到了撤掉缩略图层
  {
    galleryApi.rememberPreview({ id: '10', ratio: 4 / 3, thumbUrl: 'thumb-10' })
    timers.length = 0
    imageInfoCalls.length = 0
    const page = newPage()
    page.onLoad({ id: '10' })
    assert.strictEqual(page.data.heroThumb, 'thumb-10', '先铺列表里的缩略图')
    assert.strictEqual(page.data.heroLoaded, false, '原图没到前盖着缩略图层与「加载中」')
    assert.strictEqual(imageInfoCalls.length, 0, '高度固定，不用量图')
    assert.strictEqual(timers.length, 0, '没有「比例未知先隐去」的等待')
    assert.ok(!('heroPad' in page.data) && !('heroSized' in page.data), '不再按比例定高度、也没有等待态')
    // 列表比例 4:3 是横图：首屏就上下居中（图高 75vw，在导航下沿与 --hero-h 之间居中）
    assert.strictEqual(page.data.heroLandscape, true)
    assert.strictEqual(page.data.heroLandscapeStyle, LANDSCAPE_4_3)
    await flush()
    assert.strictEqual(page.data.photo.url, 'https://oss/10.jpg')
    assert.strictEqual(page.data.heroThumb, 'thumb-10', '详情回来不覆盖已铺的缩略图')
    page.onHeroLoad({ detail: { width: 1600, height: 1200 } })
    assert.strictEqual(page.data.heroLoaded, true, '原图到了撤掉缩略图层')
    assert.strictEqual(page.data.heroLandscapeStyle, LANDSCAPE_4_3, '原图同比例，版式不动')
  }

  // 横 / 竖判定：竖图与方图不走横图版式；缩略图先定、原图为准；原图到了以后缩略图不再改
  {
    galleryApi.rememberPreview({ id: '20', ratio: 0.75, thumbUrl: 'thumb-20' })
    const portrait = newPage()
    portrait.onLoad({ id: '20' })
    assert.strictEqual(portrait.data.heroLandscape, false, '竖图照旧铺满裁切')
    assert.strictEqual(portrait.data.heroLandscapeStyle, '')
    portrait.onHeroLoad({ detail: { width: 1000, height: 1000 } })
    assert.strictEqual(portrait.data.heroLandscape, false, '方图按竖图处理')

    const unknown = newPage()
    unknown.onLoad({ id: 'no-preview' })
    assert.strictEqual(unknown.data.heroLandscape, false, '没有比例时先按竖图')
    unknown.onThumbLoad({ detail: { width: 1920, height: 1080 } })
    assert.strictEqual(
      unknown.data.heroLandscapeStyle,
      'top: calc((var(--hero-h) + var(--nav-h, 64px) - 56.25vw) / 2); height: 56.25vw;',
      '缩略图解码后定为横图'
    )
    unknown.onHeroLoad({ detail: { width: 900, height: 1200 } })
    assert.strictEqual(unknown.data.heroLandscape, false, '以原图为准：原图是竖图就回到铺满裁切')
    unknown.onThumbLoad({ detail: { width: 1920, height: 1080 } })
    assert.strictEqual(unknown.data.heroLandscape, false, '原图到了以后缩略图不再改版式')
  }

  // 横图上下居中：三种机型、4:3 与 16:9，导航下沿到图顶 = 图底到白卡，且都不为负（图不压导航、不压白卡）
  {
    const viewports = [
      { name: 'iPhone 13', vw: 390, vh: 844, navHeight: 91 },
      { name: '小屏 SE', vw: 320, vh: 568, navHeight: 64 },
      { name: '大屏安卓', vw: 412, vh: 915, navHeight: 96 }
    ]
    const styles = [LANDSCAPE_4_3, 'top: calc((var(--hero-h) + var(--nav-h, 64px) - 56.25vw) / 2); height: 56.25vw;']
    for (const vp of viewports) {
      for (const style of styles) {
        const { above, below } = landscapeGaps(style, vp)
        assert.ok(Math.abs(above - below) < 0.01, `${vp.name}：横图上下留白应相等（上 ${above.toFixed(2)} / 下 ${below.toFixed(2)}）`)
        assert.ok(above > 0, `${vp.name}：横图不该压到导航栏`)
      }
    }
    assert.ok(
      /--hero-h:\s*70vh/.test(read('subpackages/gallery/detail/detail.wxss')),
      '上面按 --hero-h = 70vh 算；改了比例这里要一起改'
    )
  }

  // ③ 直接打开：用详情接口的缩略图；④ 原图失败保留缩略图
  {
    const page = newPage()
    page.onLoad({ id: '12' })
    assert.strictEqual(page.data.heroThumb, '')
    await flush()
    assert.strictEqual(page.data.heroThumb, 'https://oss/12-thumb.jpg', '详情接口的缩略图先铺上')
    page.onHeroError()
    assert.strictEqual(page.data.heroFailed, true)
    assert.strictEqual(page.data.heroLoaded, false, '失败时缩略图层留着')
  }

  // ⑤ 版式：缩略图层与大图同高（--hero-h）、同样 aspectFill；不再有等待态
  {
    const wxml = read('subpackages/gallery/detail/detail.wxml')
    const wxss = read('subpackages/gallery/detail/detail.wxss').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(/binderror="onHeroError"/.test(wxml))
    assert.ok(
      /<view wx:if="\{\{!heroLoaded\}\}" class="detail-hero-cover \{\{heroLandscape \? 'detail-hero-cover--landscape' : ''\}\}" style="\{\{heroLandscapeStyle\}\}">/.test(wxml),
      '缩略图层与大图同一套横 / 竖版式'
    )
    assert.ok(
      /class="detail-hero-thumb" src="\{\{heroThumb\}\}" mode="\{\{heroLandscape \? 'aspectFit' : 'aspectFill'\}\}" bindload="onThumbLoad"/.test(wxml),
      '缩略图与大图同样的 mode，解码后用来先定横竖'
    )
    assert.ok(wxml.indexOf('class="detail-hero ') < wxml.indexOf('class="detail-hero-cover'), '缩略图层写在大图后面，叠在上面')
    assert.ok(/<page-nav[^>]*immersive="\{\{!heroLandscape\}\}"/.test(wxml), '横图上方是空白，导航不沉浸（深色标题）')
    assert.ok(
      /\.detail-hero--landscape,\s*\.detail-hero-cover--landscape\s*\{[^}]*background:\s*transparent/.test(wxss),
      '横图上方露页面底色当空白，不要灰底'
    )
    // 第四轮：加载中只留居中的转圈图标（不再有「加载中」文字），失败时才出文字提示
    assert.ok(
      /<view wx:if="\{\{!heroFailed\}\}" class="detail-hero-loading"[^>]*aria-label="图片加载中">\s*<view class="detail-hero-spinner"><\/view>\s*<\/view>/.test(wxml),
      '加载中只放转圈图标'
    )
    assert.ok(/<view wx:else class="detail-hero-failed">原图加载失败<\/view>/.test(wxml), '失败时文字提示')
    assert.ok(!/>\s*加载中\s*</.test(wxml) && !/'加载中'/.test(wxml), '不再显示「加载中」文字')
    assert.ok(/\.detail-hero-loading\s*\{[^}]*top:\s*50%[^}]*transform:\s*translate\(-50%, -50%\)/.test(wxss), '转圈居中')
    assert.ok(!/detail-shell--pending|detail-pending|heroSized/.test(wxml), '不再有「比例未知先隐去」')
    assert.ok(/\.detail-hero-cover\s*\{[^}]*height:\s*var\(--hero-h\)/.test(wxss), '缩略图层与大图同高')
  }

  console.log('gallery-detail-preview.test.js: all passed')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
