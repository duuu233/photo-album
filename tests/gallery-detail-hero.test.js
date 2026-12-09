// 图片详情页「大图 ↔ 白卡」的接缝。
//
// 版式是「大图垫在最底层（absolute, top:0），白卡在滚动区里从图的下沿往下接」。
// 两个盒子的**起点不一样**，这是本页最容易踩的坑：
//   · 大图 .detail-hero 是 `position:absolute; top:0`，从**屏幕顶端**起算（沉浸式，图要铺到状态栏）；
//   · 白卡在 .fold-scroll 里，而滚动区是 .fold-viewport 的第二个 flex 子项，从**导航栏下沿**起算。
// 所以留白必须写成「大图高 − 导航高」。曾经两边都只写大图高，
// 白卡因此整体下沉了一整个导航高度，图片下沿与白卡之间空出一条约 60~70px 的断层（2026-08-21 修）。
// 2026-09-01 起白卡**不许压图**：白卡顶 = 图片底，严丝合缝。
//
// ⚠️ 2026-12-09 产品改版，有意改口径：图库里很多图比例不规则，详情改为「图片占首屏约四分之三、
// 下面是标题和文字」——大图固定高 `--hero-h: 75vh`、宽满屏、mode="aspectFill" 等比铺满居中裁切。
// 原来按图片比例算高度（heroPad）、`--hero-max` 封顶 + aspectFit「整张图要看得全」的判据作废；
// 上面两条接缝判据照旧守。新增一条：首屏剩下的四分之一至少放得下「标题行 + 让开贴底按钮」，
// 标题不会被「开始投屏」挡住（简介长了在白卡里往上滑）。
//
// 这里不看字符串，直接把 wxss 的表达式**算出来**：给定一屏尺寸，断言「白卡顶 = 图片底 = 3/4 屏高」
// 且「剩下的高度放得下标题行与按钮让位」。
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const dir = path.join(root, 'subpackages/gallery/detail')
const stripComments = text => text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
const wxml = stripComments(fs.readFileSync(path.join(dir, 'detail.wxml'), 'utf8'))
const wxss = stripComments(fs.readFileSync(path.join(dir, 'detail.wxss'), 'utf8'))
const js = fs.readFileSync(path.join(dir, 'detail.js'), 'utf8')

// 导航高度得真从组件测量回来，写死会在不同机型上错位
assert.ok(
  /<page-nav[^>]*bind:measure="onNavMeasure"/.test(wxml),
  'page-nav 要绑 measure，页面才拿得到实测导航高度'
)
assert.ok(/onNavMeasure\(event\)/.test(js), 'detail.js 要实现 onNavMeasure')
assert.ok(/navHeight: NAV_HEIGHT_DEFAULT/.test(js), 'navHeight 要有兜底默认值，免得首帧闪断层')
// 同一个实测值以 --nav-h 落到根容器上：.detail-spacer 的高度要用它
assert.ok(
  /--nav-h:\s*\{\{navHeight\}\}px/.test(wxml),
  '根容器要写 `--nav-h: {{navHeight}}px`，否则留白只能吃 64px 兜底'
)
// 2026-12-09：固定高度下等比铺满、居中裁切
assert.ok(
  /class="detail-hero"[\s\S]{0,200}?mode="aspectFill"/.test(wxml),
  '大图 mode="aspectFill"：固定高度、宽满屏，比例不同的图居中裁切，不拉伸'
)

// ---- 取出要一起算的表达式 ----
function ruleBody(selector) {
  const matched = wxss.match(new RegExp(`\\${selector}\\s*\\{([^}]*)\\}`))
  assert.ok(matched, `detail.wxss 里找不到 ${selector} 规则`)
  return matched[1]
}
function decl(body, prop) {
  const matched = body.match(new RegExp(`(?:^|;|\\n|\\{)\\s*${prop}\\s*:\\s*([^;]+);`))
  assert.ok(matched, `找不到声明 ${prop}`)
  return matched[1].trim()
}

