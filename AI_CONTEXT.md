# Project Context

> 文档用途：供 Codex 和其他 AI 助手快速建立项目上下文，不是面向普通用户的 README。  
> 状态：current  
> 最后核对：2026-07-28  
> 覆盖范围：当前仓库中的微信小程序代码、直接调用的 HTTP 服务、BLE/OTA 协议和项目文档。  
> 事实优先级：外部当前契约与已确认硬件规范 → 当前源码与同步后的 CodeGraph → `docs/` 中标记为 `current` 的文档 → 变更记录 → `docs/archive/`。

## Project Overview

这是 BoltStar 智能相框的微信小程序客户端。它解决的核心问题是让用户在微信内完成：

- 微信授权登录和本地会话恢复；
- 搜索、绑定、选择和管理 BoltStar 相框；
- 通过 BLE 连接真实设备，读取设备信息、电量和播放配置；
- 从相机、相册或 AI 生成结果中选择图片，进行非破坏性构图并投屏到六色电子纸相框；
- 在「我的相册」按设备管理投屏成功的照片（再次投屏 / 删除）以及设备上的图片槽位；
- 设置相框轮播模式、刷新指定图片、清空设备图片；
- 检查并执行设备固件 OTA/DFU；
- 使用“星宝”AI 进行文字、图片和生图对话；小程序正式入口已开放。

本仓库只包含微信小程序客户端，不包含 BoltFox 后端、BoltStar AI 服务、设备固件或 Flutter 客户端源码。涉及这些系统的行为只能依据接口文档、协议文档和客户端观察结果，不能假设其内部实现。

## Tech Stack

- 平台：原生微信小程序，`project.config.json` 的 `compileType` 为 `miniprogram`。
- UI 与页面：
  - JavaScript、WXML、WXSS、JSON；
  - 小程序基础库版本 `3.16.1`；
  - `style: v2`；
  - 组件框架 `glass-easel`；
  - 自定义导航栏和自定义 TabBar。
- JavaScript：
  - CommonJS `require/module.exports`；
  - ESLint 解析目标为 ECMAScript 2018；
  - 没有 `package.json`、lockfile 或仓库内 npm 依赖。
- 微信能力：
  - `wx.request`、`wx.uploadFile`；
  - BLE 扫描、连接、Notify、MTU 和特征写入；
  - Canvas/离屏 Canvas、图片选择、下载、压缩和文件系统；
  - `wx.getStorageSync/setStorageSync`；
  - `getLocation` 私有信息权限，用于附近设备搜索和绑定；
  - `wx.startWifi` / `wx.getConnectedWifi`：WiFi 配网带出手机当前连接的 WiFi（2026-11-30，不在隐私接口清单内）。
- 插件：
  - `WechatSI` `0.3.5` 已在 `app.json` 声明；
  - 聊天页包含同声传译接入和普通录音降级；
  - 小程序管理后台是否已批准并启用该插件：**待确认**。
- 网络服务：
  - BoltFox API：`https://api.boltfox.cn`；
  - 图片抖动出帧：2026-10-23 起走 BoltFox `POST /Client/Basic/imageDitheringBinDownload`（原第三方 seekink 接口与 `getXTYUserToken` 停用）；2026-10-29 起地址改为 `https://api.yikaltd.com/api/Client/Basic/imageDitheringBinDownload`，参数不变（`dithering.js` 经 `clientRequestParts` 的 `baseURL` 换域名，公共参数照常带）；2026-11-02 起域名不再写死：先 `GET https://iot.boltfox.cn/api/device/download-endpoint`（Header `userToken`，返回 `{ code: 0, data: { region, endpoint } }`，取 `data.endpoint`，如 `https://apirp.boltstar.net`；兼容 data 直接是地址字符串）取基地址，再请求 基地址 + `/Client/Basic/imageDitheringBinDownload`，参数不变；取不到回落 `config.baseURL`，成功缓存 10 分钟；
  - BoltStar AI 服务：阿里云 FC 独立域名，定义在 `utils/ai-api.js`；2026-08-06 起切到流式版部署 `boltstagent-web-...`；
  - `/chat` 走 SSE：`wx.request` 开 `enableChunked`、`onChunkReceived` 收流，事件为 `pre_text`/`progress`/`image`/`text`/`done`；
  - 基础库拿不到 `onChunkReceived` 时降级回旧的非流式部署（完整 JSON + 客户端打字机）。
- 测试：
  - 使用 Node.js 内置测试运行器；
  - 当前有 `device-id`、`active-device-identity`、`battery`、`ai-service-consent` 四组单元测试；
  - BLE、投屏、OTA、HTTP 和 AI 主链路仍依赖真机或人工联调。
- 代码理解：
  - 仓库已接入 CodeGraph；
  - `.codegraph/` 是每台电脑各自生成的本地索引，已被 Git 忽略。

运行配置要点：

- `utils/config.js` 当前 `useMock: false`。
- release 环境在 `utils/request.js` 中强制禁用 Mock，即使本地误开开关也不会在线上使用模拟数据。
- BoltFox 普通请求单次超时 10 秒，网络层失败最多静默重试 2 次；文件上传超时 20 秒且不自动重试。
- AI 普通请求超时 15 秒，聊天和生图超时 600 秒（10 分钟）且不自动重试。
- `app.json` 预加载 device、projection、AI 三个分包；设置和相册分包按需加载。

> 分支说明（2026-12-24）：新版 UI 分支 `main-ui` 已快进合并到 `main` 并删除，现只保留 `main`；下文标注 `main-ui` 的条目仅表示当时所在分支。

## 首页图标 / 设备图高清化与布局微调（2026-12-22，`main-ui`）

首页宫格图标改为透明 `icon-image-add / magic-wand / gallery / trend.png`；默认设备图（EF6-370 / EF6-589 / 认不出的）改为脚本按 3.7 寸线稿生成的 `icon-device.png`，全项目设备图不再需要 multiply。设备卡与宫格左右边距 36rpx，与「我的」页一致，改一处要一起改；首页右上角有添加设备按钮（`startBindingScan`），去掉了 Present Beauty 与短线；标语区 `.home-hero` 高 221rpx、内容上下居中，设备卡不再写 margin-top（要整段移动就改这个高度）。EB-169 按圆屏挂件线稿 `挂件1217_selected_views.pdf` 单独重画（`home-device-circle-thumb.png`，文件名未变）。详见 `docs/changes/2026-12-22-首页图标与设备图高清化、卡片收窄、添加按钮回归.md`。

## 首页整段下移、照片格底色（2026-12-21，`main-ui`）

首页从设备卡（`.device-swiper` / 未绑定 `.device-single`）到宫格 `.entry-grid` 整段下移 24rpx：设备卡 margin-top 改为 36rpx，`.home-content` padding-bottom 改为 `154rpx + 安全区`（宫格离底栏 28rpx，约 14pt），两者相抵，`.dots-gap` 不变。「我的上传」`.photo-tile` 与 WiFi 轮播选图 `.ws-tile` 底色改为 `#f8f5ef`，与官方图库详情 `.detail-shell` 同色，改一处要三处一起改。详见 `docs/changes/2026-12-21-首页设备卡到宫格整段下移、我的上传与轮播选图底色.md`。

## 全站背景 / 返回键统一与我的设备先排序再渲染（2026-12-19，`main-ui`）

所有页面背景统一为新版浅色底，定义在 `styles/new-ui.wxss` 的 `page { --nui-page-bg }`（#FBFDFF 加上下飘带，飘带为 base64，SVG 源文件在 `tools/page-bg/`，tools 不打包）。页面用法有两种：固定层 `<view class="nui-bg"></view>`；正文不定位的页面在根容器写 `background: var(--nui-page-bg)`（设置类、星币、官方图库、调试台、登录）。`.mock-bg` / OSS 浅蓝墙面已退役，回滚依据留在注释里。`page-nav` 返回键全站改为新版圆钮，`theme="nui"` 只管标题。操作指南问题前改为 CSS 橙色圈号 `.guide-index`。我的设备 `loadDevices` 先用 `prefetchWifiStatus` 查完 WiFi 状态（最多 3 秒），再排序、一次渲染；超时的设备渲染后补查。详见 `docs/changes/2026-12-19-全站背景与返回键统一、操作指南序号、设备列表先排序再渲染.md`。

## 新版 UI 改版（2026-12-18，`main-ui`）

首页、我的、我的设备、蓝牙 / WiFi 设备详情、AI 创作按新版设计稿换皮，其他页面不变。共用样式在 `styles/new-ui.wxss`，由 `app.wxss` 引入：`.nui-bg` 是首页同款浅色底 `#FBFDFF` 加上下飘带 `home-bg-ribbon-top/bottom.svg`，六页通用；`.nui-card` / `.nui-card--sm` 是 `#FAFDFF` 白卡，统一投影，圆角为 40 或 20rpx；`.nui-section-title` 是橙色短条标题。这五页不再加载 OSS 浅蓝墙面背景。`page-nav` 增加 `theme="nui"`（圆形返回键）。首页 BoltStar 标志放在标语区最上方，不再和微信胶囊同一行。底栏仍为「首页 / 我的」，改用线性图标。首页设备卡与宫格之间是可伸缩留白 `.dots-gap`，指示条居中，宫格离底栏固定约 14pt（2026-12-21 起，此前约 26pt）。首页宫格为 2×2：上传照片、AI创作、官方图库、我的设备。「上传照片」先过投屏三道检查，再弹出「选择投屏方式」（拍照 / 相册 / 官方图库），使用 `MEDIA_SHEET` 场景，锁为 `tapUploadEntry: projection`，三项用 `pick`。首页去掉头像、「+」（2026-12-22 已放回）和「我的上传」卡。设备卡改为左图右文，状态与电量上下两行。蓝牙详情的连接状态并回设备卡，「投屏 | 连接/断开」合成一张卡，管理行改为深灰，删除改为红字。WiFi 详情只用 `.wifi-detail-page .glass-panel` 换皮。设计稿里的旧文案没有采用，仍为版本升级、一键清空、照片存储。详见 `docs/changes/2026-12-18-新版UI五个主页面改版.md`。

## 搜索 / 连接设备前的四层检查（2026-12-12，`main`）

`permission.ensureScanReady()`（判断与提示在 `utils/scan-guide.js`）在搜索设备（绑定页、调试台）和连接已绑定设备（`active-device.scanMatchConnect`）前按四层检查：1 系统总开关（`wx.getSystemSetting` 蓝牙 / 定位服务）、2 系统给微信的权限（`wx.getAppAuthorizeSetting` 为 denied）、3 微信给本小程序的授权（`scope.bluetooth` 拒过、`scope.userLocation` 没授权先申请）——这三层拦下并分别提示；4 手机网络不通、已授权但查不到位置坐标——**不拦**，提示「当前手机网络不通，请检查网络连接或关闭 VPN」。搜蓝牙只要位置权限不要坐标：没网时安卓 `wx.getLocation` 直接报错、苹果给旧坐标，原来因此拦下安卓用户、还说成没权限。不满足时提示已就地给过，调用方只中止（连接链路 `error.handled`）。开蓝牙失败也按层引导（`bluetooth.showErrorGuide`）。权限 / 蓝牙失败的原始报错经 `utils/realtime-log.js` 写进实时日志。隐私协议在登录时已强制同意，不在这里处理（同日上午一度加过 `utils/privacy.js`，已撤）。见 `docs/changes/2026-12-12-搜索设备前四层检查与提示.md`。

## WiFi 版对接（2026-10-26 起，`main-wifi` 分支）

