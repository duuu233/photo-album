// 关键失败的原始报错留痕（2026-12-12）：同时打控制台和微信「实时日志」。
//
// 为什么要它：正式版没有本地日志（utils/debug-log 只在开发版 / 体验版生效），现场反馈「提示没有权限」时，
// 只能看到我们翻译过的中文提示，看不到微信给的原始 errMsg / errno，分不清是没授权、隐私协议拦截、
// 还是手机定位服务没开。写进实时日志后，可在 公众平台 → 开发管理 → 运维中心 → 实时日志 里
// 按微信号 / 时间 / 关键词（如「权限」「蓝牙」「隐私」）查到。
//
// 只记报错原文（errMsg / errno / errCode）和我们自己的说明，不记位置坐标等个人信息。
// 基础库不支持实时日志时只打控制台；本模块任何异常都不外抛，不能因为记日志把业务流程带崩。

let manager
let managerResolved = false

function getManager() {
  if (managerResolved) {
    return manager
  }
  managerResolved = true
  try {
    manager = typeof wx !== 'undefined' && wx.getRealtimeLogManager ? wx.getRealtimeLogManager() : null
  } catch (error) {
    manager = null
  }
  return manager
}

// 把微信的报错对象压成可读的一小段（Error 对象直接打印会丢字段）
function describe(error) {
  if (!error) {
    return ''
  }
  if (typeof error !== 'object') {
    return String(error)
  }
  const parts = []
  const message = error.errMsg || error.message
  if (message) {
    parts.push(String(message))
  }
  if (error.errno !== undefined) {
    parts.push(`errno=${error.errno}`)
  }
  if (error.errCode !== undefined) {
    parts.push(`errCode=${error.errCode}`)
  }
  return parts.join(' ')
}

// tag：关键词（如「权限」「蓝牙」「隐私」），实时日志里可按它过滤；text：我们自己的说明；error：原始报错
function warn(tag, text, error) {
  const line = `[${tag}] ${text}${error ? `：${describe(error)}` : ''}`
  try {
    console.warn(line)
  } catch (e) {
    // 控制台不可用时忽略
  }
  try {
    const log = getManager()
    if (log) {
      if (log.addFilterMsg) {
        log.addFilterMsg(tag)
      }
      log.warn(line)
    }
  } catch (e) {
    // 记日志失败不影响业务
  }
}

module.exports = {
  warn,
  describe
}
