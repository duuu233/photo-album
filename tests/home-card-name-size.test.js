// 首页设备卡三项（2026-10-27）：
//   ① 版式：设备图 + 文字整体居中、间距固定（原 space-around 让蓝牙 / WiFi 两种卡都偏左）；
//   ② 默认昵称 = 完整蓝牙广播名：蓝牙版绑定传 name / localName 里较长的那个，WiFi 版传 IJ_ 广播名（原来传产品名）；
//   ③ 设备卡显示「WiFi版·尺寸 / 蓝牙版·尺寸」，尺寸取设备列表的 sizeModel，没配显示 --寸。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

const { fullBroadcastName } = require('../utils/broadcast-match')

function loadApi(posts) {
  const modules = {
    './request': {
      async post(url, data) {
        posts.push({ url, data })
        return { productName: '' }
      },
      async get() { return null }
    },
    './config': require('../utils/config'),
    './device-id': require('../utils/device-id'),
    './device-thumb': require('../utils/device-thumb'),
    './md5': require('../utils/md5')
  }
  const sandbox = { module: { exports: {} }, require: target => modules[target], console: { log() {}, warn() {} }, setTimeout, clearTimeout }
  vm.runInNewContext(read('utils/api.js'), sandbox, { filename: 'api.js' })
  const api = sandbox.module.exports
  api.getDevices = async () => []
  return api
}

