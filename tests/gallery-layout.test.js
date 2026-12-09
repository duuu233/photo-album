// 官方图库三页的版式回归（2026-08-12 产品三条）。
//
// 全是「改坏了没有任何地方会报错、只有肉眼能看出来」的约束：
//   ① 「我的收藏」入口从「我的」页搬到官方图库分类条右端 —— 两处都留着就是两个入口指同一页；
//   ② 收藏按钮必须**在横滑区外面**：写进 scroll-view 里它就跟着分类一起滑走了，
//      而 .category-scroll 少了 min-width:0 又会被分类撑开、把收藏挤出屏幕（flex 的老坑）；
//   ③ 图片详情去掉「适用设备尺寸」后，让开贴底「开始投屏」的那段 padding-bottom
//      原本挂在 .detail-sizes 上 —— 跟着区块一起删掉的话，简介长一点就会从按钮底下穿过去。
const assert = require('assert')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

// 去掉注释再断言：注释里为了讲清来龙去脉必然还会提到「我的收藏」「适用设备尺寸」这些词
const readCode = file =>
  read(file)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')

const declaration = (body, prop) => {
  const match = new RegExp(`(?:^|;|\\{)\\s*${prop}\\s*:([^;}]+)`).exec(body)
  return match ? match[1].trim() : null
}

const ruleBody = (file, selector) => {
  const text = readCode(file)
  // 规则前面可能是上一条规则的 `}`、文件开头，或 `@import "…";` 的分号
  const match = new RegExp(
    `(?:^|\\}|;)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`
  ).exec(text)
  assert.ok(match, `${file} 里找不到规则 ${selector}`)
  return match[1]
}

// ── ① 「我的」页不再有收藏入口，官方图库页接手 ──────────────────────────────
{
  const mineWxml = readCode('pages/mine/mine.wxml')
  assert.ok(!/goFavorites/.test(mineWxml), '「我的」页的收藏入口应已移除')
  assert.ok(!/我的收藏/.test(mineWxml), '「我的」页不该再出现「我的收藏」这一行')

  const mineJs = readCode('pages/mine/mine.js')
  assert.ok(
    !/gallery-api/.test(mineJs),
    '收藏数不再展示，getFavoriteCount 那次请求也该一并去掉'
  )

  const listJs = readCode('subpackages/gallery/list/list.js')
  assert.ok(/goFavorites/.test(listJs), '跳转逻辑要搬到官方图库页')
  assert.ok(
    /requireLogin/.test(listJs),
    '收藏是账号数据，入口仍要过登录闸（未登录进去只会是空页）'
  )
}

// ── ② 收藏按钮固定在分类横滑区**外** ───────────────────────────────────────
{
  const listWxml = readCode('subpackages/gallery/list/list.wxml')
  const scrollStart = listWxml.indexOf('<scroll-view class="category-scroll"')
  const scrollEnd = listWxml.indexOf('</scroll-view>', scrollStart)
  assert.ok(scrollStart > -1 && scrollEnd > scrollStart, '分类横滑区还在吗？')

  const insideScroll = listWxml.slice(scrollStart, scrollEnd)
  assert.ok(
    !/category-fav/.test(insideScroll),
    '收藏按钮不能写进 scroll-view：那样它会跟着分类一起被滑走，「固定在右边」就没了'
  )
  assert.ok(
    /category-fav/.test(listWxml.slice(scrollEnd)),
    '收藏按钮应排在横滑区之后，作为分类行的固定右端'
  )
  assert.ok(
    /compact/.test(listWxml),
    '顶部 nav 用紧凑档（产品「太大了」），去掉后本页顶部会重新胖回去'
  )

  const listWxss = 'subpackages/gallery/list/list.wxss'
  const scrollBody = ruleBody(listWxss, '.category-scroll')
  assert.equal(
    declaration(scrollBody, 'min-width'),
    '0',
    '.category-scroll 少了 min-width:0，分类一多就会把收藏按钮挤出屏幕（flex 子项默认按内容撑开）'
  )
  const favBody = ruleBody(listWxss, '.category-fav')
  assert.ok(
    /0\s+0\s+auto/.test(declaration(favBody, 'flex') || ''),
    '.category-fav 必须 flex: 0 0 auto，否则会被分类压扁'
  )
  // 产品明确要求「和收藏模块在样式上做一点点区分，不要一样」：收藏入口不能再是分类那种胶囊
  assert.ok(
    !declaration(favBody, 'border-radius'),
    '.category-fav 不该再画成胶囊——和分类长一样，用户会当成「最后一个分类」'
  )
  assert.ok(
    declaration(favBody, 'border-left'),
    '.category-fav 用竖分隔线与分类分家（形状/底色/颜色三处都不同才分得开）'
  )

  // 分类条上下要留出间距（需求 3）：收紧的是导航栏，不是这一条
  const barBody = ruleBody(listWxss, '.category-bar')
  const margin = declaration(barBody, 'margin') || ''
  const top = Number((/^\s*(\d+)rpx/.exec(margin) || [])[1])
  assert.ok(top >= 16, `.category-bar 上外边距 ${top}rpx 太小，产品要求「上下再多一点间距」`)
}