WiFi 版设备走独立的 XT IoT 服务（`iot.boltfox.cn`），按 `docs/wifi/对接开发进度.md` 分 STEP 推进。已完成 STEP 0/1：IoT 客户端 `utils/iot-errors.js` / `iot-request.js` / `iot-ws.js` / `iot-api.js` 与老服务 `request.js` 分开（返回 `{code,msg,data}`，401 重登、**503 不登出**）；WebSocket 单例按需连接，退出登录时关闭。搜索设备页传 `includeWifi` 同搜两类设备：后台广播 ID 带 `*` 为 WiFi 模板（`IJ_*` 取中间 12 位 deviceId，见 `utils/broadcast-match.js`），广播名合内置 `IJ_*` 的一律是 WiFi 版，其余扫描入口不收 WiFi 设备；WiFi 设备按 `api.getProductByDevice` 查规格，尺寸直接显示 `sizeModel`（没配 `--寸`），查不到 / 空壳记录 / 失败为「未知设备」，点行或按钮都弹窗禁止连接。STEP 2 配网：`utils/blufi.js`（乐鑫 BluFi，服务 FFFF，未加密，通知经 `ble-notify-hub` 登记）+ `utils/wifi-provision.js`（四步，2026-10-27 按 `docs/wifi/设备入网流程.md`：手机网络 → 蓝牙依次下发 WiFi / `mqtt_config` / 国家码 `01` 并让设备连接后释放蓝牙 → `api.bindWifiDevice` 绑定（deviceId 带冒号；设备ID 显示带冒号，传给后端查询的不带冒号）→ 带 `since` 轮询在线；msgid 16 位、回执 5 秒），信号强弱统一用 `components/signal-bars` 信号格（仿 iPhone，`utils/signal.js` 按 RSSI 给 0~4 格）。页面流程：搜索页 → WiFi 列表页（蓝牙连设备、由设备经 BluFi 0x09/0x11 扫描附近 WiFi，不用手机扫；会话保留给配网复用）→ WiFi 账号密码页 → 配网状态页，交接放内存、WiFi 密码不进路由；`mqtt_config` 的参数配网第 2 步现调 IoT `GET /api/device/provisioning/mqtt` 取（2026-10-27 起，凭据不再写在 `config`；取不到 / 不完整则停在第 2 步、不动设备；响应不缓存、发完即置空，带密码的蓝牙帧不出原始字节，密码不进任何日志）；日志里 MQTT 密码与承载帧打码。详见 `docs/changes/2026-10-26-WiFi版联调基础与搜索.md`、`docs/changes/2026-10-26-WiFi版配网STEP2.md`、`docs/changes/2026-10-27-WiFi版配网按入网流程补齐.md`。

## 官方图库详情首屏版式（2026-12-09，`main`）

白卡上沿固定在首屏约四分之三（`.detail-shell` 的 `--hero-h: 70vh`，同日第二轮由 75vh 收窄；本页「开始投屏」覆盖为离底 40rpx，标题 + 两行简介与按钮留出间距）。同日第六轮起图片**不压缩、不截取**：图片框 = 导航栏下沿 ~ 白卡上沿（`.detail-hero` / `.detail-hero-cover`：`top: var(--nav-h, 64px)`、`height: calc(var(--hero-h) - var(--nav-h, 64px))`、宽满屏、透明底），大图与缩略图都 `mode="aspectFit"` 等比缩进框里、上下左右居中——横图宽满屏上下留白，长竖图高满框左右留白；横竖不再分两套（第一轮竖图 aspectFill 裁切、第三 / 五轮 `heroLandscapeStyle` 横图定位均作废），`page-nav` 不沉浸。留白 `.detail-spacer` = `calc(var(--hero-h) - var(--nav-h, 64px))`，白卡顶＝图片框底。取代 08-13「不裁图（heroPad）」、09-01「整张图要看得全（--hero-max + aspectFit）」。列表 / 收藏点卡片 `galleryApi.rememberPreview(findInColumns(columns, id))` 把缩略图交给详情（`previewOf`，仅内存；直接打开用详情 `imgThumb`），原图到之前盖 `.detail-hero-cover`（缩略图 + 居中转圈图标 `.detail-hero-loading`，第四轮去掉「加载中」文字），`bindload`（`onHeroLoad`）后撤掉，失败保留缩略图、下沿提示「原图加载失败」（`.detail-hero-failed`）。点图片看大图（同日）：`.detail-spacer`（滚动层里正好盖住图片框，图片本身在透明滚动层下面收不到点击）`bindtap="onPreviewHero"` → `wx.previewImage` 预览原图，原图失败 / 详情未回退回缩略图，锁表 `onPreviewHero: 'preview'` 防连点，见 `docs/changes/2026-12-09-官方图库详情点图片看大图.md`。APP 侧仍是同日上午的按比例版，未同步。见 `docs/changes/2026-12-09-官方图库详情大图占首屏四分之三.md`（上午版本见 `docs/changes/2026-12-09-选择投屏设备已连接在前与官方图库横图详情.md`）。

## 选择 WiFi 页频段与记住密码（2026-11-30，`main`）

选择 WiFi 页按设备回的信道分频段：2026-12-11 起只列 2.4G（含双频合一、没带信道分不出的），只在 5G 信道扫到的不显示（11-30 的「查看更多」展开 5G 去掉）；页面顶部恢复橙色 2.4G 提示条「选择2.4GHz Wi-Fi网络为设备配网」（`.wifi-tip`，11-30 的灰字「建议优先连接 2.4GHz Wi-Fi」去掉），列表为空时提示「设备附近没有搜到2.4G WiFi…」，见 `docs/changes/2026-12-11-选择WiFi页只显示2.4G.md`。同名在 2.4G、5G 都扫到的标「双频」。手机当前连接的 WiFi 由 `utils/phone-wifi.js`（`startWifi` + `getConnectedWifi`，失败退 `partialInfo`，取不到返回空串）取：在列表里就置顶标「当前连接」（只有 5G 的不在列表里），名称不自动填进账号密码页。系统不开放读取已存 WiFi 密码，改由 `utils/wifi-passwords.js` 在配网成功后按名称记本机缓存（最多 10 个），账号密码页名称对上自动带出。见 `docs/changes/2026-11-30-选择WiFi页频段与记住密码.md`。

## WiFi 版休眠状态（2026-10-27，`main-wifi`）

状态刷新（2026-10-27）：首页、我的设备列表、WiFi 详情都是「进页查 `/api/device/info` + 订阅 WS `device.status`」，首页 / 列表经 `utils/wifi-watch.js`（推送重查那一台、重连成功全部重查、隐藏退订），不做定时轮询，见 `docs/wifi/WiFi版状态刷新分析.md`。服务端在 `/api/device/online`、`/api/device/info`、WS `device.status` 新增 `status`（ONLINE / OFFLINE / SLEEPING，SLEEPING 时 online=false）。`utils/wifi-status.deviceState` 统一映射为 online / sleeping / offline（缺 status 按 online 回退），`blockedTip` 给休眠 / 离线提示；首页卡、我的设备卡、详情页显示蓝色「休眠中」，投屏入口与投屏 4041（补查为 SLEEPING）提示「设备休眠中，唤醒后可操作」。配网轮询仍只认 online=true。见 `docs/wifi/休眠状态对接说明.md`、`docs/changes/2026-10-27-WiFi版休眠状态.md`。

## 我的设备分组（2026-10-27，`main-wifi`）

> **2026-12-11 起 Tab 去掉**：不再区分 WiFi版 / 蓝牙版，所有设备一个列表，排序为蓝牙版正连着的那台 → 在线的 WiFi 版 → 刚绑定的 → 接口原顺序（2026-12-14 产品确认改为：已连接蓝牙 → 在线 WiFi → 未连接蓝牙 → 离线 WiFi，每组按添加时间先后，接口不下发添加时间、按 `userProductId` 从小到大；「刚绑定的在前」撤掉，见 `docs/changes/2026-12-14-我的设备排序按连接状态与添加时间.md`）；首页设备卡直接进设备详情（WiFi 版进 `wifi-detail`），不再带 tab 进列表。下面 Tab 相关描述只作追溯。同日还有蓝牙版详情改版、「固件升级」改名「版本升级」、WiFi 投屏页与蓝牙版同一版式、结果页「继续投屏」加官方图库、星宝形象与默认头像换新图，见 `docs/changes/2026-12-11-设备详情改版与一批界面调整.md`。2026-12-14 起我的设备、蓝牙 / WiFi 设备详情的「选择投屏方式」也有官方图库（`navigateTo` 图库列表），五处官方图库那一行的箭头与拍照同一张，见 `docs/changes/2026-12-14-选择投屏方式统一加官方图库.md`。

「我的设备」分 WiFi版 / 蓝牙版两组（2026-11-14 起只按接口 `versionType` 判断，见下文「WiFi / 蓝牙版判断」；原按产品 `broadcastId` 的 `*` 模板或 `IJ_` 前缀认 WiFi 版已停用）。蓝牙卡不变；WiFi 卡状态取 IoT `/api/device/info`（在线 / 离线 / 状态未知，在线显示信号格与电量），按钮「投屏」+「刷新状态」，点卡片进 `subpackages/device/wifi-detail`（蓝牙详情页遇 WiFi 版也会 redirect 过去）；选相框模式不让选 WiFi 版。

2026-11-06 起分组改为顶部 Tab 切换（WiFi版 / 蓝牙版，样式同投屏记录页 `.record-tabs`，本地过滤不重新请求）：添加按钮常驻、单独一行在 Tab 上方；当前 Tab 没设备显示默认设备图 + 加号，整块点击进搜索设备页；默认 WiFi版（选相框模式蓝牙版，默认那类没设备而另一类有就落到有设备的），用户点过后重拉列表保持。见 `docs/changes/2026-11-06-我的设备改Tab切换.md`。2026-11-12 起首页设备卡进来带 `?tab=wifi / ble`（按卡片设备类型），列表默认停在该 Tab 并按用户选过处理（没有该类设备显示该 Tab 空态，选相框模式不认），六宫格等其他入口不带、默认规则不变，见 `docs/changes/2026-11-12-首页设备卡进设备列表默认对应Tab.md`。2026-12-04 起同时有 WiFi 版和蓝牙版才显示 Tab（`showDeviceTabs`）：只有一类时不显示 Tab、直接列出那一类（选过 / 首页带进来的另一类也以实际有的为准，`resolveDeviceTab`；选过的记在 `chosenDeviceTab`，又有两类时恢复），空态只在一台都没有时出现、标题「暂无设备」，见 `docs/changes/2026-12-04-设备列表两类都有才显示Tab.md`。

WiFi 投屏（STEP 3，2026-10-27 按 V1.4 改）：预览页对 WiFi 版不预热蓝牙、导出后 redirect 到 `subpackages/projection/wifi-result`，逐张 `utils/wifi-projection.projectOne`：`POST /api/device/play` 上传（进度条 0~50%）→ 图片处理中（按时间爬向 99%）→ 返回 SENT 即结束（成功才到 100%，2026-10-29，见 `docs/changes/2026-10-29-WiFi投屏进度条含处理阶段.md`）（「已发送，屏幕即将刷新」，不等 ack、不查状态，设备成败由服务端写消息通知）；多张时本轮最后一张 `refresh=true`、其余 `refresh=false`（UPLOADED，只上传不刷屏）。每张拿 `binUrl` 经 `api.addWifiAlbumRecord`（`setFileUpload` + `addUserProductImgRecord`，img + imgBle）写老服务相册记录，「我的上传」、轮播选图、删除都认它的 `imgBle`。WiFi 轮播设置页 `subpackages/device/wifi-slideshow`（逻辑在 `utils/wifi-strategy.js`；不选照片不传 `imgUrls`，绝不传空数组），入口为我的设备 WiFi 卡 / WiFi 详情的「轮播设置」（取代「刷新状态」）。「我的上传」WiFi 照片删除：老服务删记录 → IoT `POST /api/device/photo/delete`（imgBle + nextImageUrl），不连蓝牙。状态多 `SHUTDOWN`「已关机」。见 `docs/changes/2026-10-27-WiFi版V1.4对接.md`、`docs/wifi/V1.4对接分析报告.md`。WiFi 投屏结果页进度条下方有四步步骤卡（准备投屏 / 图片上传中 / 图片处理中 / 已发送，屏幕即将刷新，样式同配网步骤，失败在当时那一步打叉；只在单张投屏显示，批量照原样不显示）；页面下方的投屏日志面板 2026-11-12 已去掉，过程只打控制台 `[WiFi投屏]`（见 `docs/changes/2026-11-12-WiFi投屏步骤与OTA进度条.md`）；已知 WiFi 产品接口宽 > 高时预览竖向 / 横向反了，待定（见同一变更记录）。首页（设备卡云端状态、拍照 / 相册只确认在线）与图库（弹层 WiFi版角标、不连蓝牙）入口已接，共用 `utils/wifi-status.js`；AI 对话入口未接。配网日志已删除。首页设备卡图文整体居中，名称下显示「WiFi版 / 蓝牙版·尺寸」（`sizeModel`，没配 --寸；2026-11-09 起标签前不带图标），两类卡的状态与电量同一行（`.status-meta-row`）；我的设备「设备ID」前显示尺寸（不带类型）；两类设备绑定时默认昵称都传完整蓝牙广播名（`broadcast-match.fullBroadcastName`，见 `docs/changes/2026-10-27-首页设备卡居中与昵称尺寸.md`）。详见 `docs/changes/2026-10-27-我的设备按WiFi版蓝牙版分组.md`、`docs/changes/2026-10-27-WiFi版投屏与设备详情.md`。

