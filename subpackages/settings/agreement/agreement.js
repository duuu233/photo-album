const fold = require('../../../utils/fold-adapt')
const content = require('./agreement-content')

// 折叠屏/分屏适配：Page 配置外面包一层 fold.adapt（方案见 utils/fold-adapt.js 与
// styles/fold-adapt.wxss）。只叠加「形态变化后重测状态栏/安全区」等钩子，页面原有配置一字不改。
Page(fold.adapt({
  data: {
    statusBarHeight: 20,
    // 正文来自法务给的整篇文档（见 agreement-content.js 文件头），页面只负责渲染。
    // wx:key 需要稳定值，区块本身没有 id，进 data 前按下标补一个。
    // 页首「更新日期 / 生效日期 / 版本」原是一整句居中，窄屏折行会把日期拦腰截断（2026-12-11 产品反馈「日期超出内容框」），
    // 改为每项一行：只在两项之间换行，文字一字不改（模板用 <text> 渲染换行）
    docMeta: content.meta.replace(/\s+(?=生效日期|版本)/g, '\n'),
    blocks: content.blocks.map((item, index) =>
      Object.assign({ key: 'b' + index }, item)
    )
  },

  onLoad() {
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
      this.setData({ statusBarHeight: info.statusBarHeight || 20 })
    } catch (error) {
      this.setData({ statusBarHeight: 20 })
    }
  },

  goBack() {
    wx.navigateBack()
  }
}))