const HERO_H = decl(ruleBody('.detail-shell'), '--hero-h')
const heroHeightDecl = decl(ruleBody('.detail-hero'), 'height')
const spacerHeightDecl = decl(ruleBody('.detail-spacer'), 'height')
const card = ruleBody('.detail-card')
// padding 简写：上 左右 下（下边是 calc(... var(...))，只按括号外的空格切）
function splitTopLevel(value) {
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of value) {
    if (ch === '(') depth += 1
    if (ch === ')') depth -= 1
    if (/\s/.test(ch) && depth === 0) {
      if (current) parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  if (current) parts.push(current)
  return parts
}
const cardPadding = splitTopLevel(decl(card, 'padding'))
assert.equal(cardPadding.length, 3, `白卡 padding 应为「上 左右 下」三段：${cardPadding.join(' | ')}`)
const CARD_TOP_PADDING = cardPadding[0] // 白卡上内边距
const CARD_BOTTOM_RESERVE = cardPadding[2] // 让开贴底按钮（含安全区）
const TITLE_ROW = decl(ruleBody('.detail-fav'), 'height') // 标题 / 收藏一行的高度

assert.equal(HERO_H, '75vh', '大图占首屏四分之三')
assert.equal(heroHeightDecl, 'var(--hero-h)')

// ---- 把 CSS 表达式按给定视口算成 px ----
function toPx(expr, ctx) {
  let s = expr
  for (let i = 0; i < 5; i += 1) {
    s = s
      .replace(/var\(--hero-h\)/g, `(${HERO_H})`)
      .replace(/var\(--safe-bottom,\s*0px\)/g, `${ctx.safeBottom}px`)
      .replace(/var\(--nav-h,\s*64px\)/g, `${ctx.navHeight}px`)
  }
  assert.ok(!/var\(|\{\{/.test(s), `表达式里还有没代入的变量：${s}`)
  const px = s
    .replace(/calc\(/g, '(')
    .replace(/([\d.]+)rpx/g, (_, n) => `(${n} * ${ctx.vw / 750})`) // rpx 必须在 px 之前
    .replace(/([\d.]+)vw/g, (_, n) => `(${n} * ${ctx.vw / 100})`)
    .replace(/([\d.]+)vh/g, (_, n) => `(${n} * ${ctx.vh / 100})`)
    .replace(/([\d.]+)px/g, '$1')
  // eslint-disable-next-line no-new-func
  return Function(`"use strict"; return (${px})`)()
}

const viewports = [
  { name: 'iPhone 13', vw: 390, vh: 844, navHeight: 91, safeBottom: 34 },
  { name: '小屏 SE', vw: 320, vh: 568, navHeight: 64, safeBottom: 0 },
  { name: '大屏安卓', vw: 412, vh: 915, navHeight: 96, safeBottom: 24 }
]

viewports.forEach(vp => {
  const heroBottom = toPx(heroHeightDecl, vp)
  const cardTop = vp.navHeight + toPx(spacerHeightDecl, vp) // 白卡顶（距屏幕顶端）
  assert.ok(
    Math.abs(heroBottom - vp.vh * 0.75) < 0.01,
    `${vp.name}：大图高应为首屏的 3/4（${(vp.vh * 0.75).toFixed(2)}px），实际 ${heroBottom.toFixed(2)}px`
  )
  assert.ok(
    Math.abs(cardTop - heroBottom) < 0.01,
    `${vp.name}：白卡顶必须正好落在图片下沿（不压图、也不留断层），实际差 ${(cardTop - heroBottom).toFixed(2)}px`
  )
  const needed = toPx(`calc(${CARD_TOP_PADDING} + ${TITLE_ROW} + ${CARD_BOTTOM_RESERVE})`, vp)
  assert.ok(
    vp.vh - cardTop >= needed - 0.01,
    `${vp.name}：首屏剩 ${(vp.vh - cardTop).toFixed(2)}px，放不下标题行 + 贴底按钮让位（${needed.toFixed(2)}px），标题会被「开始投屏」挡住`
  )
})

console.log('gallery-detail-hero.test.js 全部通过')