## WiFi 版休眠设置与消息中心（2026-10-27，`main-wifi`）

WiFi 设备详情有「休眠设置」（`subpackages/device/wifi-sleep`，`GET/POST /api/device/sleep`，逻辑在 `utils/wifi-sleep.js`）与「消息中心」（`subpackages/device/wifi-messages`，分页、已读、`notification.new` 刷新，文案在 `utils/wifi-messages.js`；详情页入口有未读只亮红点、不显示数字，2026-11-06；2026-11-09 起列表带 `lang=zh-CN`，标题 / 正文直接用接口返回的 `title` / `content`，没给才按 type 本地拼）。2026-11-09 起详情页隐藏「休眠设置」入口（页面与 `openSleep` 保留）。轮播设置简单模式默认不选（2026-11-06），只有保存过的基础配置 `imgUrls=null`（全部相册）回显全选、不选不让存（保存后立即投第一张已于 2026-11-05 取消，见下文轮播服务端化）。见 `docs/changes/2026-10-27-WiFi版休眠设置与消息中心.md`。

2026-10-28：轮播选图上限 100（`wifi-strategy.MAX_IMG_URLS`，「已选 X/100」、选满置灰）；投屏预览页 WiFi 版进页查轮播，`running` 时显示「同时加入轮播」开关，经 `pendingProjection.addToCarousel` 让结果页每张带 `addToCarousel`，`carouselUpdated=false` 提示「未成功加入轮播」；「我的上传」WiFi 删除提示「若相框未更新，请手动切换或重新设置轮播」。见 `docs/changes/2026-10-28-WiFi版轮播上限100与同时加入轮播.md`。

2026-10-28：WiFi 投屏带后台产品配置的渲染模式 `renderMode`（esp32 / fpga16），`api.resolveRenderMode` 取（设备记录自带 → productId 查产品列表 → `getProductByDevice`，取不到不传），`iot-api.play` 有值才带、原样传；结果页一次进页查一次，轮播设置页投第一张同样带。见 `docs/changes/2026-10-28-WiFi版投屏带产品渲染模式.md`。

2026-10-28：投屏 `type` 改取后台产品屏幕方向 `screenType`（`api.resolveScreenType`），蓝牙 / WiFi 同口径，产品没配才按分辨率回退。见 `docs/changes/2026-10-28-投屏type改取产品屏幕方向.md`。

## WiFi 版 TF 卡本地模式与详情改版（2026-10-29，`main-wifi`）

`status=LOCAL_TF` 映射为 `local`「本地模式」（`utils/wifi-status.js`；不认识的状态值按 unknown 降级，缺 status 仍按 online 回退）。本地模式下投屏 / 轮播设置 / TF卡 / 轮播保存只提示「当前设备状态：本地模式，请恢复设备网络再试」。投屏严格口径 `projectBlockedTip`（我的上传投屏、预览页开始投屏：只放行在线，离线 / 本地模式 / 查不到提示「设备不在线」）；AI 生图与官方图库点投屏一律弹选择设备框（2026-11-06 起已连蓝牙也不直接投），行由 `utils/picker-devices.js` 生成：所有已绑定设备都列出并带连接状态（WiFi 版在线 / 离线等、蓝牙版已连接 / 未连接），2026-12-09 起已连接（蓝牙已连接 / WiFi 在线）的排前面、组内保持原顺序（`connectedFirst`），不可投的 WiFi 版选了由 `ensureOnline` 提示（原 `filterPickable` 过滤已不用）；按钮文字「投屏」；AI 生图选 WiFi 版不连蓝牙。WiFi 详情：设备卡（状态 + 电量同栏）→ 投屏 / 轮播设置 → 设备信息（`wifi-info`）、休眠设置、消息中心、TF卡（`wifi-tf`，`utils/wifi-tf.js`：play-tf + 按 msgid 等 `command.result`，开关只看状态不存本地）、共享设备（2026-11-05 起所有者与接收者都显示，`wifi-share`，老服务 `getShareUserProductList`；接收者只看不改：无移除 / 分享设备按钮，自己那行在原移除位置显示「我」，见 `docs/changes/2026-11-05-WiFi版共享设备接收者可见.md`；简化版分享见下）；功能栏下单独一张卡片（2026-11-09，同蓝牙版 `.action-list`）：一键清空（仅所有者，两级确认同蓝牙版，= 删除设备前三步、设备记录保留，共用 `wipePhotos`；2026-11-10 起 restore-builtin 带 `scene=DELETE_ALL_PHOTOS`，删除设备不带）+ 解除绑定（只 `delUserProduct`）→ 删除设备（仅所有者：`clearUserProductImg` → IoT `photo/delete all=true` → IoT `restore-builtin`（2026-11-06，`deviceNo` + 产品 `renderMode`；`SENT` / `SKIPPED` 都继续，出错只有 401 / 403 不删设备，其余照删；解绑不调）→ `delUserProduct`）。所有者判定见 `utils/wifi-share.js`。见 `docs/changes/2026-10-29-WiFi版TF卡本地模式与详情页改版.md`。

## WiFi 版设备分享·简化版（2026-10-29，`main-wifi`）

服务端无邀请码，先用微信卡片：分享列表 `open-type="share"`，路径 `wifi-share-accept?d=设备号&p=产品ID&u=所有者userId&n=设备名&o=昵称&t=分享时间戳`（`utils/wifi-share.js` 编解码）；接受页调 `api.acceptSharedDevice`（`addUserProduct`，`isToHave=0`、`shareUserId`），未登录先存 `pendingShareAccept` 再登录，登录页成功后 `reLaunch` 回来。自己绑定（蓝牙 / WiFi）一律 `isToHave=1, shareUserId=0`；`getUserProfile().userId` 是数字主键（`id` / `userNo` 仍是展示编号）。移除成员 `api.removeShareUser` = `delUserProduct(成员 userProductId)`，2026-11-05 起「移除」按钮只看成员接口每条 `isCanDel == 1`（`toMember.canDel`，后端控制，不看所有者 / 接收者；解绑自己后回首页）；成员加入时间取 `getShareUserProductList` 的 `joinTime`（原样显示，空则「--」）。拿到卡片即可加入，靠服务端校验兜底。开发版分享列表多一个「复制测试参数」（卡片 `?` 后参数），供开发者工具自定义编译预览测接受页。服务端口径：所有者删除设备连带删除全部分享者记录与照片；解除绑定不删图；删除设备仅所有者，分享者只有解绑。见 `docs/changes/2026-10-29-WiFi版设备分享简化版.md`。有效期（2026-11-04）：卡片多带 `t`（分享时 `getCurrentTime` 取的服务器时间戳，原样；分享列表进页面取一次、`onShareAppMessage` 的 `promise` 分享时再取），接受页已登录进页面与点接受前各调一次 `chkTimeValid(currentTime)`，`false` 显示「分享链接已过期」，校验失败不能接受；缺 `t` 的卡片按无效。见 `docs/changes/2026-11-04-WiFi版分享链接有效期校验.md`。卡片封面（2026-11-04）：不用页面截图，`utils/share-card.js` 用离屏 Canvas 画 5:4 封面（设备图 + 设备名 / 规格 + 「点击接受邀请」），分享列表拿到设备详情就画，`onShareAppMessage` 带 `imageUrl`，没画好先用设备图、`promise` 里等画完；画不出来用机型设备图。见 `docs/changes/2026-11-04-WiFi版分享卡片封面.md`。

2026-11-02：我的设备 WiFi 卡与 WiFi 详情的「轮播设置」在轮播开启中（`GET /api/device/strategy` 的 `running`，`wifi-status.fetchSlideshowRunning`）时显示图标绿点 +「轮播中」标签，查不到保持原样；标记是样式画的，正式图标待替换（2026-11-05 起去掉「轮播中」文字、图标换绿色版，且要设备在线，见下文轮播服务端化）。见 `docs/changes/2026-11-02-WiFi版轮播开启中标记.md`。

## WiFi 版轮播服务端化（2026-11-05，`main-wifi`）

依据 `docs/wifi/前端对接文档20261105.md`：服务端按配置定时推图。轮播设置页（逻辑 `utils/wifi-strategy.js`，时区 `utils/time-zone.js`）提交必带 IANA `timeZone`（默认手机时区，弹层分组 + 搜索，不传 `UTC+8` 这类偏移）；间隔档位 10 分钟 ~ 24 小时（`timingTime` 600~86400），结束可选 `24:00`、没配置过默认 `00:00~24:00`；`idle` 废弃；间隔 / 固定两组参数都带（切换不清空）。高级设置同页展开（进页收起、不持久化）：`weekday` / `weekend`（`enabled`）与 `anniversaries`（`monthDay` 不重复，当天独占），每张卡片独立时间 / 照片组（弹层选，一律明确提交）/ 顺序；工作日 / 周末启用时基础配置旁三档灰字提示；不做跨卡片时间重叠校验。基础配置与每张启用的卡片都至少一张照片。**保存后不再调 `/api/device/play` 投第一张**（设备收到轮播立刻自动刷屏），成功后重拉一次配置，`nextRefreshAt` 显示「下次刷新」。WiFi 投屏结果页与蓝牙版同为两个按钮（成功「再投一张」/ 有失败「重试未成功的」+「返回首页」）；消息 `CAROUSEL_NOT_SENT`；配网等上云 120 秒。同日配网再次去掉 2.4G 限制：选择 WiFi 页 / 账号密码页不再有「设备仅支持 2.4G WiFi 配网」提示条，设备扫描列表不按频段过滤（5G、2.4G 都列出）。见 `docs/changes/2026-11-05-WiFi版轮播服务端化.md`。双频合一路由器下让设备留在 2.4G 的方案见 `docs/wifi/双频合一WiFi保持2.4G方案.md`（未改代码）。

同日按修订版 `docs/wifi/前端对接文档20261105-1.md`（与上一版冲突以它为准）：基础配置做成「简单模式」卡片（启用开关默认开；关闭不提交 `timingTime` / `beginTime` / `endTime` / `updateDays` / `updateTimeList` 与基础 `mode` / `imgUrls`，回显时当前模式基础字段为空即关闭）；简单模式或任一高级卡片启用才能保存，否则按钮置灰「至少配置一项」；固定 `updateDays` 1~30（只跟着 `updateTimeList` 带，存量 > 30 回显并提示）；纪念日月 / 日两列选择，2 月最多 28 日；选图统一底部弹层（上滑动效、每行 3 张同「我的上传」、照片按页取每页 21 张、滑到底显示下一页）；时区按语种显示「中国 / 北京」（`time-zone.label` / `options` 收语种，提交仍 IANA）；「设置时间：」+「下次刷新：MM-dd HH:mm · 卡片类型」（`wifi-strategy.nextRefreshLine`）；我的设备 / WiFi 详情「轮播设置」去掉「轮播中」文字，running 且在线时图标变绿（`device-detail-icon01-on.png`）+ 绿点。见 `docs/changes/2026-11-05-WiFi版轮播按对接文档修订版.md`。

