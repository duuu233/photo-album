// 官方图库：列表 → 详情带缩略图，原图到之前先铺缩略图 + 转圈图标。
//
// 2026-12-09 同日几轮：
//   上午：横图点进详情先撑高再缩回 —— 当时列表交比例与缩略图、比例未知先隐去转圈；
//   下午起图片框固定（不再随比例变高矮），比例与等待态都不需要了；中间几轮的竖图裁切、横图单独定位，
//   第六轮（产品：不压缩不截取，长竖图左右留白）统一为一个框 + aspectFit，横竖不分两套（几何见 gallery-detail-hero.test.js）。
// 本文件守：
//   ① 列表 / 收藏页点卡片时把缩略图交给详情（gallery-api rememberPreview / previewOf）；
//   ② 详情先铺缩略图 + 居中转圈，原图 bindload 后撤掉这一层；不量图、不等、不隐去，也不分横竖；
//   ③ 直接打开（没有列表交来的缩略图）用详情接口的 imgThumb；
//   ④ 原图加载失败保留缩略图，转圈换成「原图加载失败」提示；
//   ⑤ 加载中只放转圈图标（第四轮去掉「加载中」文字）；
//   ⑥ 点图片看大图（同日）：点击挂在盖住图片框的 .detail-spacer 上，系统全屏预览原图，
//      原图失败 / 详情没回来退回缩略图，连点只开一次。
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
const previewCalls = []
global.wx = {
  getStorageSync: () => undefined,
  setStorageSync: () => {},
  navigateBack: () => {},
  getImageInfo: options => imageInfoCalls.push(options),
  previewImage: options => previewCalls.push(options)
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

  // ② 有列表缩略图：先铺它，不量图、不等、不隐去、不分横竖；原图到了撤掉缩略图层
  {
    galleryApi.rememberPreview({ id: '10', ratio: 4 / 3, thumbUrl: 'thumb-10' })
    timers.length = 0
    imageInfoCalls.length = 0
    const page = newPage()
    page.onLoad({ id: '10' })
    assert.strictEqual(page.data.heroThumb, 'thumb-10', '先铺列表里的缩略图')
    assert.strictEqual(page.data.heroLoaded, false, '原图没到前盖着缩略图层与转圈')
    assert.strictEqual(imageInfoCalls.length, 0, '不用量图')
    assert.strictEqual(timers.length, 0, '没有等待态')
    for (const key of ['heroPad', 'heroSized', 'heroLandscape', 'heroLandscapeStyle']) {
      assert.ok(!(key in page.data), `不再有 ${key}：图片框固定、aspectFit 自己按比例缩进`)
    }
    await flush()
    assert.strictEqual(page.data.photo.url, 'https://oss/10.jpg')
    assert.strictEqual(page.data.heroThumb, 'thumb-10', '详情回来不覆盖已铺的缩略图')
    page.onHeroLoad({ detail: { width: 1600, height: 1200 } })
    assert.strictEqual(page.data.heroLoaded, true, '原图到了撤掉缩略图层')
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

  // ⑤ 版式：缩略图层与图片同框同 aspectFit；加载中只有居中转圈；导航不沉浸
  {
    const wxml = read('subpackages/gallery/detail/detail.wxml')
    const wxss = read('subpackages/gallery/detail/detail.wxss').replace(/\/\*[\s\S]*?\*\//g, '')
    assert.ok(/binderror="onHeroError"/.test(wxml))
    assert.ok(/<view wx:if="\{\{!heroLoaded\}\}" class="detail-hero-cover">/.test(wxml), '缩略图层没有内联尺寸')
    assert.ok(/class="detail-hero-thumb" src="\{\{heroThumb\}\}" mode="aspectFit"/.test(wxml), '缩略图同样不裁不拉伸')
    assert.ok(wxml.indexOf('class="detail-hero"') < wxml.indexOf('class="detail-hero-cover"'), '缩略图层写在图片后面，叠在上面')
    assert.ok(!/heroLandscape|detail-shell--pending|heroSized/.test(wxml), '不分横竖、没有等待态')
    assert.ok(/<page-nav title="图片详情" bind:measure="onNavMeasure"><\/page-nav>/.test(wxml), '导航不沉浸（图片在导航下方）')
    assert.ok(
      /\.detail-hero-cover\s*\{[^}]*top:\s*var\(--nav-h, 64px\)[^}]*height:\s*calc\(var\(--hero-h\) - var\(--nav-h, 64px\)\)/.test(wxss),
      '缩略图层与图片同一个框'
    )
    // 加载中只有居中转圈，失败时才出文字
    assert.ok(
      /<view wx:if="\{\{!heroFailed\}\}" class="detail-hero-loading"[^>]*aria-label="图片加载中">\s*<view class="detail-hero-spinner"><\/view>\s*<\/view>/.test(wxml),
      '加载中只放转圈图标'
    )
    assert.ok(/<view wx:else class="detail-hero-failed">原图加载失败<\/view>/.test(wxml), '失败时文字提示')
    assert.ok(!/>\s*加载中\s*</.test(wxml) && !/'加载中'/.test(wxml), '不再显示「加载中」文字')
    assert.ok(/\.detail-hero-loading\s*\{[^}]*top:\s*50%[^}]*transform:\s*translate\(-50%, -50%\)/.test(wxss), '转圈居中')
  }

  // ⑥ 点图片看大图
  {
    const wxml = read('subpackages/gallery/detail/detail.wxml')
    const spacerTag = /<view class="detail-spacer"[^>]*>/.exec(wxml)[0]
    assert.ok(/bindtap="onPreviewHero"/.test(spacerTag), '点击挂在留白块上：图片框垫在透明滚动层下面，自己收不到点击')
    assert.ok(
      wxml.indexOf('class="fold-scroll"') > -1 && wxml.indexOf('class="fold-scroll"') < wxml.indexOf('class="detail-spacer"'),
      '留白块在滚动层里、正好盖住图片框，白卡上滑时跟着一起走'
    )
    const heroTag = /<image[^>]*class="detail-hero"[\s\S]*?><\/image>/.exec(wxml)[0]
    assert.ok(!/bindtap/.test(heroTag), '不挂在图片上：被滚动层盖着，点不到')

    const tap = data => {
      const page = newPage()
      page.setData(data)
      previewCalls.length = 0
      page.onPreviewHero()
      return page
    }
    const photo = url => ({ id: '10', title: '', desc: '', url, favorited: false })

    const page = tap({ photo: photo('https://oss/10.jpg'), heroThumb: 'thumb-10', heroFailed: false })
    assert.deepStrictEqual(previewCalls, [{ urls: ['https://oss/10.jpg'], current: 'https://oss/10.jpg' }], '默认预览原图')
    page.onPreviewHero()
    assert.strictEqual(previewCalls.length, 1, '连点只开一次（tapGuard 冷却）')

    tap({ photo: photo('https://oss/10.jpg'), heroThumb: 'thumb-10', heroFailed: true })
    assert.deepStrictEqual(previewCalls[0].urls, ['thumb-10'], '原图加载失败时看缩略图')

    tap({ photo: photo(''), heroThumb: 'thumb-10', heroFailed: false })
    assert.deepStrictEqual(previewCalls[0].urls, ['thumb-10'], '详情还没回来先看缩略图')

    tap({ photo: photo('https://oss/10.jpg'), heroThumb: '', heroFailed: true })
    assert.deepStrictEqual(previewCalls[0].urls, ['https://oss/10.jpg'], '失败又没缩略图：再试一次原图')

    tap({ photo: photo(''), heroThumb: '', heroFailed: false })
    assert.strictEqual(previewCalls.length, 0, '两样都没有不响应')
  }

  console.log('gallery-detail-preview.test.js: all passed')
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
