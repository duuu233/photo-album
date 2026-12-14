// 首页六大入口 + 底栏收回两格（2026-08-21 改版）。
//
// 锁三件事：
//   ① 六项的顺序、文案与素材：按设计稿 assets/首页调整/首页-内容调整UI.jpg 排 3×2，
//      素材命名规律是「home-icon0N = 第 N 项线稿图标，home-icon1N = 同一项的箭头徽标」，
//      12 个文件必须真实存在——引用一张不存在的图，小程序不会报错，只会渲染成空白；
//   ② 六项各自跳去哪：前两项走投屏三道闸（登录/绑定/连接），后四项各进各的页面；
//   ③ 设备图（原 home-icon02，现 home-device-thumb）在六处引用点上不许被新素材顶掉
//      （2026-10-22 起六处按机型取 thumb，默认图仍是 home-device-thumb，见 tests/device-thumb.test.js）；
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

// ── ① 六项的顺序 / 文案 / 素材 ────────────────────────────────
const entries = home.data.homeEntries
assert.equal(entries.length, 6, '首页宫格是 3×2 六项')
assert.deepEqual(
  entries.map(item => item.key),
  ['camera', 'album', 'uploads', 'ai', 'gallery', 'devices'],
  '顺序按设计稿：拍照投屏 / 相册投屏 / 我的上传 / AI创作 / 官方图库 / 我的设备'
)
assert.deepEqual(
  entries.map(item => item.name),
  ['拍照投屏', '相册投屏', '我的上传', 'AI创作', '官方图库', '我的设备']
)

entries.forEach((item, index) => {
  const n = index + 1
  assert.equal(
    item.icon,
    `/assets/images/home-icon0${n}.png`,
    '第 N 项的线稿图标固定叫 home-icon0N'
  )
  assert.ok(
    fs.existsSync(path.join(root, item.icon.slice(1))),
    `素材缺失：${item.icon}`
  )
  assert.ok(/^#[0-9A-F]{6}$/i.test(item.color), '每项都要有标题主色')
  // 2026-09-16 产品要求「去掉副标题和右侧箭头」：这两个字段连同模板节点一起删了。
  // 钉住字段而不只是模板，是因为留着死数据最容易让下一个人以为「还在用」。
  assert.equal(item.desc, undefined, '副标题已去掉，HOME_ENTRIES 不该再留 desc')
  assert.equal(item.arrow, undefined, '箭头徽标已去掉，HOME_ENTRIES 不该再留 arrow')
})

// 模板侧：卡里只剩「图标 + 主标题」两件
{
  const wxml = fs
    .readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
  assert.ok(wxml.indexOf('class="entry-icon"') > -1, '图标还在')
  assert.ok(wxml.indexOf('class="entry-name"') > -1, '主标题还在')
  ;['entry-desc', 'entry-arrow', 'entry-copy', 'entry-text'].forEach(cls => {
    assert.ok(
      wxml.indexOf(`class="${cls}"`) === -1,
      `${cls} 是副标题/箭头那套结构，2026-09-16 已按产品要求去掉`
    )
  })
  // 图标要比改版前大一档（66rpx）：产品这轮的原话是「把图标拉大」
  const wxss = fs
    .readFileSync(path.join(root, 'pages/home/home.wxss'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  const iconRule = /\.entry-icon\s*\{([^}]*)\}/.exec(wxss)
  assert.ok(iconRule, 'home.wxss 里找不到 .entry-icon')
  const iconSize = Number(/width:\s*([\d.]+)rpx/.exec(iconRule[1])[1])
  assert.ok(iconSize > 66, `图标要拉大（当前 ${iconSize}rpx，改版前是 66rpx）`)
  // 主标题字号「不变」也是产品明确说的
  const nameRule = /\.entry-name\s*\{([^}]*)\}/.exec(wxss)
  assert.equal(
    Number(/font-size:\s*([\d.]+)rpx/.exec(nameRule[1])[1]),
    28,
    '主标题字号保持 28rpx（产品：主标题字号不变）'
  )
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

// 前两项统一走 ensureCanProject（登录 → 已绑定 → 已连接），这里只验分发接对了函数：
// 真按下去会调相机/相册，不适合在 node 里跑。
let called = ''
const stub = Object.create(home)
stub.tapCameraEntry = () => {
  called = 'camera'
}
stub.tapAlbumEntry = () => {
  called = 'album'
}
home.tapHomeEntry.call(stub, { currentTarget: { dataset: { key: 'camera' } } })
assert.equal(called, 'camera', '「拍照投屏」仍走 tapCameraEntry（含投屏三道闸）')
home.tapHomeEntry.call(stub, { currentTarget: { dataset: { key: 'album' } } })
assert.equal(called, 'album', '「相册投屏」仍走 tapAlbumEntry')

// 首页背景改成 2026-08-21 的新图；本地占位图必须同源，否则会看见一次「换底色」
const homeWxml = fs.readFileSync(path.join(root, 'pages/home/home.wxml'), 'utf8')
assert.ok(
  home.data.homeBgImage.indexOf('202608211340094498724.jpg') > -1,
  '首页背景图＝2026-08-21 换的那张 OSS 图'
)
assert.ok(
  fs.existsSync(path.join(root, 'assets/images/home-bg-placeholder.jpg')),
  '本地占位背景图必须在'
)

// 2026-08-21（当日追加）：**全项目页面背景统一成首页这张**。
// 判据分两半：全项目不许再有「活着的」旧背景引用；最早换的那四处要把旧地址留在注释里
//（产品要求：怕要用回去。其余页面的回滚依据写在 app.wxss .mock-bg 那段注释里）。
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

// 最早换的四处：旧地址必须留在注释里，方便产品随时换回去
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
  'app.wxss 的 .mock-bg 注释里要同时记着新旧两个背景地址，否则全站回滚无据可依'
)

// 「我的」页是唯一带本地占位图的一页：占位图必须与它的大图同源，两者一起换
const mineWxml = fs.readFileSync(path.join(root, 'pages/mine/mine.wxml'), 'utf8')
assert.ok(
  mineWxml.indexOf('src="/assets/images/home-bg-placeholder.jpg"') > -1,
  '「我的」页背景已与首页同源，占位图要跟着用 home-bg-placeholder.jpg'
)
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
      /src="\{\{(?:item\.|device\.)?thumb \|\| '\/assets\/images\/home-device-thumb\.png'\}\}"/.test(text),
      `${file} 的设备图必须按机型取 thumb，且默认落回 home-device-thumb.png`
    )
  })
  assert.ok(
    fs.existsSync(path.join(root, 'assets/images/home-device-thumb.png')),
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
    [path.join(root, 'subpackages/device/wifi-detail/wifi-detail.wxml')]: true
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
    'home-icon0N/1N 只属于首页宫格，且只在 home.js 的 HOME_ENTRIES 里拼路径；模板里直接写死＝多半是改名漏改'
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
  'AI 与官方图库不再有 tab 入口（已搬到首页六宫格）'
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