2026-12-07（只涉及 WiFi 版）：间隔档位改为 1 小时 ~ 24 小时（去掉 10 / 15 / 30 分钟，`MIN_TIMING_SECONDS` 3600，存量不足 1 小时回显落到 1 小时；上一段的 10 分钟起作废）。设备详情 `getUserProductDetail` 的 `carouselInterval`（分钟，后台产品配置）不为 0 时（`wifi-strategy.presetIntervalMinutes` → 页面 `presetInterval`），简单模式与高级卡片都隐藏开始 / 结束时间与间隔选择，`buildPayload` 第 6 个参数传入后间隔那组固定为 00:00~24:00 + `carouselInterval × 60` 秒（不受 1 小时下限约束，原样提交）；为 0 / 没下发照旧可选。见 `docs/changes/2026-12-07-WiFi轮播间隔1小时起与接口配置轮播时间.md`。

## WiFi 投屏幂等键（2026-11-13，`main`）

`POST /api/device/play` 带 Header `Idempotency-Key`（服务端 deviceNo + 键去重 10 分钟、失败不缓存）。play 没有自动网络重试，键为结果页「重试未成功的」服务：**批量投屏每张图各一个新键，不整批共用**；重试同一张、同样刷屏方式复用原键，刷屏方式变了换新键；新进入结果页全部新键。4090 = 同一键首次请求处理中，提示「处理中，请稍后重试」。生成见 `utils/wifi-projection.newPlayKey`，结果页 `_playKeys`。见 `docs/changes/2026-11-13-WiFi投屏幂等键.md`。

## WiFi 版优雅刷新升级（2026-11-13，`main`，原名渲染固件管理）

渲染模式 `fpga16` 的设备（`api.resolveRenderMode`），设备信息页（`wifi-info`）有「优雅刷新升级」入口，直接进 `wifi-ota?mode=fpga`。最新版本只读设备详情 `newVersionNoFpga` / `downloadPathFpga` / `upgradeTipsFpga`（版本说明），没有版本列表。不做红点（2026-11-14 产品要求，原 `fpga_seen` 缓存与两处红点已去掉）。入口文字与上面信息行标签同为灰色。安装：不比对版本，`POST /api/device/ota` 传 `type=fpga`、`version`、`url`；进度 / 四步 / 本地记录与固件升级一致，只换文字并显示版本说明，记录带 `otaType`。设备不上报 FPGA 版本，不显示版本号；下发 4047 = 今日升级次数已达上限，按语种提示。见 `docs/changes/2026-11-13-WiFi渲染固件管理.md`。

## WiFi 版点击入口要在线（2026-11-14，`main`）

`utils/wifi-status.js` 的 `requireOnline`：已知离线 / 休眠 / 关机 / 本地模式直接提示；已知在线放行；查询中 / 状态未知 / `fresh` 时现查一次 `GET /api/device/online`，只放行在线，查不到提示「设备不在线」。接入：投屏（WiFi 详情、我的设备、首页现查、结果页继续投屏现查）、轮播设置（不再离线可进）、固件升级（现查）、优雅刷新升级（现查）；TF卡切换开关原本就现查。一键清空 / 删除 / 解绑不判断，蓝牙版不动。见 `docs/changes/2026-11-14-WiFi版点击入口要在线.md`。

## WiFi 版离线 / 已关机弹框与重新联网（2026-12-04，`main`）

只涉及 WiFi 版。设备明确离线 / 已关机时，各处操作不再 toast，改弹状态框：离线「设备已离线」+「我知道了 / 重新联网」，重新联网 → 连接准备页 `subpackages/device/wifi-reconnect`（示意图 `assets/images/wifi-reconnect-device.svg` 只标 LED / BUTTON / RESET，标注是模板文字；两步：2 秒内连按 BUTTON 两次 → 蓝灯缓慢闪烁、屏幕刷新为配网指引图）→「下一步」搜索设备走原配网流程（已绑定设备第 3 步复用当前用户自己的记录，共享接收者同样适用）；已关机「设备已关机」+ 只有「我知道了」。休眠 / 本地模式 / 查不到的提示和在线主流程不变。

分工：`utils/wifi-state-dialog.js` 的 `DIALOGS` 定义每种框（图标、标题、文案、按钮与去向），`show(state)` 当前页有组件就开组件、没有退回 `wx.showModal`，不判断状态；`utils/wifi-status.js` 只判断状态，明确离线 / 已关机交给它（`requireOnline` / `ensureOnline` / `notifyBlocked`），`offerDialog(tip)` 给手里只有提示文案的页面用（离线 / 关机提示才弹，返回是否已弹）；`components/wifi-state-dialog`（app.json 全局注册）是界面，内容全取自 `DIALOGS`。**新页面接入两步**：wxml 放 `<wifi-state-dialog id="wifiStateDialog"></wifi-state-dialog>`；已知状态调 `stateDialog.show(state)` 或把提示交给 `wifiStatus.offerDialog(tip)`。已接入 13 个页面（`tests/wifi-state-dialog.test.js` 校验会触发弹框的页面都放了组件）；投屏途中 4041 补查结果带 `blockedState`，结果页本轮结束后弹框。加新状态的框只需在 `DIALOGS` 加一项。见 `docs/changes/2026-12-04-WiFi版离线重新联网.md`。

## 固件升级强提醒（2026-11-13，`main`）

**现行口径（同日产品改口）**：强制升级整套去掉，只保留强提醒 / 弱提示。`utils/firmware-gate.js` 只在进入设备详情页（`detail` / `wifi-detail`）时判断一次：WiFi 版在线、蓝牙版已连接、「固件升级」红点亮，且升级类型为 2 强提醒（1 原强制按强提醒，后台已隐藏）才弹；取消后本次启动不再弹这台，关闭 / 重启小程序再弹。3 弱提示 / 4 不提示只亮红点。功能按钮、设备列表页、首页都不判断，无 loading 现查、无本地缓存。调试日志 `[固件升级]`（含详情接口返回的整套升级参数，`utils/api.js`）。见 `docs/changes/2026-11-13-固件升级只保留强提醒.md`。以下两段为当日早些时候的口径，仅供追溯：

`utils/firmware-gate.js`。WiFi 版在线、蓝牙版已连接才判断；升级方式取详情出参 `compulsory`（兜底 `updateType` 等，归一到 `updateType`；1 强制、2 强提醒，3 弱提示 / 4 不提示只亮红点不弹）；有无新版本与详情页「固件升级」红点同一套判定（WiFi 有进行中的升级不弹）。设备详情页（`detail` / `wifi-detail`）进入后判断一次、点功能按钮先判断（强制 + 强提醒，按钮用 `wrapActions` 包，不用弹时同步执行）；设备列表页投屏 / WiFi 轮播设置、首页拍照 / 相册投屏用 `guardAction` 现查，只判强制。强制升级取消 → 这次操作不继续；强提醒取消 → 继续；立即升级进升级页（蓝牙 `ota?auto=1`）。连接 / 断开、固件升级行、解绑、删除不判断；查询失败放行。见 `docs/changes/2026-11-13-固件强制升级与强提醒升级判断.md`。
同日产品复核后调整：强提醒只在进入详情页时弹，每台设备每次启动一次（`checkOnEnter`），详情页按钮只判强制；列表页 / 首页每次启动第一次点 loading 现查并写本地缓存 `fw_gate_cache`，之后按缓存判断；升级完成（蓝牙 ota 成功、WiFi 主固件重启确认）缓存改成无需升级。见 `docs/changes/2026-11-13-固件升级判断按升级类型与本地缓存.md`。

## WiFi 版固件升级（2026-11-02，`main-wifi`）

依据 `docs/前端对接文档20261031.md`。WiFi 详情「固件升级」行（当前 `firmwareVersion` + 新版本红点）→ `subpackages/device/wifi-ota`（版式与配网状态页同一套，`@import` 其 wxss）。目标版本 / 固件包取老服务 `getDeviceDetail` 的 `newVersionNo` / `downloadPath`，`utils/wifi-ota.evaluate` 按 `x.y.z` 数字段比较，当前版本空或旧格式（`M H:3 F:…`）按「无法判断」。`POST /api/device/ota`（`type=main`）成功立即把 `{ type:'ota', msgid, … }` 存到独立 key `ota_inflight:{deviceNo}`；3 秒轮询 `GET /api/device/ota/status` + WS `ota.result` 按 msgid 刷新。四步 `SENT` / `DOWNLOADING` / `FLASHING` / `VERIFYING`：`VERIFYING` 是步骤页成功终点但不是终态（记录保留到 `SUCCESS` / `FAILED` / `TIMEOUT` 或 `4044` 才清）；`FAILED` / `TIMEOUT` 在当前步打叉。**提示「有新版本」前先看本地记录**（详情红点、升级页、`utils/firmware-gate.js` 固件升级判断三处；2026-11-13 前为 `app.js` 启动强制升级弹窗），`VERIFYING` 后重进只显示「升级完成 · 等待设备重启」。`4045` 与 OTA 上的 `4000` 按「设备正在升级」，不当普通失败。消息类型 `OTA_SUCCESS` / `OTA_FAILED`。见 `docs/changes/2026-11-02-WiFi版固件升级OTA.md`。进度条（2026-11-12）：步骤上方一条，文案为当前步骤；`ota/status` 与 WS `ota.result` 的 `progress`（20/40/60/80，VERIFYING 100，不上报为 null）只抬上限，显示值每 200ms 匀速走 1%：没收到停 19、收到 P 走到 P+19（最多 98；19 / 39 / 59 / 79 必须等下一档数值，状态推进不放开，2026-11-13）、一个数值都没收到就进入 FLASHING（不上报）走到 98、VERIFYING 100、失败停住；最大进度存进 `ota_inflight` 记录（`utils/wifi-ota.progressCap`，见 `docs/changes/2026-11-12-WiFi投屏步骤与OTA进度条.md`、`docs/changes/2026-11-13-OTA进度条等待点必须等下一档.md`）。

## 投屏按钮防重复点击（2026-11-04，`main-wifi`）

`utils/tap-guard.js`：页面注册处 `tapGuard.wrap(定义, { 方法名: key })` 加锁——同页同 key 执行中（返回的 Promise 未结束）忽略再点，结束后冷却 500ms，超过 60 秒挂住不再拦。目前接了投屏相关按钮（key `projection` 为入口、`pick` 为弹层拍照 / 相册）和官方图库详情点图看大图（key `preview`，2026-12-09），覆盖首页、我的设备、蓝牙 / WiFi 详情、官方图库、AI 对话、我的相册、投屏记录、预览、两个结果页；锁只覆盖方法返回的 Promise，调用链要 `return` 到底，同一链上不要用同一个 key 包两层。新增投屏入口记得加进锁表与 `tests/tap-guard.test.js`。见 `docs/changes/2026-11-04-投屏按钮防重复点击.md`。

## 联调日志浮窗（2026-10-27，`main-wifi`）

开发版 / 体验版每个页面左下角有「日志 N」浮窗（`components/debug-log`，app.json 全局注册，每个页面 wxml 末尾一个 `<debug-log>`；新增页面记得加），点开可复制 / 清空。数据来自 `utils/debug-log.js`：`app.js` 最先 `install()` 包装 console，另有老服务 `[HTTP]`、IoT `[IoT]`、`[WS]` 摘要；最近 500 行只在内存，token / 密码入库前打码。正式版整套不生效。

投屏结果页（2026-11-06）：蓝牙版批量（多张）在进度条下 / 结果卡片下显示逐张状态（`BATCH_TEXT`：等待投屏 → 处理中 → 已发送 → 传输中 → 投屏完成；出错那张投屏失败 / 已中断，之后未投屏），单张不显示；图传卡住（「图传中断…不再前进」）归类为「电子纸设备忙或处理不过来，请重新尝试」。WiFi 版逐张文案跟阶段（上传中 / 处理中）。两边逐张缩略图用原图 `_origSrc`（投屏图按设备旋转角转过）。见 `docs/changes/2026-11-06-投屏结果页逐张状态与文案.md`。逐张列表最多露 4 行（`scroll-view` `max-height: 384rpx`），多出的框内上下滑动，当前那张经 `scroll-into-view` 自动滚到（WiFi `listAnchor` / 蓝牙 `batchAnchor`）；WiFi 版成功按钮叫「继续投屏」（原「再投一张」），同蓝牙版。见 `docs/changes/2026-11-06-投屏结果页列表限高与继续投屏.md`。

