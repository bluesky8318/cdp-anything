---
app: micloud
binary:
  darwin: [/Applications/小米云服务.app/Contents/MacOS/小米云服务]
data_dir:
  darwin: ~/Library/Application Support/MiCloud
port: 9338
default_target: 小米云服务
verified_app_version: 3.0.2
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「小米云服务」，url 路径以 /entries/index.html 结尾（default_target 指它）；左侧导航 9 项：云相册 / 云输入 / 云盘 / 笔记 / 短信/通话 / 通讯录 / 录音 / 查找设备 / 设置
  各功能模块各是一个 type=webview 的 target，点导航才创建，切走后一部分会被销毁（实测云盘、录音留着，云输入 / 笔记 / 短信 / 通讯录 / 查找设备切走后消失）；title 依次是 云输入 / 小米云盘 / 笔记 / 短信 / 通讯录 / 录音 / 查找设备，url 为 i.mi.com 的远程网页（云盘 https://i.mi.com/drive/h5，录音 https://i.mi.com/record）
  云相册 = webview，title「Xiaomi Cloud」，url 路径以 /entries/gallery.html 结尾、hash 形如 #/photos；内容是 i.mi.com 的远程网页，直接挂在这个 target 上（实测 iframe 数为 0）
  设置 = webview，title 也是「Xiaomi Cloud」，url 路径以 /entries/settings.html 结尾——与云相册同名，按 title 取 target 会报歧义，云相册一律 --target entries/gallery.html
---

## 平台特征

- 启动方式：带启动参数冷启动——`cdpa.mjs launch micloud`（执行前确认；会先完全退出正在运行的小米云服务）。在 Electron 类 agent 的内嵌终端里手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`，否则 app 会以 Node 模式启动后立刻退出。
- 调试口：注册端口 9338；/json/version 的 Browser 为 Chrome/108.0.5359.215（Electron 22.3.26）。app 代码里没有调试开关黑名单，启动参数直接生效；没有发现专用的环境变量开关。
- 首次 `launch` 后调试端口不到 1 秒就通，但主窗口的 title 要再等约 3 秒才出现——`launch` 内部会等 default_target 出现（最多 10 秒），之后立刻 `doctor` 即可。
- 形态：主窗口是本地壳（左侧导航 + 若干 `<webview>`），每个功能模块是一个 webview，内容都是 i.mi.com 的远程网页；模块页不在主窗口的 frame 树里，要单独 `--target`。
- 云相册页是 Vue 应用：`.gallery-app > .default-page`，tab 用 ant-design（`.ant-tabs-tabpane`），控件是 MIUI 风格类名（`miui-checkbox-*`）。**四个 tab 的面板常驻挂载**，只有一个是 `.ant-tabs-tabpane-active`——照片 / 视频 tab 的选择器必须限定在 `.ant-tabs-tabpane-active` 内，否则统计会把各 tab 加在一起。
- 滚动：相册页里滚动的是 `.photo-view-list` 这个容器（实测内容高约 96 万像素），document 自己不滚——`cdpa.mjs scroll` 打印成功但位置不变，要滚动用 eval。
- 敏感度：云相册 / 短信 / 通讯录 / 录音都是个人数据。本 pattern 只收录只读与视图状态类操作；下载、删除、创建相册、导入、重命名一律不写。
- 同一台机器上的「小米互联服务」（超级小爱的桌面端）在打包版里明确拒绝调试参数，走不了 CDP——云相册只能走小米云服务。

真机验证记录：2026-12-23，macOS，小米云服务 3.0.2（Electron 22.3.26）—— 带参数冷启动 → 端口 9338 在线 → targets 核对（1 个 page + webview）→ doctor 通过。

动词核对（同日同版本）：targets / eval（主窗口与 webview）/ click（CSS 与 text=）/ clickAt（CSS 与 text=）/ key Escape / session / use；scroll 核对为对相册页无效（见「没有对应动词的事」）；screenshot 没有核对（截图内容是用户私人照片）。验证中动过的视图状态（tab、滚动位置、选中、预览、导航）都已还原。

共同前提：先 cdpa.mjs use micloud；之后省略 --target 的命令都作用于主窗口（pattern 的 default_target）。操作云相册的命令一律加 `--target entries/gallery.html`（不要用 title「Xiaomi Cloud」，设置页与它同名）。下文 <cdpa> 代指 node scripts/cdpa.mjs，`<相册>` 代指 `--target entries/gallery.html`。

## 语义操作

### 确认小米云服务在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（N，其中 page 1）：」，主窗口那一行以 ★ 开头；打开着云相册时有 `[webview] Xiaomi Cloud` 一行。离线 → exit 1，stderr 打印「✗ 「micloud」离线（注册端口 9338 无响应）。下一步：cdpa.mjs launch micloud（执行前会确认）。」。
- 边界：webview 的 target id 每次启动都变，不要写死 id；webview 的数量随用户点过哪些模块而变。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 切换功能模块（主窗口导航）
- 步骤：<cdpa> click text=<模块名>（模块名如 云相册 / 云盘 / 笔记；导航项是 `span.nav-name`，JS 点击即可）。
- 验证：<cdpa> eval '[...document.querySelectorAll(".nav .item.selected .nav-name, .nav-others .item.selected .nav-name")].map((n) => n.textContent.trim())' 得到 `["<模块名>"]`（实测 1 秒内落定）。
- 边界：切到设置后再按 title「Xiaomi Cloud」取云相册会报歧义（两个 webview 同名）——用 `--target entries/gallery.html`。切回云相册后设置 webview 会被销毁。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 切换云相册的 tab
- 步骤：<cdpa> clickAt '.toolbar .tabs .tab:nth-child(<n>)' <相册>，n = 1 照片 / 2 相册 / 3 视频 / 4 最近删除；或 <cdpa> click 'text=<tab 名>' <相册>。
- 验证：<cdpa> eval 'location.hash' <相册> 为 `#/photos` / `#/album` / `#/videos` / `#/trash` 之一，且 `document.querySelector('.toolbar .tabs .tab.active').textContent` 等于 tab 名（实测 1 秒内落定）。
- 边界：`.toolbar` 在面板外，不要加 `.ant-tabs-tabpane-active` 前缀。tab 名可能与页面里其它文案重名，text= 取第一个可见的——拿不准就用 nth-child。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 读取每月照片数（只读）
- 步骤：先切到照片 tab，再 <cdpa> eval '<表达式>' <相册>，表达式：
  ```js
  [...document.querySelectorAll('.ant-tabs-tabpane-active .month-bar')].map((b) => ({ month: b.dataset.month, title: b.querySelector('.month-title').textContent.replace(/\u00a0|\s+/g, ' ').trim() }))
  ```
