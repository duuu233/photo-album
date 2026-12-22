// 首页入口宫格 + 底栏收回两格（2026-08-21 改版；2026-12-18 新版 UI 改为 2×2 四项）。
//
// 锁这几件事：
//   ① 入口的顺序、文案与素材：2026-12-18 起按新版设计稿排 2×2——上传照片 / AI创作 / 官方图库 / 我的设备，
//      图标用产品给的新版图标 icon-*.png（2026-12-22 前是 .jpg），文件必须真实存在——引用一张不存在的图，小程序不会报错，只会渲染成空白；
//      （2026-08-21 ~ 2026-12-18 是 3×2 六项，素材 home-icon0N / 1N，已随改版删除）
//   ② 各项跳去哪：「上传照片」走投屏三道闸（登录/绑定/连接）后弹「选择投屏方式」弹层，其余各进各的页面；
//   ③ 设备图在六处引用点上不许被新素材顶掉（2026-10-22 起六处按机型取 thumb；
//      默认图原是 home-device-thumb，2026-12-18 新版 UI 起是 icon-device.jpg，见 tests/device-thumb.test.js）；
//   ④ 底栏只剩「首页 / 我的」两格、底色纯白不再用背景图，AI 与官方图库不再有 tab 入口。
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')

const navigations = []
global.wx = new Proxy(
  {
    navigateTo: options => {
      navigations.push(options.url)
      if (options.complete) options.complete()
    },
    switchTab: () => {},
    getStorageSync: () => '',
    setStorageSync: () => {},
    removeStorageSync: () => {}
  },
  {
    get(target, prop) {
      return prop in target ? target[prop] : () => {}
    }
  }
)
global.getApp = () => ({
  globalData: { selectedDevice: null },
  requireLogin: () => true,
  setSelectedDevice: () => {}
})

let home = null
global.Page = config => {
  home = config
}
require('../pages/home/home.js')

// ── ① 入口的顺序 / 文案 / 素材 ──────────────────────────────
// 2026-12-18 有意改口径：新版设计稿宫格 2×2 四项。原六项里「拍照投屏」「相册投屏」合成「上传照片」
// （点了弹「选择投屏方式」：拍照 / 相册 / 官方图库），「我的上传」只留在「我的」页。
// 判据不变：顺序与文案钉死、每项的图都必须真实存在、不留死字段。
const entries = home.data.homeEntries
assert.equal(entries.length, 4, '首页宫格是 2×2 四项（新版 UI）')
assert.deepEqual(
  entries.map(item => item.key),
  ['upload', 'ai', 'gallery', 'devices'],
  '顺序按新版设计稿：上传照片 / AI创作 / 官方图库 / 我的设备'
)
assert.deepEqual(
  entries.map(item => item.name),
  ['上传照片', 'AI创作', '官方图库', '我的设备']
)
assert.deepEqual(
  entries.map(item => item.icon),
  [
    '/assets/images/icon-image-add.png',
    '/assets/images/icon-magic-wand.png',
    '/assets/images/icon-gallery.png',
    '/assets/images/icon-trend.png'
  ],
  '图标用产品给的高清透明 PNG（2026-12-22 换，docs/相册新版UI/图标1(1)）'
)
entries.forEach(item => {
  assert.ok(
    fs.existsSync(path.join(root, item.icon.slice(1))),
    `素材缺失：${item.icon}`
  )
  // 2026-12-22 有意改口径：图标由白底 JPG 换成透明 PNG，.entry-icon 的 multiply 随之去掉。判据仍是
  // 「卡片上看不出白方块」，改为直接验图：必须是带透明通道的 PNG；长边够 3 倍屏（92rpx ≈ 46pt → 138px），不再发虚
  const png = fs.readFileSync(path.join(root, item.icon.slice(1)))
  assert.equal(png.toString('latin1', 1, 4), 'PNG', `${item.icon} 要是 PNG`)
  assert.equal(png[25], 6, `${item.icon} 要带透明通道，否则卡片上会露出白方块`)
  assert.ok(Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) >= 138, `${item.icon} 要够 3 倍屏显示`)
  // 2026-09-16 去掉的副标题 / 箭头徽标字段不许回来；新版标题统一深色，逐项配色字段也一并去掉
  assert.deepEqual(Object.keys(item).sort(), ['icon', 'key', 'name'], '每项只留 key / name / icon')
})