「我的上传」记录用图（2026-11-06）：WiFi 版结果页写相册记录（`addWifiAlbumRecord` 的 img）与蓝牙版同口径，传预览页备份的原图 `_origSrc`（云端先下载，长边缩到设备长边），不传按设备 `verticalRotation` / `rotationDegree` 转过的投屏图（原先竖向 180° 的 IJ_101 在「我的上传」倒置）；没有 `_origSrc` / 下载失败才退回投屏图。见 `docs/changes/2026-11-06-WiFi版我的上传存原图.md`。

「我的上传」删除（2026-11-06）：`api.deleteProjectionRecords` / `iotApi.deletePhotos` 支持 `options.onLog`，逐条回调「接口【名称】POST 路径 参数」与「→ 返回 / → 失败」，页面以 `[相册删除]` / `[相册删除][WiFi]` 前缀打进 console。见 `docs/changes/2026-11-06-我的上传删除写请求日志.md`。

「我的上传」WiFi 版全删（2026-11-10）：当前设备列表已加载完（`hasMore=false`）且全选，记录与云端都删成功后，`deleteWifiPhotos` 再调 `restoreBuiltinAfterDeleteAll` → IoT `restore-builtin`（产品 `renderMode` + `scene=DELETE_ALL_PHOTOS`，`iotApi.RESTORE_SCENE_DELETE_ALL_PHOTOS`）；`SENT` 提示「已删除，相框将恢复显示内置图片」，`SKIPPED` / 出错只记日志、照原提示。见 `docs/changes/2026-11-10-restore-builtin新增scene与全删后恢复内置图.md`。

## 设备图按机型区分（2026-10-22）

新版风格（2026-12-18 下午，`main-ui`）：默认图（EF6-370 / EF6-589 / 认不出的）改用产品图标 `icon-device.jpg`，原 `home-device-thumb` 已删除；圆屏、EC-370 和 WiFi 三档文件名不变，按新版风格重画为 #FF5D00 线稿、59% 不透明度、透明底、无底块，脚本为 `tools/device-thumbs/gen_device_thumbs.py`。设备图样式统一用 `mix-blend-mode: multiply` 去掉 JPG 白底。下文提到的 `home-device-thumb` 默认图都指改之前，见 `docs/changes/2026-12-18-设备图换新版风格.md`。

WiFi 版（2026-12-18，`main-ui`）先于机型判断：`versionType` 2 / `isWifi` / 搜索结果 `commType` WIFI 一律出 13 寸相框线稿画的 WiFi 设备图，按 `sizeModel` 分 `home-device-wifi-large|medium|small-thumb`（≥ 12 寸 / ≥ 9 寸 / 其余，没配用大图），见 `docs/changes/2026-12-18-新版UI素材与WiFi版设备图.md`。以下为蓝牙机型口径：

首页设备卡、我的设备、设备详情、搜索设备、命名弹窗、投屏选设备六处设备图统一由 `utils/device-thumb.js` 按产品 `broadcastId` 决定：EB-169（圆屏）用 `home-device-circle-thumb`，EC-370 用 `home-device-rectangle-thumb`，其余用原 `home-device-thumb`。已绑定记录用设备列表接口下发的 `broadcastId`（2026-11-14 起列表接口下发 `productId` / `broadcastId`，`api.getDevices` 只调列表、不再回查产品列表或逐台调详情）；设备详情接口不带 `broadcastId`，`api.getDeviceDetail` 按 productId 回查产品列表补上；`bindDevice` 按广播名命中产品 broadcastId 加权匹配产品并写入；搜索结果按蓝牙广播名；用户起的设备名不参与；兜底 `shapeType === 1` 视为圆屏。新增机型只需在 `THUMB_BY_BROADCAST_ID` 加一行。详见 `docs/changes/2026-10-22-设备图按机型区分.md`。

WiFi / 蓝牙版判断（2026-11-14）：设备列表 / 详情接口下发 `versionType`（1=蓝牙版，2=wifi版），`broadcast-match.isWifiDevice` 只认它（没有该字段只认下游已打的 `isWifi: true`），不再按产品 `broadcastId` 猜；首页 `normalizeDevice` 透传 versionType；首页、我的设备等都走 `isWifiDevice`。搜索设备页（绑定前）仍按扫描 `commType`。见 `docs/changes/2026-11-14-按versionType认WiFi版.md`。

设备列表直接用接口字段（2026-11-14）：`getUserProductList` 下发 `productId` / `broadcastId` / `versionType`，`api.getDevices` 只调这一个接口，首页 / 我的设备不再等产品列表；同日加的产品列表、详情补机型本地缓存已撤掉，产品列表回到会话内缓存（详情、投屏、绑定用）。见 `docs/changes/2026-11-14-设备列表直接用接口机型字段.md`。

## 设备详情屏幕尺寸（2026-10-23）

设备详情「屏幕尺寸」行直接展示后台产品配置的尺寸型号 `sizeModel`（如“3.6寸”，设备列表/详情接口下发），不再按屏型表或宽高推算分辨率；未配置时整行连同分隔线不展示。搜索设备列表（绑定前）按蓝牙广播名匹配产品列表 broadcastId（`api.scanSizeModel`，与扫描白名单同口径），显示该产品的 `sizeModel`，不再用广播屏型字节；匹配不到或没配显示「--寸」（与 WiFi 版同口径；main-wifi 2026-10-26 起、main 2026-10-27 起，原为不显示）。详见 `docs/changes/2026-10-23-屏幕尺寸读sizeModel与抖动出帧迁后端.md`、`docs/changes/2026-10-27-搜索列表尺寸没配显示--寸.md`。搜索列表标题（2026-11-04）：进页静默拉用户设备列表（`api.getBoundDeviceNames`，按完整 6 字节设备ID 索引 `productName`），行按设备ID（蓝牙版广播设备ID、WiFi 版 deviceNo）命中显示用户的设备名称，否则显示蓝牙广播名；只加展示字段 `title`，行的 `name` 仍是广播名，绑定逻辑不变。见 `docs/changes/2026-11-04-搜索列表优先显示用户设备名称.md`。名称查回来之前名称处显示 loading（`namesLoading`，最多等 5 秒，超时先显示广播名、晚到仍补上），不再先显示广播名再跳（2026-11-05，见 `docs/changes/2026-11-05-配网去掉2.4G限制与搜索名称loading.md`）。雷达区各状态尺寸不变（2026-11-10）：外框固定 500rpx、不参与 flex 收缩，搜索中 GIF / 已搜到 / 未发现三张图同为 `radar-art`（占 80%），只按状态换图，不再有已发现态缩小；屏幕不够由设备列表让（见 `docs/changes/2026-11-10-搜索页雷达各状态尺寸不变.md`，前一版见 `docs/changes/2026-11-05-搜索页雷达GIF尺寸不变.md`）。

## 投屏动态尺寸（2026-10-19）

照片预览与结果页统一使用设备列表 `width/height` 作为物理像素；结果页由 `utils/projection-device.js` 在本次0x01完整身份校验后解析，缺失时才兼容旧型号表。400×400圆屏的帧长度为80,000字节。固件型号字节原样下发，不以后台横竖屏字段替代。容量按 `frame-protocol.capacityOf` 先认机型（broadcastId，规格书 v1.6 §5.2：EF6-370 95、EF6-589 51、EB-169 25、EC-370 11；EC-370 与 EF6-370 屏型同为0x01，只能靠机型分）、再认屏型（0x04→25），设备详情与投屏选槽同口径；仍未知时只使用IMG_MASK槽位上限并服从固件拒绝；参数/尺寸错误不再统一报未连接。抖动出帧接口仍沿用现有type策略和全帧校验，未真机确认圆屏色序/存储/画质。当前契约见 `docs/architecture/image-projection-pipeline.md`，实施见 `docs/changes/2026-10-19-投屏改用设备接口尺寸.md`。

## Architecture Overview

项目采用原生小程序的页面层加共享工具模块架构，没有额外状态管理框架。

```text
页面与组件
  pages/ + subpackages/ + components/
          │
          ├─ 业务/API 层
          │   utils/api.js
          │   utils/request.js
          │   utils/ai-api.js
          │   utils/dithering.js
          │
          ├─ 设备领域层
          │   utils/device-id.js
          │   utils/active-device.js
          │   utils/bluetooth.js
          │   utils/device-ble.js
          │   utils/frame-protocol.js
          │   utils/ota-ble.js
          │
          └─ 本地状态与平台适配
              app.globalData
              wx Storage
              battery/device-info/media/system/language/toast
```

全局长期状态只保留在 `app.globalData` 和微信 Storage 中，核心字段是：

- `token`：BoltFox 登录令牌；
- `userInfo`：规范化后的用户信息；
- `selectedDevice`：当前用户选择的后端设备记录及最近有效设备状态；
- `prefetchedDevices`：登录完成后为首页一次性预取的设备列表。

三类外部网络客户端刻意分离：

1. BoltFox 业务 API 经 `utils/api.js` 和 `utils/request.js`；
2. BoltStar AI 经 `utils/ai-api.js`，不继承 BoltFox 公共参数/错误码，但共用登录下发的 `jwtToken` 自拼 `Authentication: Bearer` 头（2026-07-29 起网关强制）；
3. 抖动出帧经 `utils/dithering.js` 调 BoltFox `/Client/Basic/imageDitheringBinDownload`：响应是二进制帧，故自发 `wx.request`(arraybuffer)，公共参数与鉴权由 `request.clientRequestParts` 同口径注入（userToken 即用户自己的登录令牌），401/406 走 `request.expireSession`。

设备协议也分为两个独立会话层：

- 普通设备操作使用 FF00/FF01/FF02 和 `utils/device-ble.js`；
- OTA 使用 FF10/FF11 等特征和 `utils/ota-ble.js`；
- 物理设备是单连接模型，跨模块操作必须释放或复用正确的 GATT 连接。

## Directory Structure

| 路径 | 职责 |
| --- | --- |
| `app.js` | 应用启动、会话恢复、登录、选中设备、前台 BLE 会话对账、强制固件升级检查 |
| `app.json` | 主包页面、分包页面、TabBar、权限、插件、预加载和全局组件 |
| `pages/` | 主包页面：首页、登录、我的 |
| `subpackages/device/` | 设备列表、绑定、详情、轮播、OTA 和硬件调试台 |
| `subpackages/album/` | 「我的相册」：按设备分类展示投屏成功的照片，支持多选再次投屏与删除（2026-08-04 合并原「设备照片」「投屏管理」两个入口） |
| `subpackages/projection/` | 图片预览编辑、投屏执行、投屏记录 |
| `subpackages/ai/` | 星宝聊天和会话管理 |
| `subpackages/settings/` | 设置、资料、语言、指南、更新、协议与隐私页面 |
| `components/` | 品牌按钮、TabBar、表单、页面导航和全局 Toast |
| `utils/` | API、网络、BLE、协议、身份、图片、缓存、权限、语言和平台适配（含折叠屏适配 `fold-adapt.js`） |
| `styles/` | 跨页公共样式方案，目前只有折叠屏/分屏适配 `fold-adapt.wxss`（由 `app.wxss` 统一 `@import`） |
| `assets/` | 图片和 AI 错误文案 JSON 等静态资源 |
| `tests/` | Node 单元测试，目前集中于设备身份和电量 |
| `docs/` | 当前架构、协议、决策、接口参考、变更记录和历史归档 |
| `.codegraph/` | 本机生成的 CodeGraph 索引；不得提交 |
| `AGENTS.md` | AI 工作规则；必须留在根目录供工具自动发现 |
| `AI_CONTEXT.md` | 本文件；未来 AI 的快速上下文入口 |