- 验证：每项形如 `{ month: '202612', title: '2026年12月 56 项' }，month 是 6 位 YYYYMM。实测返回 185 项（2026-12 到 2002-12），每项 title 都非空。
- 边界：月份条全部常驻 DOM（含还没渲染照片的月份），所以不用滚动就能读全；视频 tab 的面板同构，切过去读到的就是视频的月统计。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 读取某月的照片清单（只读）
- 步骤：先定位到该月（见下一条），等 1 秒让懒加载完成，再 <cdpa> eval '<表达式>' <相册>，表达式：
  ```js
  [...document.querySelectorAll('.ant-tabs-tabpane-active .day-wrapper')].filter((d) => d.querySelector('.day-bar')).map((d) => ({ day: d.querySelector('.day-bar').textContent.replace(/\s+/g, ' ').trim(), photos: [...d.querySelectorAll('.photo-item')].map((p) => p.dataset.id), unloaded: d.querySelectorAll('.unloaded').length })).filter((d) => d.photos.length + d.unloaded > 0)
  ```
- 验证：每项的 day 形如「12月23日周三」；photos 是照片 id（`.photo-item` 的 data-id），预览路由 `#/album/0/photo/<id>` 用的就是它。
- 边界：照片是懒加载的——没滚到的月份只有 `.unloaded` 占位（unloaded > 0、photos 为空），定位后等 1 秒才渲染成 `.photo-item`。全部日条有数千个（实测 3639），输出要先过滤再打印。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 定位到某个月
- 步骤：<cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .month-bar[data-month=\"<YYYYMM>\"]").scrollIntoView({ block: "start" }), 1' <相册>。
- 验证：<cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .top-bar .month-title").textContent.replace(/\s+/g, " ")' <相册> 以「<YYYY>年<M>月」开头，且 `.photo-view-list` 的 scrollTop > 0（实测定位 202412 后 top-bar 为「2024年12月 207 项」）。
- 回顶部：<cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .photo-view-list").scrollTop = 0, 1' <相册> → top-bar 回到当前月。
- 边界：右侧时间轴的 `.timeline .item-month` 用 JS `.click()` 不动（实测 scrollTop 不变）。`clickAt` 到月份条能把它带进视口（实测 scrollTop 变成 4474），但它是居中对齐，top-bar 仍显示上一个月——要 top-bar 跟着变就用上面的 scrollIntoView。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 读取相册清单（只读）
- 步骤：先切到相册 tab，再 <cdpa> eval '<表达式>' <相册>，表达式：
  ```js
  [...document.querySelectorAll('.ant-tabs-tabpane-active .albums-container a')].map((a) => ({ href: a.getAttribute('href'), name: (a.querySelector('.album-name')?.textContent ?? a.querySelector('.album-name-input')?.value ?? '').trim(), count: a.querySelector('.album-media-count')?.textContent.trim() }))
  ```