async function main() {
  {
    assert.equal(fullBroadcastName({ name: 'IJ_E348C2', localName: 'IJ_E348C21ED428' }), 'IJ_E348C21ED428', '取较长的 localName')
    assert.equal(fullBroadcastName({ name: ' EF6-370 ', localName: '' }), 'EF6-370', '去首尾空白')
    assert.equal(fullBroadcastName({ name: '', localName: '' }), '', '都没有返回空串，由调用方回落')
    assert.equal(fullBroadcastName(null), '')
    console.log('PASS 完整广播名：name / localName 取较长的')
  }
  {
    const posts = []
    const api = loadApi(posts)
    await api.bindWifiDevice({ deviceNo: 'E348C21ED428', productId: 21, productName: 'WiFi相框', broadcastName: 'IJ_E348C21ED428' })
    assert.equal(posts[0].data.productName, 'IJ_E348C21ED428', 'WiFi 版默认昵称传完整广播名，不是产品名')
    await api.bindWifiDevice({ deviceNo: 'E348C21ED428', productId: 21, productName: 'WiFi相框', broadcastName: '' })
    assert.equal(posts[1].data.productName, 'WiFi相框', '广播名取不到才回落产品名')
    console.log('PASS WiFi 绑定：昵称传完整广播名')
  }
  {
    const bind = read('subpackages/device/bind/bind.js')
    assert.ok(/name: broadcastMatch\.fullBroadcastName\(scanDevice\) \|\| scanDevice\.name/.test(bind), '蓝牙版绑定昵称取完整广播名')
    assert.ok(/fullBroadcastName\(device\)[^\n]*\n[\s\S]{0,200}wifiProvision\.setTarget\(\{[\s\S]{0,120}name: fullName/.test(bind), 'WiFi 配网交接带完整广播名')
    console.log('PASS 绑定页：两类设备都交出完整广播名')
  }
  {
    const tpl = read('pages/home/home.wxml')
    const card = tpl.slice(tpl.indexOf('class="device-title"'), tpl.indexOf('<block wx:if="{{!item.isWifi}}">'))
    assert.ok(/class="comm-badge \{\{item\.isWifi \? 'comm-badge--wifi' : 'comm-badge--ble'\}\}"/.test(card), '标签在名称下、状态前，两类卡都有')
    assert.ok(card.includes("{{item.isWifi ? 'WiFi版' : '蓝牙版'}}·{{item.sizeModel || '--寸'}}"), '类型 + 尺寸，没配显示 --寸')
    // 2026-11-09：标签前的 WiFi / 蓝牙小图标去掉（WiFi 卡状态行已有 WiFi 图标，两个重复）；状态行图标保留
    const badge = card.slice(card.indexOf('class="comm-badge '), card.indexOf('</view>', card.indexOf('class="comm-badge ')))
    assert.ok(!/<image/.test(badge) && !/comm-badge__icon|badge-wifi\.svg|badge-bluetooth\.svg/.test(badge), '首页类型标签前不再有图标')
    assert.ok(/class="mini-wifi" src="\/assets\/images\/badge-wifi\.svg"/.test(tpl), 'WiFi 卡在线状态行的 WiFi 图标保留')
    assert.ok(/sizeModel: String\(device\.sizeModel \|\| ''\)\.trim\(\)/.test(read('pages/home/home.js')), '首页归一化透传 sizeModel')
    console.log('PASS 设备卡：显示类型 + 尺寸')
  }
  {
    const css = read('pages/home/home.wxss')
    const carousel = css.slice(css.indexOf('.device-carousel {'), css.indexOf('}', css.indexOf('.device-carousel {')))
    // 2026-12-18 有意改口径：新版设计稿设备卡是「左半设备图居中 | 竖线 | 右半文字」，不再是图文整体居中 + 44rpx 间距。
    // 原判据「名称长短不能把设备图挤偏」挪到左半定宽：设备图所在的左半块固定宽度、不参与伸缩
    const thumbBox = css.slice(css.indexOf('.device-thumb-box {'), css.indexOf('}', css.indexOf('.device-thumb-box {')))
    assert.ok(/flex: 0 0 \d+rpx;/.test(thumbBox) && /justify-content: center;/.test(thumbBox), '设备图在定宽左半块里居中，名称再长也挤不动')
    assert.ok(/class="device-thumb-box">\s*<image\s+class="device-orbit"/.test(read('pages/home/home.wxml')), '设备图放在左半块里')
    assert.equal(carousel.indexOf('space-around'), -1, '不再用 space-around')
    const orbit = css.slice(css.indexOf('.device-orbit {'), css.indexOf('}', css.indexOf('.device-orbit {')))
    assert.ok(/flex: 0 0 auto;/.test(orbit), '设备图不被长名称挤小')
    // 2026-11-14 同 APP：文字块不再固定 min-height（短内容被顶在上半截），与设备图一起上下居中；设备图完整显示不裁切
    const info = css.slice(css.indexOf('.device-info {'), css.indexOf('}', css.indexOf('.device-info {')))
    assert.ok(!/min-height/.test(info.replace(/\/\*[\s\S]*?\*\//g, '')), '文字块按内容高度上下居中')
    assert.ok(/align-items: center;/.test(carousel), '卡片内上下居中')
    assert.ok(/class="device-orbit"[\s\S]{0,120}mode="aspectFit"/.test(read('pages/home/home.wxml')), '设备图 aspectFit 不裁切')
    console.log('PASS 版式：设备卡内容居中')
  }
  {
    // 同日追加：首页 WiFi 卡在线状态与电量同一组；我的设备「设备ID」前加尺寸，不带 WiFi版 / 蓝牙版
    // 2026-12-18 有意改口径：新版设计稿状态与电量上下两行（原同一行）。容器由 .status-meta-row 改名 .status-meta、
    // 竖排；判据「两类卡状态与电量在同一组容器里、『连接蓝牙』按钮在组外」不变
    const tpl = read('pages/home/home.wxml')
    const wifiBlock = tpl.slice(tpl.indexOf('<block wx:else>'), tpl.indexOf('</swiper-item>'))
    const row = wifiBlock.slice(wifiBlock.indexOf('class="status-meta"'))
    assert.ok(row.indexOf('item.wifiStatusText') > -1 && row.indexOf('item.wifiBatteryText') > -1, '状态与电量都在同一组容器里')
    const css = read('pages/home/home.wxss')
    assert.ok(/\.status-meta \{\s*display: flex;\s*flex-direction: column;/.test(css), '按设计稿上下两行')
    const bleBlock = tpl.slice(tpl.indexOf('<block wx:if="{{!item.isWifi}}">'), tpl.indexOf('<block wx:else>'))
    const bleRow = bleBlock.slice(bleBlock.indexOf('class="status-meta"'), bleBlock.indexOf('class="device-connect-btn"'))
    assert.ok(bleBlock.indexOf('class="status-meta"') > -1, '蓝牙卡有同一组容器')
    assert.ok(bleRow.indexOf("item.connected ? '已连接' : '未连接'") > -1 && bleRow.indexOf('item.batteryText') > -1, '蓝牙卡连接状态与电量在同一组')

    const list = read('subpackages/device/list/list.wxml')
    const lines = list.match(/<view class="device-id">[^\n]*<\/view>/g) || []
    assert.equal(lines.length, 2, 'WiFi 卡、蓝牙卡都有')
    lines.forEach(line => {
      assert.ok(line.indexOf("<text>{{item.sizeModel || '--寸'}}</text>") > -1, '尺寸在设备ID前，没配 --寸')
      assert.ok(line.indexOf('sizeModel') < line.indexOf('设备ID'), '尺寸在前')
      assert.equal(/WiFi版|蓝牙版/.test(line), false, '只显示尺寸，不带类型')
    })
    console.log('PASS 同日追加：WiFi 卡状态电量同行、我的设备设备ID前加尺寸')
  }
  console.log('home-card-name-size: all passed')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