// 模板侧：卡里是「图标 + 左下标题 + 右下圆钮箭头」
{
  const wxml = fs
    .readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
  assert.ok(wxml.indexOf('class="entry-icon"') > -1, '图标还在')
  assert.ok(wxml.indexOf('class="entry-name"') > -1, '主标题还在')
  // 2026-12-18 有意改口径：新版设计稿右下角有白色圆钮箭头，箭头回来了，但改由 CSS 画（.entry-arrow__chevron），
  // 不再用 2026-09-16 前那批 home-icon1N 箭头徽标图；副标题那套结构仍不许回来
  assert.ok(/class="entry-arrow">\s*<view class="entry-arrow__chevron">/.test(wxml), '右下角圆钮箭头（CSS 画）')
  ;['entry-desc', 'entry-copy', 'entry-text'].forEach(cls => {
    assert.ok(
      wxml.indexOf(`class="${cls}"`) === -1,
      `${cls} 是副标题那套结构，2026-09-16 已按产品要求去掉`
    )
  })
  const wxss = fs
    .readFileSync(path.join(root, 'pages/home/home.wxss'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  const iconRule = /\.entry-icon\s*\{([^}]*)\}/.exec(wxss)
  assert.ok(iconRule, 'home.wxss 里找不到 .entry-icon')
  const iconSize = Number(/width:\s*([\d.]+)rpx/.exec(iconRule[1])[1])
  assert.ok(iconSize > 66, `图标保持 2026-09-16「拉大」之后的尺寸（当前 ${iconSize}rpx，拉大前是 66rpx）`)
  // 2026-12-18 有意改口径：主标题字号按新版设计稿 16pt = 32rpx（原「字号不变」的 28rpx 随改版作废）
  const nameRule = /\.entry-name\s*\{([^}]*)\}/.exec(wxss)
  assert.equal(
    Number(/font-size:\s*([\d.]+)rpx/.exec(nameRule[1])[1]),
    32,
    '主标题字号 32rpx（新版设计稿 16pt）'
  )
  assert.ok(/\.entry-arrow\s*\{[^}]*border-radius:\s*50%/.test(wxss), '箭头是圆钮')

  // 2026-12-22 产品要求：设备卡 + 四张宫格卡左右间距与「我的」页一致（.mine-body 的左右 padding）
  const mineCss = fs.readFileSync(path.join(root, 'pages/mine/mine.wxss'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const side = Number(/\.mine-body\s*\{[^}]*padding:\s*0 (\d+)rpx/.exec(mineCss)[1])
  assert.equal(Number(/\.entry-grid\s*\{[^}]*margin:\s*0 (\d+)rpx;/.exec(wxss)[1]), side, '宫格左右边距同「我的」页')
  assert.equal(Number(/\.device-carousel\s*\{[^}]*width:\s*calc\(100% - (\d+)rpx\)/.exec(wxss)[1]), side * 2, '设备卡左右边距同「我的」页')
  // 2026-12-22 产品要求：右上角添加设备按钮放回来；「Present Beauty」与下面的橙色短线去掉
  assert.ok(/class="hero-add-btn"[^>]*bindtap="startBindingScan"/.test(wxml), '右上角添加按钮进搜索设备页')
  assert.ok(!/Present Beauty|hero-subtitle|hero-line/.test(wxml), '英文副标语与橙色短线已去掉')
}

// ── ② 点哪一项去哪里 ──────────────────────────────────────────
const tap = key =>
  home.tapHomeEntry.call(home, { currentTarget: { dataset: { key } } })

navigations.length = 0
tap('uploads')
assert.equal(navigations.pop(), '/subpackages/album/list/list', '「我的上传」＝我的相册页')
tap('gallery')
assert.equal(navigations.pop(), '/subpackages/gallery/list/list', '「官方图库」进图库列表')
tap('devices')
assert.equal(navigations.pop(), '/subpackages/device/list/list', '「我的设备」进设备列表')
tap('ai')
assert.ok(
  String(navigations.pop()).startsWith('/subpackages/ai/chat/chat'),
  '「AI创作」进聊天页（是否带 sessionId 由 ai-last-session 决定，见 ai-last-session.test.js）'
)

// 「上传照片」走 ensureCanProject（登录 → 已绑定 → 已连接），通过后打开「选择投屏方式」弹层（MEDIA_SHEET 场景）；
// 这里只验分发接对了函数与弹层开合：真按下去会调相机/相册，不适合在 node 里跑。
let called = ''
const stub = Object.create(home)
stub.tapUploadEntry = () => {
  called = 'upload'
}
home.tapHomeEntry.call(stub, { currentTarget: { dataset: { key: 'upload' } } })
assert.equal(called, 'upload', '「上传照片」走 tapUploadEntry（含投屏三道闸）')
{
  const page = Object.create(home)
  page.data = Object.assign({}, home.data, { hasDevice: true })
  page.setData = function (patch) {
    this.data = Object.assign({}, this.data, patch)
  }
  page.ensureCanProject = async () => true
  ;(async () => {
    await home.tapUploadEntry.call(page)
    assert.equal(page.data.isMediaSheet, true, '三道闸过了就弹「选择投屏方式」')
    assert.equal(page.data.hasHomeOverlay, true, '弹层打开时首页内容与底栏变暗')
    navigations.length = 0
    home.chooseGallery.call(page)
    assert.equal(navigations.pop(), '/subpackages/gallery/list/list', '弹层「官方图库」进图库列表')
    assert.equal(page.data.isMediaSheet, false, '去图库前先收起弹层')
    page.ensureCanProject = async () => false
    await home.tapUploadEntry.call(page)
    assert.equal(page.data.isMediaSheet, false, '三道闸没过不弹')
  })().catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
{
  const wxml = fs.readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
  const sheet = wxml.slice(wxml.indexOf('isMediaSheet}}'), wxml.indexOf('</view>\n  </view>', wxml.indexOf('isMediaSheet}}')))
  assert.ok(
    ['bindtap="chooseCamera"', 'bindtap="chooseAlbum"', 'bindtap="chooseGallery"'].every(key => sheet.indexOf(key) > -1),
    '弹层三项：拍照 / 相册 / 官方图库（同设备详情、我的设备、投屏结果页的「选择投屏方式」）'
  )
  assert.ok(/<view class="media-sheet-title">选择投屏方式<\/view>/.test(sheet), '弹层标题同其他页')
}

// 2026-12-18 有意改口径：首页不再用 OSS 背景大图 + 本地占位图（两者同源那条约束随之作废），
// 改为新版 UI 的本地浅色底 + 飘带 SVG（.nui-bg），首屏不依赖任何远程图
// 首页背景改成 2026-08-21 的新图；本地占位图必须同源，否则会看见一次「换底色」
const homeWxml = fs.readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8')
assert.equal(home.data.homeBgImage, undefined, '首页不再有 OSS 背景图字段')
// 2026-12-18「重构的其余页面背景都按首页的替换」；2026-12-19 产品要求「所有页面背景统一」：
// app.json 注册的每个页面都必须用新版浅色底——要么放 .nui-bg 固定层，要么根容器 background: var(--nui-page-bg)
// （正文不定位的页面，样式可经 @import 继承）。飘带以 base64 写在 styles/new-ui.wxss 的 --nui-page-bg 里，只此一份。
{
  const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const pages = appJson.pages.slice()
  appJson.subpackages.forEach(sp => sp.pages.forEach(p => pages.push(`${sp.root}/${p}`)))
  const stripCss = text => text.replace(/\/\*[\s\S]*?\*\//g, '')
  const cssWithImports = (file, seen = new Set()) => {
    if (seen.has(file) || !fs.existsSync(path.join(root, file))) return ''
    seen.add(file)
    const text = stripCss(fs.readFileSync(path.join(root, file), 'utf8'))
    const imported = [...text.matchAll(/@import\s+['"]([^'"]+)['"]/g)]
      .map(m => cssWithImports(path.normalize(path.join(path.dirname(file), m[1])), seen))
    return text + imported.join('')
  }
  const resolveWxml = (file, seen = new Set()) => {
    if (seen.has(file)) return ''
    seen.add(file)
    const text = fs.readFileSync(path.join(root, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    const included = [...text.matchAll(/<include src="([^"]+)"/g)]
      .map(m => resolveWxml(path.normalize(path.join(path.dirname(file), m[1])), seen))
    return text + included.join('')
  }
  pages.forEach(page => {
    const layer = /class="nui-bg[" ]/.test(resolveWxml(`${page}.wxml`))
    const css = /background:\s*var\(--nui-page-bg\)/.test(cssWithImports(`${page}.wxss`))
    assert.ok(layer || css, `${page} 背景要用全站统一的新版浅色底（.nui-bg 或 var(--nui-page-bg)）`)
  })
  const skin = stripCss(fs.readFileSync(path.join(root, 'styles/new-ui.wxss'), 'utf8'))
  assert.ok(/--nui-page-bg:\s*url\(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+\) center top[\s\S]*?url\(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+\) center bottom[\s\S]*?#fbfdff;/.test(skin), '统一背景＝#FBFDFF 浅底 + 上下两组飘带（base64）')
  assert.ok(/\.nui-bg \{[^}]*position: fixed;[^}]*background: var\(--nui-page-bg\);/.test(skin), '.nui-bg 固定层画的就是这一套')
}

// 2026-08-21（当日追加）：**全项目页面背景统一成首页这张**。
// 判据分两半：全项目不许再有「活着的」旧背景引用；最早换的那四处要把旧地址留在注释里
//（产品要求：怕要用回去。其余页面的回滚依据写在 app.wxss 全站页面背景那段注释里）。
const BG_NEW = '202608211340094498724.jpg'
const BG_OLD = '202607310920402821453'

// 判「活着的引用」要先把注释剥掉——旧图正是**整段注释在文件里**（产品要求留着），
// 直接搜字符串会把注释当成没删干净。
const stripComments = (text, isStyle) =>
  isStyle
    ? text.replace(/\/\*[\s\S]*?\*\//g, '')
    : text.replace(/<!--[\s\S]*?-->/g, '')

const walk_ = dir => {
  const out = []
  fs.readdirSync(dir, { withFileTypes: true }).forEach(item => {
    if (item.name === 'node_modules' || item.name === '.git' || item.name === 'docs') return
    const full = path.join(dir, item.name)
    if (item.isDirectory()) out.push(...walk_(full))
    else if (/\.(wxml|wxss)$/.test(item.name)) out.push(full)
  })
  return out
}

const liveOldBg = walk_(root).filter(file =>
  stripComments(fs.readFileSync(file, 'utf8'), file.endsWith('.wxss')).indexOf(BG_OLD) > -1
)
assert.deepEqual(
  liveOldBg.map(f => path.relative(root, f)),
  [],
  '全项目页面背景已统一成首页那张，不该还有活着的旧背景引用（旧地址留注释即可）'
)
// 2026-12-19 起 2026-08-21 那张浅蓝墙面（BG_NEW）也退役：全站统一新版浅色底，同样只许留在注释里
const liveBg = walk_(root).filter(file =>
  stripComments(fs.readFileSync(file, 'utf8'), file.endsWith('.wxss')).indexOf(BG_NEW) > -1
)
assert.deepEqual(liveBg.map(f => path.relative(root, f)), [], '全站背景已统一成新版浅色底，不该再加载 OSS 浅蓝墙面')

// 最早换的四处：旧地址必须留在注释里，方便产品随时换回去。
// 2026-12-18 起「我的」「AI助手」改用新版浅色底，2026-08-21 那张（BG_NEW）也退进注释，两个地址都留着备回滚，判据不变
const archivedOldBg = [
  ['pages/mine/mine.wxml', '我的'],
  ['subpackages/ai/chat/chat.wxml', 'AI助手'],
  ['subpackages/album/list/list.wxml', '我的相册'],
  ['subpackages/gallery/shared.wxss', '官方图库（三页共用 .gallery-shell）']
]
archivedOldBg.forEach(([file, label]) => {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  assert.ok(text.indexOf(BG_NEW) > -1, `${label} 的背景要换成首页那张`)
  assert.ok(
    text.indexOf(BG_OLD) > -1,
    `${label} 要把旧背景注释保留下来（产品要求：怕还要用回去）`
  )
})

// 整体回滚的依据写在 app.wxss 里（19 个页面逐个加注释太吵，收口成一处）
const appWxss = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
assert.ok(
  appWxss.indexOf(BG_OLD) > -1 && appWxss.indexOf(BG_NEW) > -1,
  'app.wxss 的全站背景注释里要同时记着新旧两个背景地址，否则全站回滚无据可依'
)

// 2026-12-18 有意改口径：「我的」页改用新版浅色底（.nui-bg，本地 SVG），不再有远程大图，
// 原「占位图必须与大图同源」的约束随之作废（home-bg-placeholder.jpg 已删）；暖白旧背景的占位图仍按产品要求留着
// （「我的」页背景与首页同一套，已在上面新版六页一起钉住）
assert.ok(
  fs.existsSync(path.join(root, 'assets/images/mine-bg-placeholder.jpg')),
  '原背景的占位图按产品要求留着（要换回旧背景时和注释里那两行一起恢复）'
)
// 只认节点、不认文字：注释里还留着这句话（说明为什么删的），不该被当成漏删
assert.ok(
  homeWxml.indexOf('class="projection-title"') === -1,
  '小标题「选择投屏方式」按产品要求已去掉'
)

// ── ③ home-icon0N/1N 是首页宫格专属，别的页面不许再引用 ──────────
//
// 2026-08-21 改版把 home-icon01~06 这批名字给了新素材，而**旧的** home-icon02.png 是
// 首页/设备列表/设备详情/搜索设备/命名弹窗/投屏选设备六处共用的那张橙色设备图 ——
// 改名时漏改任何一处，那一处不会报错，只会安静地换成新的蓝色相册图标（当天就这么翻过车）。
// 旧图已更名为 home-device-thumb.png，这里把「谁该用哪张」钉死。
//
// 2026-10-22 有意改动：六处不再写死这张图，改为按机型取设备的 thumb（EB-169 / EC-370 有各自的图），
// 取不到才落回 home-device-thumb。断言随之挪到新写法上，守的判据不变：
// 六处都必须落回同一张默认设备图，不许被首页宫格素材顶掉。
// 2026-12-18 有意改口径：默认设备图换成产品给的 icon-device.jpg（EF6-370 / EF6-589 直接用它），home-device-thumb 已删。
// 2026-12-22：icon-device.jpg 太小发虚，按线稿重画成 icon-device.png，判据不变。
{
  const deviceThumbUsers = [
    'pages/home/home.wxml',
    'subpackages/device/list/list.wxml',
    'subpackages/device/detail/detail.wxml',
    'subpackages/device/bind/bind.wxml',
    'components/device-name-dialog/device-name-dialog.wxml',
    'components/device-picker-sheet/device-picker-sheet.wxml'
  ]
  deviceThumbUsers.forEach(file => {
    const text = fs.readFileSync(path.join(root, file), 'utf8')
    assert.ok(
      /src="\{\{(?:item\.|device\.)?thumb \|\| '\/assets\/images\/icon-device\.png'\}\}"/.test(text),
      `${file} 的设备图必须按机型取 thumb，且默认落回 icon-device.png`
    )
  })
  assert.ok(
    fs.existsSync(path.join(root, 'assets/images/icon-device.png')),
    '设备图文件必须在'
  )

  // 全项目扫一遍：除首页的 HOME_ENTRIES 之外，任何地方都不该再出现 home-icon0N/1N
  const walk = dir => {
    const out = []
    fs.readdirSync(dir, { withFileTypes: true }).forEach(item => {
      if (item.name === 'node_modules' || item.name === '.git') return
      const full = path.join(dir, item.name)
      if (item.isDirectory()) out.push(...walk(full))
      else if (/\.(wxml|wxss)$/.test(item.name)) out.push(full)
    })
    return out
  }
  // 2026-12-18：首页宫格不再用 home-icon0N（换成新版图标），只剩 home-icon05 一张给各处「选择投屏方式」弹层的
  // 官方图库选项借用；首页自己的「上传照片」弹层也是这一行，加进放行名单。
  // 2026-12-11 有意用法：投屏结果页「继续投屏」弹层新增「官方图库」选项，借首页宫格官方图库的线稿图标
  // home-icon05 做左侧图卡。2026-12-14 起：① 右侧箭头按产品要求改用与「拍照」同一张
  //（home-camera-card-right-icon，原来借的官方图库箭头徽标 home-icon15 不再用）；② 我的设备、蓝牙 / WiFi 设备详情
  // 三处「选择投屏方式」弹层也加上这一项。只放行这五个文件里的 home-icon05 一张，其余照旧不许写死；
  // 并要求官方图库那一行的右侧箭头确实是「拍照」那张。
  const galleryOptionPages = {
    [path.join(root, 'subpackages/projection/result/result.wxml')]: true,
    [path.join(root, 'subpackages/projection/wifi-result/wifi-result.wxml')]: true,
    [path.join(root, 'subpackages/device/list/list.wxml')]: true,
    [path.join(root, 'subpackages/device/detail/detail.wxml')]: true,
    [path.join(root, 'subpackages/device/wifi-detail/wifi-detail.wxml')]: true,
    [path.join(root, 'pages/home/home.wxml')]: true
  }
  Object.keys(galleryOptionPages).forEach(file => {
    const text = fs.readFileSync(file, 'utf8')
    const used = (text.match(/src="\/assets\/images\/home-icon\d\d\.png"/g) || []).sort()
    assert.deepEqual(
      used,
      ['src="/assets/images/home-icon05.png"'],
      `${file} 只该用官方图库的线稿图标（弹层的官方图库选项）`
    )
    const at = text.indexOf('bindtap="chooseGallery"')
    assert.ok(at > -1, `${file} 用这张图的理由是官方图库选项，选项得在`)
    const row = text.slice(at, text.indexOf('取消', at))
    assert.ok(
      /class="round-arrow"\s+src="\/assets\/images\/home-camera-card-right-icon\.png"/.test(row),
      `${file} 官方图库那一行的右侧箭头要与「拍照」同一张`
    )
  })
  const offenders = walk(root)
    .filter(file => !file.includes(`${path.sep}docs${path.sep}`))
    .filter(file => !galleryOptionPages[file])
    .filter(file =>
      /src="\/assets\/images\/home-icon\d\d\.png"/.test(fs.readFileSync(file, 'utf8'))
    )
  assert.deepEqual(
    offenders,
    [],
    'home-icon05 只给「选择投屏方式」弹层的官方图库选项用；其余模板里写死 home-icon＝多半是改名漏改'
  )
}

// ── ④ 底栏只剩两格 ────────────────────────────────────────────
const tabbarWxml = fs.readFileSync(
  path.join(root, 'components/custom-tabbar/custom-tabbar.wxml'),
  'utf8'
)
assert.equal(
  (tabbarWxml.match(/class="tab-item/g) || []).length,
  2,
  '底栏只保留「首页 / 我的」两格'
)
// 同样只认绑定、不认注释文字（注释里写着这两格为什么没了）
assert.ok(
  tabbarWxml.indexOf('bindtap="goAi"') === -1 &&
    tabbarWxml.indexOf('bindtap="goGallery"') === -1,
  'AI 与官方图库不再有 tab 入口（已搬到首页宫格）'
)

const tabbarWxss = fs.readFileSync(
  path.join(root, 'components/custom-tabbar/custom-tabbar.wxss'),
  'utf8'
)
assert.ok(
  /grid-template-columns:\s*repeat\(2,\s*1fr\)/.test(tabbarWxss),
  '两格就得按两列分，否则两个 tab 会挤在胶囊左半边'
)

// 2026-08-21（当日二次要求）：胶囊底色改纯白、不再用背景图，阴影改由 CSS 画。
// 旧的整图方案按产品要求留在注释里，所以判据同样得先剥注释。
assert.ok(
  /background:\s*#ffffff/.test(stripComments(tabbarWxss)),
  '底栏胶囊底色＝纯白'
)
assert.ok(
  /box-shadow:/.test(stripComments(tabbarWxss)),
  '原来的阴影内置在背景图里，去掉图之后必须由 CSS 补上，否则胶囊会「浮不起来」'
)
assert.ok(
  stripComments(tabbarWxml).indexOf('home-bottom-btn.png') === -1,
  '底栏不再引用背景图（图片文件与旧样式留注释备查）'
)

console.log('home-entries.test.js 全部通过')