- 验证：每项的 href / name / count 非空；href 形如 `#/album/<id>`（系统相册：相机 `#/album/1`、截屏 `#/album/2`、私密 `#/album/1000`；「所有视频」指向 `#/videos`；他人分享的是 `#/album/share/…`）。实测 54 项，分「我的相册」与「他人的分享」两节。
- 边界：系统相册的名字在 `p.album-name`，用户自建相册的名字在 `input.album-name-input` 的 value 里（它是个可编辑输入框）——两处都要读。相册名是用户私人信息，不要写进日志。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 进入相册 / 返回
- 步骤：进入 <cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .albums-container a[href=\"#/album/1\"]").click(), 1' <相册>；返回 <cdpa> eval 'history.back(), 1' <相册>。
- 验证：进入后 hash 为 `#/album/<id>`，`.gallery-app > .album-photo-view` 出现，其 `.toolbar-title` 等于相册名，内部的 `.photo-view` 与照片 tab 同构；返回后 hash 为 `#/album`、相册项数量恢复（实测 54）。
- 边界：相册详情没有返回按钮，只能 history.back()（或改 hash）。没有验证从相册详情打开预览。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 选中 / 取消选中一张照片
- 步骤：<cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .photo-item .photo-item-check input").click(), 1' <相册>（再执行一次即取消）。
- 验证：选中后该 `.photo-item` 带 `selected` 类、`.top-bar` 出现「已选择1项」、`.toolbar .btn-group` 里 添加到 / 下载 / 删除 去掉 `disabled`、导入 变成 `disabled`；取消后全部还原。
- 边界：改完记得取消。「全部选择」（`span.cancel-select`，文案「全部选择」）用 JS `.click()` 不动，没有验证。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 打开预览 / 看详情 / 关闭
- 步骤：
  1. 打开 <cdpa> eval 'document.querySelector(".ant-tabs-tabpane-active .photo-item .photo-item-img").click(), 1' <相册>
  2. 详情 <cdpa> eval 'document.querySelector(".image-viewer .toolbar .btn.info").click(), 1' <相册>；读 <cdpa> eval '[...document.querySelectorAll(".image-viewer .detail .content > div")].map((d) => [d.querySelector(".title")?.textContent.trim(), d.querySelector(".value")?.textContent.trim()])' <相册>
  3. 关详情 <cdpa> eval 'document.querySelector(".image-viewer .detail .mask").click(), 1' <相册>
  4. 关预览 <cdpa> key Escape <相册>
- 验证：打开后 hash 为 `#/album/0/photo/<id>`，`.gallery-app > .image-viewer` 出现，`.toolbar-title` 是拍摄时间（形如「2026年12月23日 12:22」）；详情四行依次是 名称 / 拍摄时间 / 尺寸（形如「2514 × 1884px」）/ 文件大小（形如「907.96K」）；Escape 后 hash 回到 `#/photos`、`.image-viewer` 消失。
- 边界：详情浮层在 `.image-viewer` 里（`.detail > .mask + .content`）。文件名是相机生成的，也可能包含用户信息，按个人信息对待。
- 发现：2026-12-23 @ 小米云服务 3.0.2。

### 没有对应动词的事
- scroll：对相册页无效——打印「✓ 已滚动 N」但 `.photo-view-list` 的 scrollTop 和 window.scrollY 都不变（滚动容器是 `.photo-view-list`）；用 eval 执行 `el.scrollTo(0, y)` 或 scrollIntoView。clickAt 定位时自带 scrollIntoView。
- 下载 / 添加到 / 删除 / 创建相册 / 导入 / 传输列表 / 重命名：会写盘或破坏性，没有验证，也不建议自动化。
- 云盘 / 笔记 / 短信 / 通讯录 / 录音 / 查找设备：只核对了导航与 target title / url，没有核对页面结构。

## 检查点

### main-window-alive
```check
eval: document.title
expect: "小米云服务"
```

### nav-present
```check
eval: document.querySelectorAll('span.nav-name').length
expect: 9
```

### webviews-mounted
```check
eval: [...document.querySelectorAll('webview')].length >= 3
expect: true
```

检查点都在主窗口（default_target）上执行。webviews-mounted 失败 = 主窗口里的 webview 元素不足 3 个（实测冷启动后就有 3 个），app 可能停在了登录页或启动失败——先看截图再重试。

## 已知陷阱

- 设置页与云相册两个 webview 的 title 都是「Xiaomi Cloud」：按 title 取 target 会报「有歧义」并列出两个候选，云相册一律 `--target entries/gallery.html`。（发现：2026-12-23 @ 小米云服务 3.0.2）
- 四个 tab 的面板常驻挂载，选择器不带 `.ant-tabs-tabpane-active` 会跨 tab 统计。（发现：2026-12-23 @ 小米云服务 3.0.2）
- 照片懒加载：没滚到的月份只有 `.unloaded` 占位，定位后等约 1 秒才出现 `.photo-item`。（发现：2026-12-23 @ 小米云服务 3.0.2）
- 用户自建相册的名字在 `input.album-name-input` 里，`p.album-name` 是空的；这个 input 可编辑，`type` 命令落在它上面会改相册名。（发现：2026-12-23 @ 小米云服务 3.0.2）
- 时间轴的月份点与「全部选择」用 JS `.click()` 不动，别拿 exit 0 当成功。（发现：2026-12-23 @ 小米云服务 3.0.2）
- `cdpa.mjs scroll` 对相册页无效（滚动容器是 `.photo-view-list`）。（发现：2026-12-23 @ 小米云服务 3.0.2）