只有 `app.json` 注册的页面才是运行时路由。源码目录存在不代表功能可达：

- `subpackages/settings/bind-email`、`change-email`、`forgot-password` 有页面源码但未注册；
- 小程序当前不暴露邮箱账号体系；
- AI 页面已注册，并通过自定义底栏“AI对话”入口公开可达；官方图库仍未接入。

## Core Modules

### 应用与会话

- 职责：启动、登录态恢复、用户信息规范化、全局选中设备。固件升级判断（2026-11-13）不在启动时做，见下方「固件强制升级 / 强提醒升级」。
- 关键文件：
  - `app.js`
  - `pages/login/login.js`
  - `pages/home/home.js`
  - `pages/mine/mine.js`

### BoltFox API 与传输层

- 职责：
  - 对 `/Client/...` 接口做字段归一化；
  - 自动附加 `terminal=3`、语言、设备型号、`userToken` 和 Bearer token；
  - 同时兼容 `retCode/retData` 与 `code/data` 响应；
  - 统一处理登录过期、错误提示、网络重试和文件上传。
- 关键文件：
  - `utils/config.js`
  - `utils/request.js`
  - `utils/api.js`
  - `utils/mock.js`

### 设备发现、身份和活动会话

- 职责：
  - 共享 BLE 扫描会话；
  - 从厂商广播中提取候选信息；搜索列表的设备ID只取本次广播厂商数据里的 6 字节 Device_ID（原顺序），取不到显示`--`，不用系统蓝牙地址/UUID或缓存兜底；
  - 使用完整 6 字节设备 ID 验证物理身份；
  - 复用活动连接、直连缓存或扫描重连；
  - 将有效会话同步回 `selectedDevice`。
- 关键文件：
  - `utils/bluetooth.js`
  - `utils/device-id.js`
  - `utils/active-device.js`
  - `utils/device-conn-cache.js`
  - `subpackages/device/bind/bind.js`

### 普通 BLE 与设备协议

- 职责：
  - 建立 FF00 会话，发现 FF01 写特征和 FF02 Notify；
  - 合并并发连接；
  - 管理请求/ACK、接收缓冲、MTU 和单连接；
  - 读取设备信息、电量、播放配置；
  - 设置轮播、时间、删除图片、刷新屏幕；
  - 执行图片滑动窗口传输和重传。
- 关键文件：
  - `utils/device-ble.js`
  - `utils/frame-protocol.js`
  - `utils/device-info.js`
  - `utils/battery.js`

### 图片选择、预览和投屏

- 职责：
  - 选择原图；
  - 按设备比例进行平移、缩放、旋转和横竖构图；
  - 导出设备物理分辨率 JPG；
  - 调后端抖动接口生成六色 4bpp frame；
  - 建立 BoltFox 投屏记录；
  - 通过 BLE 传输并同步 `imgIndex`。
- 关键文件：
  - `utils/media.js`
  - `subpackages/projection/preview/preview.js`
  - `subpackages/projection/preview/preview-page.js`：正式页与独立截图 Demo 共用的编辑/出图内核。
  - `subpackages/projection/preview-demo/preview-demo.js`：仅开发版开放，独立网图数据，不连接或投屏；使用见 `docs/preview-demo.md`。
  - `subpackages/projection/result/result.js`
  - `utils/dithering.js`
  - `utils/device-ble.js`
  - `subpackages/projection/records/records.js`

### 我的相册和设备图片槽位

- 职责：
  - 按电子纸设备分类展示**投屏成功记录**（列表数据源，只取成功）；
  - **不再调用任何「我的图库」接口**（2026-08-17）：再次投屏与删除都只吃这份投屏成功记录，
    页面数据只有 `getDevices`（下拉分类）与 `getProjectionRecords`（网格）两个来源；
  - 使用记录自己的 `imgIndex` 定位设备物理槽位；
  - 单选/多选再次投屏（多选走批量传输链路）、删除设备槽位 + 来源投屏记录；
  - 设备详情的「一键清空」不归本模块，但会清掉本页数据源：端上保持调 `clearUserProductImg`
    （后端文档口径为「一键删除我的图库」），**后端在同一次调用里同步删该设备的投屏记录**
    （2026-08-10 确认）。名字说的是图库、实际影响的是相册的数据源，故清空后相册随之为空。
    一键清空的设备侧（`detail.js confirmClearCopies`）：0x12 删除全部要设备**全删完才回一次**应答，等待预算按张数给
    （每张 2s、6s～180s）；2026-09-21 起**等应答的同时回读 0x01**（5 秒后起、3 秒一拍，`utils/clear-watch.js`），
    掩码清空即按成功收尾并 `deviceBle.cancelPending` 收回那条 0x12——治「设备已刷出默认图、小程序还在转圈」。
    **进入本页/切换设备时查 `getUserProductClearImg` 弹「照片已清空，请重新上传图片」
    的提醒必须保留**（`list.js checkDeviceClearStatus`）——那是用户能感知到「设备被别处清空过」的
    唯一入口，它查的是 UserProduct 侧状态，不属于图库列表链路；
  - 「我的」页卡片上的张数**不再由本模块口径决定**：2026-08-24 起改取用户信息接口的 `imgCount`
    （见第 12 条）。`api.getProjectionSuccessCount` 保留但当前无调用方；
  - 默认选中的设备（`list.js pickDefaultFilter`，2026-08-17 收成三档）：
    保留当前选中 → **连接中的设备** → 第一台
    （连接态按真实 BLE 会话现算 `activeDevice.findConnectedDeviceId`，与投屏管理页同口径。
    原「第一台有照片的设备」随图库列表一起删除：判据取自图库照片，而本页数据源是投屏记录）。
- 关键文件：
  - `subpackages/album/list/list.js`
  - `pages/mine/mine.js`
  - `utils/api.js`
  - `utils/upload-limit.js`
  - `utils/frame-protocol.js`
  - `docs/decisions/image-slot-index.md`
  - `docs/changes/2026-08-04-折叠屏滚动适配与我的相册合并.md`
  - `docs/changes/2026-08-05-我的相册计数与全站折叠屏适配.md`

### OTA / DFU

- 职责：
  - 从设备详情取得升级元数据；
  - 下载或读取本地固件；
  - 校验/拆分 128 字节头和固件 payload；
  - 建立 FF10 OTA 会话并执行握手、数据传输、ACK、最终校验和中止；
  - 支持开发者工具中的本地 dry-run。
- 关键文件：
  - `subpackages/device/ota/ota.js`
  - `utils/ota-ble.js`
  - `subpackages/device/detail/detail.js`

### AI 客户端

- 职责：
  - 会话创建、列表、历史和删除；
  - 流式（SSE）文本/生图/图文对话，含预描述与生成进度；
  - 图片压缩、BoltFox 上传和 URL 传递；
  - 客户端打字机、停止生成、错误本地化；
  - 按登录用户 ID 缓存 AI 服务协议同意状态，并在发送前强制校验；
  - AI 图片下载后复用统一投屏链路。
- 关键文件：
  - `subpackages/ai/chat/chat.js`
  - `subpackages/ai/sessions/sessions.js`
  - `utils/ai-api.js`
  - `utils/ai-service-consent.js`
  - `utils/ai-i18n.js`
  - `utils/media.js`

### 设置和帮助

- 职责：用户资料、语言、操作指南、协议、隐私、退出和注销。
- 关键文件：
  - `subpackages/settings/`
  - `utils/language.js`
  - `utils/rich-html.js`
  - `utils/api.js`

## Data Flow

### 启动与登录

```text
App.onLaunch
  → restoreSession 从 Storage 恢复 token/userInfo/selectedDevice
  → 对当前选中设备做强制固件升级检查

App.onShow
  → deviceBle.reconcileConnections
  → 清理后台挂起后已经失效、但内存仍认为在线的 BLE 会话

登录页手机号授权
  → 再调用一次 wx.login 获取新鲜登录 code
  → api.setWechatAppLogin
  → app.applyWechatSession
  → globalData + Storage 双写
  → 预取设备列表
  → 首页
```

`getPhoneNumber` 回调中的 code 不能代替 `wx.login` code；两者用途不同。

### 绑定与连接设备

```text
位置/蓝牙权限
  → 打开蓝牙适配器
  → 共享扫描
  → 广播短 ID、型号、屏幕类型只筛选候选
  → 连接候选的微信 BLE deviceId
  → 0x01 GET_INFO
  → 读取并严格比较完整 6 字节 Device_ID
      ├─ 匹配：认领会话、写本机直连缓存、绑定/同步后端记录
      └─ 不匹配：断开、清污染缓存、排除候选、继续扫描
```

后续操作先查活动会话，再尝试本机直连缓存，最后才扫描。设备已被本应用连接时通常不广播，无条件重扫会制造“未搜索到设备”的假故障。

### 图片投屏

```text
相机/相册/AI/历史记录
  → 写入 Storage: pendingProjection
  → preview.js 注册页面，preview-page.js 按设备比例非破坏性构图
  → 导出设备物理分辨率 JPG
  → result.js 重新确认目标设备身份并读取 0x01
  → 并行：
      ├─ dithering.js → /Client/Basic/imageDitheringBinDownload → 六色 4bpp frame
      └─ setUserProductUpload → BoltFox 投屏记录 taskId/upirId
  → 校验 frame.length == width × height ÷ 2
  → CRC32 + 按 BLE chunk 预组 0x21 帧
  → 0x20 开始
  → 0x21 数据 / 0x23 累计 ACK / 超时回退重传
  → 0x22 结束和设备校验
  → editUserProductImgRecord 写成功状态和 imgIndex
  → 整单收尾（传完/中途失败/中断）0x24 刷屏一次，切到本批第一张成功写入的槽位
    （总开关 FINAL_REFRESH_ENABLED 默认开启；排查时可经存储键 finalRefreshEnabled 关掉对照）
```

多张投屏会让下一张网络出帧、CRC 和预组包与当前张 BLE 传输重叠。预取只用于性能优化，使用前仍要重新校验设备尺寸、帧长度和 chunk 参数。

**进预览前要先连上（2026-09-21）**：后端设备记录**不带本机 BLE 句柄**（`normalizeDevice` 的 `deviceId` 只取
`bleDeviceId/wxDeviceId/…`，后端不下发），连过才有。官方图库、AI 对话选完设备按「投屏」（2026-11-06 前叫「连接并投屏」）时先
`ensureConnectedForAction`，带着 `applyConnectedIdentity` 后的设备进预览（与「我的相册」「投屏管理」的再次投屏同口径；
原来直接塞后端记录、靠预览页后台预热，预热没连完就报「未连接」）。预览页「开始投屏」若仍无句柄，先等进页面时那次预热
（`_warmup`），还没有就当场连一次（`ensureDeviceHandle`），不再报「请重新绑定后再投屏」。

**下载失败一律中文（2026-09-21）**：`wx.downloadFile` 的 errMsg 统一经 `utils/download-error.js` 转成「XX 下载超时/失败，
请检查网络后重试」（官方图库、AI 对话、结果页取原图、固件包下载）；结果页 `classifyFailureMessage` 另兜住其它
`xxx:fail …` 英文原文。

### 我的相册删除与再次投屏

```text
投屏成功记录（getProjectionRecords + deviceUploadState=1，按 userProductId 分类）
  ← 删除与再次投屏**都只吃这一份数据**，不再关联云端图库（2026-08-17）
  → 删除：只取这条投屏记录自己的 imgIndex
          → 确认设备完整身份和活动连接
          → 读 0x01 的 IMG_MASK 分拨：设备上已无的槽位跳过，仍在的组成 12 字节 IMG_INDEX_MASK 发 0x12
          → 无论设备成功 / 跳过 / 回 0x05·0x07 / 真失败，都继续删来源投屏记录（端上到此为止）
  → 再次投屏：直接用记录自己的 img → 连接该记录所属设备
          → 写 pendingProjection → 走正常预览/投屏链路建**新记录**（多选即批量传输）
          → 结果页：抖动接口出帧 → 读 0x01 取 firstFreeIndex → BLE 发帧 → 记账 imgIndex
```

