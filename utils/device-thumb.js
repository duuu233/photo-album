// 设备图：按机型（产品的 broadcastId，即蓝牙广播名）区分，2026-10-22 起。
//
// 首页设备卡 / 我的设备 / 设备详情 / 搜索设备 / 命名弹窗 / 投屏选设备六处共用这一个出口，
// 别在模板里再写死某一张图——六处必须同口径，漏改一处只会安静地显示成别的机型。
//
//   EB-169（圆屏）→ home-device-circle-thumb
//   EC-370        → home-device-rectangle-thumb
//   其余机型（EF6-370 / EF6-589 等）与认不出的 → icon-device.png
//
// 2026-12-18 新版 UI（main-ui）换图，产品要求：EF6-589 / EF6-370 直接用新版图标 icon-device.jpg
// （原 home-device-thumb 已删）；EC-370、EB-169、WiFi 三档沿用原线稿造型，按 icon-device 的风格重画
// （#FF5D00 线稿、59% 不透明度、透明底、不带桃色底块），文件名不变，生成脚本见
// tools/device-thumbs/gen_device_thumbs.py。
// 2026-12-22：icon-device.jpg 只有 56×51，放大后发虚，按 3.7 寸正面线稿用同一脚本重画成 icon-device.png（288×288 透明底）。
// 同日 EB-169 改按圆屏挂件线稿（docs/相册新版UI/挂件1217_selected_views.pdf）单独重画，home-device-circle-thumb 文件名不变。
//
// WiFi 版（2026-12-18 起）：按 13 寸相框线稿画的相框图，分大 / 中 / 小三张，按后台产品的
// 屏幕尺寸 sizeModel（如「13.3寸」「10.1寸」）取：≥ 12 寸大、≥ 9 寸中、其余小；没配或读不出数字用大图
// （线稿本身就是 13 寸）。WiFi 版先于机型判断，认法与全项目一致：记录看 versionType（2 = WiFi 版）或
// 已打上的 isWifi: true，搜索结果看扫描层标的 commType === 'WIFI'。
//
// 机型从哪来，按可靠程度依次取：
//   ① 设备上的 broadcastId：设备列表接口直接下发；没带的记录由 api 按 productId 从产品列表回填
//      （见 api.withProductBroadcastId），刚绑定的由 bindDevice 按匹配到的产品写入；
//   ② 搜索结果（realBluetooth）的蓝牙广播名 name / localName——与扫描白名单同一口径：
//      大小写不敏感的包含匹配。已绑定记录的 name 是用户起的名字，不参与判断，否则改个名图就变了；
//   ③ 都取不到时，shapeType === 1（后台产品「形状类型」= 圆形）按 EB-169 圆屏处理。
const broadcastMatch = require('./broadcast-match')

const DEFAULT_THUMB = '/assets/images/icon-device.png'

const WIFI_THUMB = {
  large: '/assets/images/home-device-wifi-large-thumb.png',
  medium: '/assets/images/home-device-wifi-medium-thumb.png',
  small: '/assets/images/home-device-wifi-small-thumb.png'
}

const THUMB_BY_BROADCAST_ID = [
  { broadcastId: 'EB-169', thumb: '/assets/images/home-device-circle-thumb.png' },
  { broadcastId: 'EC-370', thumb: '/assets/images/home-device-rectangle-thumb.png' }
]

const ROUND_THUMB = THUMB_BY_BROADCAST_ID[0].thumb

// 文本里命中哪个机型的广播ID就返回那张图；都不命中返回空串
function thumbOfText(text) {
  const upper = String(text || '').toUpperCase()
  if (!upper) {
    return ''
  }
  const hit = THUMB_BY_BROADCAST_ID.find(item => upper.indexOf(item.broadcastId) > -1)
  return hit ? hit.thumb : ''
}

function isWifi(device) {
  return broadcastMatch.isWifiDevice(device) || device.commType === broadcastMatch.COMM_WIFI
}

// WiFi 版按屏幕尺寸取三档之一：sizeModel 里的第一个数字（「13.3寸」→ 13.3）
function wifiThumbOf(device) {
  const inches = parseFloat(String(device.sizeModel || '').replace(/[^\d.]+/, ''))
  if (!(inches > 0) || inches >= 12) {
    return WIFI_THUMB.large
  }
  return inches >= 9 ? WIFI_THUMB.medium : WIFI_THUMB.small
}

function thumbOf(device) {
  if (!device) {
    return DEFAULT_THUMB
  }
  if (isWifi(device)) {
    return wifiThumbOf(device)
  }
  const byBroadcastId = thumbOfText(device.broadcastId)
  if (byBroadcastId) {
    return byBroadcastId
  }
  if (device.realBluetooth) {
    const byName = thumbOfText(`${device.name || ''} ${device.localName || ''}`)
    if (byName) {
      return byName
    }
  }
  if (device.shapeType === 1) {
    return ROUND_THUMB
  }
  return DEFAULT_THUMB
}

module.exports = {
  DEFAULT_THUMB,
  WIFI_THUMB,
  THUMB_BY_BROADCAST_ID,
  thumbOf
}
