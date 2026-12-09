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
// 同日第二轮（产品：按钮与标题、内容之间要有合适的间距）：75vh 时按钮压住简介第一行，
// 大图收到 70vh、本页按钮离底 60rpx → 40rpx；再加一条：标题 + 两行简介的下沿距按钮顶至少 12px。
//
// ⚠️ 第六轮（同日，产品：图片不压缩、不截取，竖屏很长就左右留白，保证比例完整）：图片框改为
// 「导航栏下沿 ~ 白卡上沿」（top: --nav-h，高 --hero-h − 导航高），mode="aspectFit" 整张图等比缩进、
// 上下左右居中；aspectFill 裁切与横图单独定位作废。接缝判据改为「图片框底 = 白卡顶 = --hero-h」，
// 另按 contain 算几种比例：都完整显示、不超出框；长竖图高满框左右留白，横图宽满屏。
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
const ctaWxss = stripComments(fs.readFileSync(path.join(root, 'styles/cta-button.wxss'), 'utf8'))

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
// 第六轮：不裁不拉伸
assert.ok(
  /class="detail-hero"[\s\S]{0,200}?mode="aspectFit"/.test(wxml),
  '图片 mode="aspectFit"：整张图等比缩进框里，不裁不拉伸'
)

// ---- 取出要一起算的表达式 ----
function ruleBody(selector, source = wxss) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matched = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  assert.ok(matched, `找不到 ${selector} 规则`)
  return matched[1]
}
function decl(body, prop) {
  const matched = body.match(new RegExp(`(?:^|;|\\n|\\{)\\s*${prop}\\s*:\\s*([^;]+);`))
  assert.ok(matched, `找不到声明 ${prop}`)
  return matched[1].trim()
}

const HERO_H = decl(ruleBody('.detail-shell'), '--hero-h')
const heroHeightDecl = decl(ruleBody('.detail-hero'), 'height')
const heroTopDecl = decl(ruleBody('.detail-hero'), 'top')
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
const desc = ruleBody('.detail-desc')
const DESC_MARGIN = decl(desc, 'margin-top')
const DESC_LINE = `calc(${decl(desc, 'font-size')} * ${decl(desc, 'line-height')})` // 简介一行高
const CTA_HEIGHT = decl(ruleBody('.cta-button', ctaWxss), 'height')
const CTA_BOTTOM = decl(ruleBody('.detail-shell .cta-button'), 'bottom') // 本页覆盖的离底距离
const MIN_GAP_PX = 12

assert.equal(HERO_H, '70vh', '大图约首屏四分之三（第二轮收到 70vh，给按钮让出间距）')
assert.equal(CTA_BOTTOM, 'calc(40rpx + var(--safe-bottom, 0px))', '本页按钮离底 40rpx（公共样式是 60rpx）')
const HERO_RATIO = Number(HERO_H.replace('vh', '')) / 100
assert.equal(heroTopDecl, 'var(--nav-h, 64px)', '图片框从导航栏下沿开始')
assert.equal(heroHeightDecl, 'calc(var(--hero-h) - var(--nav-h, 64px))', '图片框底落在 --hero-h（白卡上沿）')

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

// 图片按 contain 缩进框里（mode="aspectFit"）：返回显示宽高
function contain(ratio, boxW, boxH) {
  const scale = Math.min(boxW / ratio, boxH) // 以「高=1、宽=ratio」为单位
  return { w: ratio * scale, h: scale }
}
const shapes = [
  { name: '很长的竖图 1:3', ratio: 1 / 3, fill: 'height' },
  { name: '竖图 3:4', ratio: 3 / 4 },
  { name: '方图', ratio: 1 },
  { name: '横图 4:3', ratio: 4 / 3, fill: 'width' },
  { name: '横图 16:9', ratio: 16 / 9, fill: 'width' }
]

viewports.forEach(vp => {
  const boxTop = toPx(heroTopDecl, vp)
  const boxH = toPx(heroHeightDecl, vp)
  const heroBottom = boxTop + boxH
  const cardTop = vp.navHeight + toPx(spacerHeightDecl, vp) // 白卡顶（距屏幕顶端）
  assert.ok(Math.abs(boxTop - vp.navHeight) < 0.01, `${vp.name}：图片框应从导航栏下沿开始`)
  assert.ok(
    Math.abs(heroBottom - vp.vh * HERO_RATIO) < 0.01,
    `${vp.name}：图片框底应在首屏的 ${HERO_H}（${(vp.vh * HERO_RATIO).toFixed(2)}px），实际 ${heroBottom.toFixed(2)}px`
  )
  shapes.forEach(shape => {
    const shown = contain(shape.ratio, vp.vw, boxH)
    const label = `${vp.name} / ${shape.name}`
    assert.ok(shown.w <= vp.vw + 0.01 && shown.h <= boxH + 0.01, `${label}：整张图都在框里`)
    assert.ok(Math.abs(shown.w / shown.h - shape.ratio) < 1e-9, `${label}：比例不变（不拉伸）`)
    if (shape.fill === 'height') {
      assert.ok(Math.abs(shown.h - boxH) < 0.01 && shown.w < vp.vw, `${label}：高满框、左右留白`)
    }
    if (shape.fill === 'width') {
      assert.ok(Math.abs(shown.w - vp.vw) < 0.01 && shown.h < boxH, `${label}：宽满屏、上下留白`)
    }
  })
  assert.ok(
    Math.abs(cardTop - heroBottom) < 0.01,
    `${vp.name}：白卡顶必须正好落在图片下沿（不压图、也不留断层），实际差 ${(cardTop - heroBottom).toFixed(2)}px`
  )
  const needed = toPx(`calc(${CARD_TOP_PADDING} + ${TITLE_ROW} + ${CARD_BOTTOM_RESERVE})`, vp)
  assert.ok(
    vp.vh - cardTop >= needed - 0.01,
    `${vp.name}：首屏剩 ${(vp.vh - cardTop).toFixed(2)}px，放不下标题行 + 贴底按钮让位（${needed.toFixed(2)}px），标题会被「开始投屏」挡住`
  )
  // 第二轮：标题 + 两行简介的下沿与按钮顶之间至少留 MIN_GAP_PX
  const textBottom = cardTop + toPx(`calc(${CARD_TOP_PADDING} + ${TITLE_ROW} + ${DESC_MARGIN} + 2 * ${DESC_LINE})`, vp)
  const ctaTop = vp.vh - toPx(CTA_BOTTOM, vp) - toPx(CTA_HEIGHT, vp)
  assert.ok(
    ctaTop - textBottom >= MIN_GAP_PX - 0.01,
    `${vp.name}：标题 + 两行简介下沿到按钮顶只剩 ${(ctaTop - textBottom).toFixed(2)}px，按钮会贴住或压住文字`
  )
})

console.log('gallery-detail-hero.test.js 全部通过')