// ── ④ 图库列表卡片右上角的红心：按收藏态变化，且**不重拉列表** ─────────────
{
  const listWxml = readCode('subpackages/gallery/list/list.wxml')
  assert.ok(/photo-fav/.test(listWxml), '列表卡片右上角要有收藏角标')
  assert.ok(
    /photo\.favorited\s*\?/.test(listWxml),
    '角标图必须跟着 favorited 走（实心/描边两态），否则点了没反应'
  )
  assert.ok(
    /catchtap="onToggleFavorite"/.test(listWxml),
    '角标要用 catchtap：bindtap 会冒泡到卡片上，点收藏会连带进详情页'
  )
  assert.ok(
    /data-col=/.test(listWxml) && /data-index=/.test(listWxml),
    '要带上列号与下标，才能只改这一张的状态（见下条：不能重拉）'
  )

  const listJs = readCode('subpackages/gallery/list/list.js')
  const toggle = listJs.slice(listJs.indexOf('onToggleFavorite'))
  const body = toggle.slice(0, toggle.indexOf('goDetail'))
  assert.ok(
    !/loadPhotos/.test(body),
    '收藏后不能重拉列表：瀑布流会按新数据重排，用户正在看的卡片被挪走' +
      '（「我的收藏」页要重拉是因为那张图得消失，两页诉求不同）'
  )
  assert.ok(
    /columns\[/.test(body),
    '应按 data-col/data-index 原地改 favorited'
  )
}

// ── ③ 图片详情：没有「适用设备尺寸」，且白卡自己让开贴底按钮 ────────────────
{
  const detailWxml = readCode('subpackages/gallery/detail/detail.wxml')
  assert.ok(!/适用设备尺寸/.test(detailWxml), '「适用设备尺寸」区块应已去掉')
  assert.ok(!/photo\.sizes/.test(detailWxml), '尺寸标签也一并去掉')

  const detailWxss = 'subpackages/gallery/detail/detail.wxss'
  const cardBody = ruleBody(detailWxss, '.detail-card')
  const padding = `${declaration(cardBody, 'padding') || ''};${declaration(cardBody, 'padding-bottom') || ''}`
  assert.ok(
    /var\(--safe-bottom/.test(padding),
    '白卡要留出贴底「开始投屏」的高度（这段原本挂在已删除的 .detail-sizes 上），' +
      '否则简介长一点就会从按钮底下穿过去'
  )

  // ⚠️ 2026-12-09 产品改版，有意改口径：图库里很多图比例不规则，详情改为「图片占首屏约四分之三、
  // 下面是标题和文字」，图片固定高度、等比铺满、居中裁切（aspectFill）。原来守的两条口径作废：
  //   · 2026-08-13「不裁图」（高度按图片比例 heroPad、不许写死高度）；
  //   · 2026-09-01「整张图要看得全」（--hero-max 封顶 + aspectFit）。
  // 仍然有效、继续守的：大图与留白同源、留白减掉导航高度（2026-08-21 断层）、白卡顶＝图片底（不压图）、
  // bindload 挂在大图上（现在用来撤掉缩略图层）。几何由 tests/gallery-detail-hero.test.js 按机型算数验证。
  const heroBody = ruleBody(detailWxss, '.detail-hero')
  // 同日第二轮：75vh 时贴底按钮压住简介，收到 70vh（并把本页按钮往下挪，见 gallery-detail-hero.test.js）
  assert.ok(
    /--hero-h:\s*70vh/.test(ruleBody(detailWxss, '.detail-shell')),
    '大图高度约首屏四分之三（.detail-shell 的 --hero-h: 70vh）'
  )
  assert.ok(
    /height:\s*var\(--hero-h\)/.test(heroBody),
    '.detail-hero 高度取 --hero-h（固定高度，不再按图片比例）'
  )
  assert.ok(!/max-height/.test(heroBody), '固定高度后不再有 --hero-max 封顶')
  const heroTag = /<image[^>]*class="detail-hero[ "][\s\S]*?><\/image>/.exec(detailWxml)
  assert.ok(heroTag, '详情页应有 .detail-hero 大图')
  // 同日第三轮：横图不裁不拉伸、摆到下沿，内联样式只给横图用（heroLandscapeStyle），竖图仍无内联高度
  assert.ok(/style="\{\{heroLandscapeStyle\}\}"/.test(heroTag[0]), '内联样式只来自横图版式')
  assert.ok(
    /mode="\{\{heroLandscape \? 'aspectFit' : 'aspectFill'\}\}"/.test(heroTag[0]),
    '竖图 aspectFill（固定高度下等比铺满、居中裁切）；横图 aspectFit（不裁不拉伸）'
  )
  assert.ok(/bindload="onHeroLoad"/.test(heroTag[0]), '原图加载完要撤掉缩略图层')

  // 大图与留白必须同源；留白减掉导航高度（2026-08-21：大图从屏幕顶端起算、留白从导航栏下沿起算，
  // 不减白卡会整体下沉、露出一条断层）；只减这一项（2026-09-01 起白卡顶＝图片底，不压图）。
  const spacerTag = /<view class="detail-spacer"[^>]*>/.exec(detailWxml)
  assert.ok(spacerTag, '详情页应有 .detail-spacer')
  assert.ok(!/style=/.test(spacerTag[0]), '留白高度写在 wxss，与大图共用 --hero-h')
  assert.ok(
    /height:\s*calc\(var\(--hero-h\)\s*-\s*var\(--nav-h, 64px\)\)/.test(
      ruleBody(detailWxss, '.detail-spacer')
    ),
    '留白 = --hero-h − 导航高度：与大图同源，再减任何一项都会压住图片下沿、少减则留断层'
  )
  assert.ok(
    /--nav-h:\s*\{\{navHeight\}\}px/.test(detailWxml),
    '根容器要写 `--nav-h: {{navHeight}}px`，留白才拿得到实测导航高度'
  )

  const detailJs = readCode('subpackages/gallery/detail/detail.js')
  assert.ok(/onHeroLoad\(event\)/.test(detailJs) && /heroLoaded: true/.test(detailJs), 'onHeroLoad 标记原图已到、按原图定横竖版式')
  assert.ok(!/heroPad|HERO_PAD/.test(detailJs), '不再按图片比例算大图高度')
}

console.log('gallery layout tests passed')