2026-08-17 起端上不再调 `getUserProductImgList` / `delUserProductImg`（连同 `api.getAlbumPhotos` /
`deleteAlbumPhotos` 一起删除）。原来图库列表只喂两处：再次投屏取「原图」、默认设备规则「第一台有
照片的」。前者的理由（记录 `img` 是设备比例图）自 2026-07-22 `setUserProductUpload` 改传原图起
已失效——记录图与图库图本就是同一次上传的同一张；后者判据与本页数据源不同源，一并去掉。
图库照片的清理归后端。

删除链路不按设备掩码/上传顺序/列表顺序**推算**缺失索引：任一选中项缺少有效 `imgIndex` 时整批
终止，不删除设备或后端记录。

`0x01` 的 `IMG_MASK` 只读来回答「这个槽位现在还有没有图」（2026-08-10 下午加）：多手机共用一台
设备时，另一端删过的那张在本机列表里还在，把它的空槽位一起下发会让固件回 `0x07`、**整批**被打回。
现在空槽位跳过、仍在的照删，`0x05`/`0x07` 也按「设备侧本来就没有」放行，后端记录一律删掉。
掩码读不到时不做过滤，绝不把整批判成「已不在设备上」。

**设备侧与记录侧互不阻断（2026-08-20）**：顺序仍是「先发 0x12 → 再调投屏记录删除接口」，但 Flash
写失败(`0x04`)、传输中断(`0x09`)、断连超时等真失败**不再中止整批**，记录照删；记录接口失败也不回滚
设备。两半的结果合并成一条提示。代价：设备真没删掉时相框上会留一张「相册里看不到、端上也没有它
`imgIndex`」的幽灵图，只能靠一键清空清理（产品已确认接受）。

**唯一例外：设备繁忙 `0x0B`（2026-08-24，协议文档口径）**——只提示「当前电子纸设备繁忙，请稍后重试」
并**整批中止，任何数据都不删**（设备侧没删、后端记录不删、列表不刷新、选中态保留供直接重试）。
繁忙意味着指令被设备**主动拒绝、根本没执行**（规格书 v1.5 §6.6.1，刷屏/写 Flash 的忙窗口约几秒），
重试就能成功，不该像那几类「可能真删了一半」的失败一样先把记录删掉留幽灵图。
判据是 `protocol.isBusyError()`（先认 `resultCode=0x0B`，再兜文案），`0x01` 掩码回读与 `0x12` 应答
两处都拦；用例见 `tests/album-delete-independent.test.js` 第 ⑥/⑥'/⑦ 组。

2026-12-17 更新。删除上传记录请求超时或连接失败时提示结果未确认，灰色空格改为加载失败提示与只读刷新入口。详见[我的上传清空与删除超时提示](docs/changes/2026-12-17-我的上传清空与删除超时提示.md)。

设备操作和云端操作不是事务。设备删除成功、后端删除失败时会产生幽灵记录；设备投屏成功、后端记账失败时会产生孤儿槽位。这是当前已知的一致性风险。

### AI 对话与 AI 图片投屏

```text
进入 AI 页面
  → 按当前用户 ID 检查 BoltStar AI 服务协议缓存
      ├─ 已同意：继续
      └─ 未同意：弹确认框；拒绝后仍可输入，但不能发送
  → 检查绑定设备
  → 每次发送前再次校验协议；未同意则原样保留草稿和待发图片
  → 首次真实发送且已同意协议时才创建会话
  → 可选图片先压缩到约 100KB
  → BoltFox setFileUpload 获取公网 URL
  → BoltStar 流式 /chat（SSE，最多 4 张图片）
  → 用户气泡立即上屏（不等建会话；建会话失败则回滚这条气泡与本地标题）
  → pre_text 预描述先上屏 → progress 里程碑由前端补间成 0→100 连续读数
  → image 排在 progress 90 之后（不是 50%），读数爬到 100 时才把占位盒换成真图 → text 逐条推送
  → 边收边打字机显示文字，预描述、进度、图片和文字都在同一气泡；done 后隐藏进度条

AI 图片投屏
  → 下载远程图片到本地临时文件
  → 写 pendingProjection
  → 进入统一 preview/result 投屏链路
```

AI 侧 `user_id` 取登录用户 `id/userNo/userId` 后加 `boltfox_` 前缀；未登录会退到共享演示 ID。正式业务是否允许未登录 AI：**待确认**。

### OTA / DFU

当前代码流程为：

```text
设备详情/OTA 页面
  → 拉取设备升级元数据并验证版本号、.bin URL
  → 确认目标设备活动会话
  → 下载远程固件或读取本地测试固件
  → 拆分 128 字节包头与 payload，计算 CRC
  → 建立 FF10 OTA 会话
  → START 0xF1
  → DATA 0xF2（当前代码的 v1.5 变体无包序号，按 PRN 等 ACK）
  → APP 发送 END 0xF3
  → 等待设备最终校验结果
```

本地测试包且设备未连接时会自动 dry-run，只验证文件、编码和分包，不写设备。

## Important Design Decisions

1. **稳定设备身份必须是完整 6 字节 ID。**
   - 后端记录主键只标识绑定记录；
   - 广播 6 字节 ID 只用于候选筛选与搜索列表展示（4 字节老格式 2026-10-22 起不再解析）；
   - 微信 BLE `deviceId` 只是当前手机/会话的临时连接句柄；
   - 名称、尺寸和型号不能单独证明物理身份。

2. **微信 BLE 句柄只存本机。**
   - `utils/device-conn-cache.js` 以完整设备 ID 为键保存本机句柄；
   - iOS UUID 和 Android MAC/随机地址不能跨设备、跨电脑或上传后端复用。

3. **设备是单连接模型。**
   - 连接新设备前释放其他会话；
   - 复用已有会话优先于扫描；
   - 建连中 Promise 去重，避免预热连接和正式连接竞态；
   - 建连后服务发现失败必须主动断开，防止设备被无主连接占住且停止广播。

4. **BoltFox 与 BoltStar AI 两个客户端边界分离。**
   - 两者 Base URL、鉴权、响应结构、错误码和重试语义不同；
   - 不应为了“统一”而把 AI 强塞进 `utils/request.js`。
   - 抖动出帧虽已是 BoltFox 接口，但响应为二进制，仍由 `utils/dithering.js` 自发请求，只复用 request 的公共参数与登出逻辑。

5. **当前投屏 frame 来自抖动出帧接口，不来自 `setUserProductUpload` 的历史 `.bin`。**
   - `setUserProductUpload` 只负责建立和保存投屏记录；
   - 再次投屏和失败重投都重新走预览、抖动出帧和正常建记录链路；
   - 不恢复 `imgBle` 直传或 `addUserProductImgRecord` 的历史补记分支。

6. **预览是非破坏性编辑。**
   - 每张图片独立保存平移、缩放、旋转和方向；
   - “开始投屏”时才烘焙输出；
   - 竖向构图按设备字段 `verticalRotation` 顺时针旋转导出，**字段缺失即 `0°`（不旋转）**（2026-08-04 起；此前的“固定 `180°`”口径已废止）；
   - 横向构图必须“横向取景、竖向物理画布导出并按设备 `rotationDegree` 旋转”（缺失时 `270°`），不能直接对调设备宽高；
   - 两个方向各取各的字段、绝不互相兜底；`0` 是合法角度，不能用真假值判空；
   - 未编辑图的中心裁切必须与编辑图转同样的角度，否则同设备上两类图方向不一致。

7. **`imgIndex` 是设备图片的物理身份。**
   - 设备只维护 12 字节图片占用掩码，不知道槽位里是哪张业务图片；
   - `imgIndex=0` 合法，不能用真假值判断；
   - 云端记录与设备槽位一旦失配，设备无法凭内容自动修复。

8. **电量采用缓存优先和平滑刷新。**
   - 最近合法值立即展示；
   - 同一设备 15 秒内复用；
   - 超时后保留旧值并后台刷新；
   - 失败时不写假值，从未成功读取才显示 `--`；
   - 与 `0x01` 设备信息读取的策略不同，后者只做在途去重、不做时间缓存。

9. **AI 使用流式 SSE（2026-08-06 起）。**
   - 服务端只推里程碑（5/15/30/45/50/80/85/90/100），中间读数由前端补间（2026-08-07 起）：只增不减、只补到服务端给的目标值、绝不自己往前跑；
   - 进度文案以 `stage` 为准、数值分档兜底（`progress=5` 有两种 `stage`，光看数值分不开），文案跟随已上屏的读数而非尚未爬到的目标；
   - 老基础库降级到非流式 JSON，功能不缺，只是没有预描述和进度；
   - 聊天、生图和上传不做自动重试，避免重复生成、上传或计费；
   - 欢迎语由前端静态展示，不写入服务端历史；
   - 首次真实消息才创建会话，避免空会话；
   - 大写字段网关响应只有固定 `JWTTokenIsMissing` 签名允许生成用户可见提示，并必须带上动态 `RequestId`；其它 `detail` 仍只写日志。

10. **AI 服务协议同意状态按用户和协议版本隔离。**
    - `utils/ai-service-consent.js` 以原始登录用户 ID 为键、当前协议版本 `2026-07-28-v2` 为版本；
    - 缓存缺失、换账号、退出、注销或登录态失效后必须重新同意；
    - 同意校验必须早于会话创建、草稿清空、图片上传和 AI 请求。

11. **折叠屏/分屏适配走公共方案，不各页自创。**（2026-08-05）
    - 样式在 `styles/fold-adapt.wxss`（已由 `app.wxss` 统一 `@import`），JS 在 `utils/fold-adapt.js`；
    - 两种模式：`disableScroll: true` 的页用「一屏高根容器 `.fold-viewport` + `.fold-scroll` 容器滚动」，
      `disableScroll: false` 的页只要根容器别写死高度；
    - 页面高度**只用 CSS 的 `100vh`**，绝不用 `wx.getWindowInfo().windowHeight`
      （tabBar 页会扣掉已隐藏的原生 tabBar，展开态冷启动快照失真）；
    - `.fold-scroll` 必须 `flex: 1 1 0` + `min-height: 0`，写成 `auto` 会把导航栏一起压扁；
    - 固定底栏、弹层、toast 一律留在滚动区**外**；留在外面**又与滚动区重叠**的可点元素
      （设置类页面那摞 `position: absolute` 贴底按钮）必须显式 `z-index ≥ 2`——
      `.fold-scroll` 是 `z-index: 1` 的透明层，缺省层级的按钮会被它盖住，
      表现为「看得见、点不动」（2026-08-05 退出登录/用户注销的线上故障）；
    - 内容搬进 `.fold-scroll-body` 后**父容器由 flex 变成了普通块级**，两条后果都踩过：
      ① 原先靠根容器的 `align-self / align-items` 做水平居中的块会整体贴左（登录页协议勾选行），
      套壳时逐个检查这类居中，一律改成 `margin: … auto`（块级/flex 下都成立）；
      ② **撑满视口的滚动内容块**（写了 `min-height: 100%` / `min-height: calc(100vh - 导航)`）
      必须自成 BFC（`display: flow-root`）或自带 `padding-top`，否则首个子元素的 `margin-top`
      会**穿透出去**变成该块自己的上外边距、把整块下推同样的距离，滚动内容 = 外边距 + 一屏
      → **内容明明装得下也多出一截滚动条**（登录页 376rpx、更新页 276rpx、首页绑定态 56rpx，
      所有机型都有，与折叠无关）；约束由 `tests/fold-scroll-phantom.test.js` 锁住；
    - 手势编辑页（投屏预览）**不套滚动容器**（滚动与拖拽/缩放抢手势、实测矩形会漂移），
      改为根容器 `height: 100vh`（**必须是确定高度**，`min-height` 时 flex 没有剩余空间可分，
      `flex-shrink` 永不生效）+ 舞台 `flex: 1 1 0; min-height: 0` 吃掉剩余高度，其余块 `flex: 0 0 auto`；
      宽高比媒体查询只用来收紧留白（纯观感，正确性不依赖它）；
      `onResize` 作废实测矩形缓存并**强制**重进编辑态（`enterEdit({ remeasure: true })`）。

12. **「我的」页两张卡片的数字都取用户信息接口。**（2026-08-24 起，接口文档口径）
    - 「我的上传」= `imgCount`，「我的设备」= `productCount`，两个字段由
      `GET /Client/User/getUserInfo` 下发；页面进来只打一次 `getUserProfile()`（即该接口），
      **不再打设备列表与投屏记录接口**；
    - 这是对 2026-08-05「张数改用投屏成功记录条数」的**有意回退**：卡片文案已由「我的相册」
      改成「我的上传」，口径就是用户上传过的张数（含投屏失败/已从设备删掉的），
      与点进去的成功记录列表本来就对不上——别再为了对齐列表把它改回去；
    - `api.getProjectionSuccessCount()` 与 `tests/projection-success-count.test.js` 保留备用，当前无调用方。

13. **CodeGraph 和 Markdown 分工。**
    - CodeGraph 是当前符号、依赖、调用链和影响范围的来源；
    - Markdown 保存设计原因、协议契约、历史、风险和跨端约束；
    - 不能用归档 Markdown 覆盖当前代码事实，也不能用 CodeGraph 取代决策历史。

## Development Rules

1. 分析架构、依赖、调用链或改动影响前，先执行：

   ```powershell
   codegraph status
   codegraph explore "<问题、文件或符号>"
   ```

2. 拉取代码或发生有意义的代码结构变化后执行：

   ```powershell
   codegraph sync
   codegraph status
   ```

3. `.codegraph/` 永远只保留在本机，不提交到 Git。Git 仓库是办公室、家庭和远程环境之间的唯一事实源。

4. 修改设备相关逻辑时必须保持：
   - 完整 6 字节 ID 校验；
   - 单连接约束；
   - 活动会话优先；
   - 建连失败清理；
   - 不把 BLE 临时句柄写成稳定身份。

5. 修改投屏时必须同时验证：
   - 预览方向和物理导出尺寸；
   - seekink `type`、`BWRYGB` 和抖动模式；
   - frame 长度；
   - CRC、MTU/chunk、窗口 ACK 和重传；
   - `imgIndex=0`；
   - 设备成功与云端记账失败的分支。

6. 修改 OTA 前必须先拿当前固件规范与 `utils/ota-ble.js` 对齐，不能只照现有 `docs/protocols/ota-dfu.md` 改代码。

7. 修改 API 字段时同时检查：
   - `utils/api.js` 入参/出参归一化；
   - `utils/request.js` header 与 query；
   - 页面使用字段；
   - `docs/reference/client-api-matrix.md`；
   - BoltFox Swagger 或后端确认结果。

8. 网络请求语义：
   - BoltFox 普通请求会对网络失败自动重试，包括非幂等请求；
   - 文件上传、AI 聊天和生图不自动重试；
   - 新增有副作用的 POST 前应判断自动重试是否可能造成重复操作。

9. 修改 AI 发送链路时必须保留按用户的协议校验；退出、注销和登录态失效必须在清空
   `userInfo` 前删除当前用户的同意缓存。

10. 页面是否可达以 `app.json` 为准，不要因为目录存在就认为功能已上线。

11. 重要架构、协议、API、安全、性能或一致性变化应更新 `docs/` 中对应长期主文档，并按需新增 `docs/changes/YYYY-MM-DD-topic.md`。

12. 验证顺序：
    - 运行相关 Node 测试和语法/静态检查；
    - BLE、投屏、后台切换、权限、OTA 必须做真机测试；
    - 设备身份至少用两台同型号设备做防串台验证；
    - iOS、Android，以及已知存在特殊后台 BLE 行为的平台分别验证。

## Known Risks

### 高风险代码区域

- `utils/device-ble.js`：连接生命周期、全局 Notify、同命令 pending、MTU、图传窗口和重传集中在一个大模块中。
- `utils/active-device.js`：后端设备记录、完整 ID、广播候选、活动会话和直连缓存交汇处，任何宽松匹配都可能串台。
- `subpackages/projection/preview/preview-page.js`：手势状态、按张快照、离屏导出和横向旋转耦合；尺寸“看起来相同”仍可能导致设备花屏。圆形只禁用横竖向选择，不改出图矩阵或旋转角。
- `subpackages/projection/result/result.js`：网络、图片处理、BLE、进度和异步记账并行，竞态和部分成功分支多。
- `utils/ota-ble.js`：不可逆硬件操作，协议版本、尾包、ACK 时序和断连处理都需要真机确认。
- `subpackages/ai/chat/chat.js`：会话栈、消息、图片、录音、打字机和中止逻辑集中，页面栈变化容易引入状态错乱。
- `utils/request.js`：所有 BoltFox 请求共享，修改错误处理、登录过期或重试会影响整个应用。
- `subpackages/device/debug/debug.js`：硬件调参和内部入口很多，调试参数可能通过 Storage 影响真实投屏。

### 数据一致性风险

- 设备删除成功、后端删除失败会留下幽灵记录，后续槽位复用可能误删新图。
- BLE 投屏成功、后端成功状态或 `imgIndex` 记账失败会留下设备孤儿图片。
- 图传失败后的回滚也可能因断连失败，只能靠一键清空兜底。
- 后端仍需确认同一设备下 `imgIndex` 的唯一性覆盖规则。

### OTA 代码与文档不一致

当前源码与 `docs/protocols/ota-dfu.md` 存在明确差异：

- 源码 `MIN_FW_SIZE = 0x30000`，并注明 v1.5 从旧值 `0x3000` 更正；文档仍写 `0x3000`。
- 源码的 v1.5 DATA 帧不含两字节包序号；文档仍描述 `PKT_INDEX`。
- 源码由 APP 发送 END `0xF3`；文档写成仅设备返回 `0xF3`。

处理原则：以当前固件规范和真机行为确认后，再决定更新代码还是文档。未经确认不要任选一边“修正”另一边。

### 当前可见的配置/资源问题

- `project.config.json` 和 `subpackages/device/ota/ota.js` 引用了
  `docs/BR1601A02_260609_r8122_5139_5D89_V100_OTA.bin`，但该文件当前不存在。
- BoltStar API v1.0.4 本地参考文档尾部有上游文本截断，安全部分不能从旧版本猜补。
- AI 生成图片 URL 有有效期，历史图片能否长期下载或再次投屏不能保证。
- AI 小程序入口已开放；支付/Token 后端接口与官方图库仍未接入。
- `WechatSI` 插件是否已在小程序后台获批：**待确认**。
- 抖动出帧后端接口（2026-10-23 迁入）的 `type` 按原定义取值不变：0=5.8寸大设备、1=3.7寸小设备（480×720 传 1，其余 0），是出帧策略不是旋转角；后端 Swagger 当时描述成屏幕旋转，用户确认由后端对齐。后端上线后的真机出帧：**待确认**。
- 2026-10-28（`main-wifi`）起 `type` 改取后台产品配置的屏幕方向 `screenType`（0=竖屏、1=横屏）原样传，`api.resolveScreenType` 取（productId 查产品列表 → `getProductByDevice`），蓝牙版出帧、WiFi `play`、轮播投第一张三处同口径；产品没配 / 查不到才按上面的分辨率口径回退。设备对象上同名的 `screenType` 是固件 / 广播型号字节，不能拿来当 `type`。见 `docs/changes/2026-10-28-投屏type改取产品屏幕方向.md`。
- 微信后台 request/upload/download 合法域名、插件权限和隐私配置是否与当前代码一致：**待确认**。
- OTA 是否需要显式最低电量门槛：当前页面会读取并展示电量，但未发现阻断升级的阈值判断，产品/固件要求：**待确认**。
- OTA 最终结果帧布局、重复尾包容忍、不同手机 MTU/Notify/断连行为：仍需真机确认。

### 测试覆盖风险

当前自动测试只覆盖设备 ID、活动会话身份和电量缓存。以下区域没有发现对应自动测试：

- HTTP 响应归一化、登录过期和网络重试；
- 图片预览手势与横向导出；
- 抖动出帧和 frame 长度；
- BLE 图传 ACK/重传；
- 图库设备/云端部分成功；
- OTA 组帧和状态机；
- AI 会话与页面栈。

## Documentation Map

- [`docs/README.md`](docs/README.md)
  - 项目知识地图、文档状态规则、CodeGraph/Markdown 分工和维护流程。
- `docs/architecture/`
  - 当前长期架构知识；
  - 设备身份与连接、图片投屏、照片编辑、AI 客户端。
- `docs/decisions/`
  - 已做出的长期设计选择及其原因；
  - 当前包括 `imgIndex` 和电量缓存策略。
- `docs/protocols/`
  - 外部硬件协议的长期说明；
  - OTA 文档当前与代码有差异，使用前必须核对。
- `docs/reference/`
  - BoltFox 客户端接口矩阵和 BoltStar AI API 版本入口。
- `docs/changes/`
  - 某一日期的重要需求、实现和阶段结果；
  - 用于理解演进，不自动覆盖当前架构文档。
- `docs/archive/`
  - 被取代的设计、排障、性能实验、进度、审查和交接快照；
  - 只能回答历史问题，不能作为当前实现权威来源。
- `AGENTS.md`
  - 根目录 AI 工作规则、跨环境 Git/CodeGraph 约束。
- `AI_CONTEXT.md`
  - 当前项目的快速全景入口；应保持短于所有专题文档之和，并链接而不是复制全部历史。

## AI Working Notes

1. 开始任务时先读 `AGENTS.md`、本文件和 `docs/README.md`，再按领域打开唯一的 current 主文档。
2. 对代码结构和调用链使用 CodeGraph，不手工从文件名猜调用关系。
3. CodeGraph 不索引 JSON/WXML/WXSS/Markdown 时，再直接读取对应配置和文档。
4. 遇到文档与代码冲突时：
   - 记录冲突；
   - 查当前外部契约或真机结果；
   - 不静默把“代码现状”写成“已批准产品规则”。
5. 不要恢复已删除的历史链路：
   - 后端 `.bin` / `imgBle` 直传；
   - 用广播短 ID、设备名或 BLE 句柄认领物理设备；
   - 把 `imgIndex=0` 当空值；
   - 在 release 使用 Mock。
6. 不要把 `selectedDevice.connected` 当作真实连接证明；使用 `active-device` 和活动会话核验。
7. `device-info` 的 `0x01` 与 `battery` 的 `0x04` 缓存策略不同，不要合并成同一种 TTL。
8. AI 图片压缩与投屏图片缩放目标不同：
   - AI 压到目标字节数以减少上传；
   - 投屏缩到设备物理分辨率以保画质和帧布局。
9. BLE/OTA 错误应保留具体来源：
   - 我方后端接口错误通常带“接口-”（request.js 统一加）；
   - AI（BoltStar，独立域名）错误带“接口(AI)-”（`utils/ai-i18n.js`）；
   - “接口(第三方)-”前缀目前无调用方（抖动出帧 2026-10-23 已迁到我方后端，改带“接口-”），各处放行判断保留；
   - 抖动出帧网络失败对用户显示“接口-网络超时，图片转化失败，请重新尝试”，业务报错显示后端 retMsg，
     微信原文只进日志与 `error.raw`，不要再把英文 errMsg 丢到失败页；
   - 设备/BLE 错误通常带“设备-”；
   - 新增来源前缀时，`toast.js` / `device-ble.js` / `ota-ble.js` / `ai-i18n.js` / `device/detail`
     里“已带前缀就不再叠加”的判断要一起放行，否则会被再叠一层“小程序-”；
   - 不要把具体权限、扫描、身份或协议错误统一吞成模糊提示。
10. 仓库可能在不同电脑和远程环境修改。不要依赖未提交的本机缓存、BLE 句柄、CodeGraph 数据库或小程序开发工具私有状态。
11. 本文中的“待确认”不得被后续 AI 自动补全为事实；需要代码、官方接口/协议或真机证据后才能改为确认。
