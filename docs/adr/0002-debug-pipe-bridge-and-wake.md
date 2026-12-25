# ADR-0002 调试管道桥接、默认 target 的过滤 / 决胜规则与 wake

- 状态：**已采纳**（2026-12-23 – 2026-12-24，随 Figma 126.13.7 的接入落地并真机验证）
- 日期：2026-12-23
- 影响范围：`scripts/pipedaemon.mjs`（新）、`scripts/lifecycle.mjs`（launch / stop / 就绪判定）、`scripts/cdp.mjs`（target 选择、带超时的求值、握手超时）、`scripts/cdpa.mjs`（`wake` 命令、默认 target 规则）、`scripts/validate.mjs`、pattern 的 frontmatter 字段（`transport` / `default_target_filter` / `target_tiebreak`）
- 前置：[ADR-0001](0001-routing-proxy-vs-direct.md)（桌面 app 直连 + 名称路由）

## 背景：三件在真机上撞到的事

1. **有的 app 不开调试端口。** Figma 126.1.2 起把 `--remote-debugging-port` 静默丢弃：进程正常起来、日志里没有任何提示、端口永远不通。它认的只有 `--remote-debugging-pipe`——经进程启动时继承的 fd 3（读）/ fd 4（写）通信，消息是 `JSON + '\0'`，app 自己不监听任何端口。这意味着必须由「父进程」启动它，并有一个常驻进程一直持有管道。
2. **壳窗口 + 多个内容视图的 app，光看 target 元数据选不出「默认那个」。** Figma 的首页视图、文件标签、弹出窗口、预加载页都是 `www.figma.com` 下的 page，title / url 随导航变；打开文件后首页视图和文件标签连视口都一样大（都是 1400×862）；`Browser.getWindowForTarget` 在 Electron 里不可用。原有的规则是「歧义就报错」，对这种 app 等于永远报错。
3. **窗口被挡住时页面不推进。** macOS 上窗口被别的窗口完全挡住后，所有页面的 `document.visibilityState` 都是 hidden、`requestAnimationFrame` 不触发。Figma 的文件编辑器因此永远停在「Loading」，首页搜索一直是骨架屏。当时的约束是：用户正在用这台 Mac，不能 activate、不能抢焦点。

## 方案对比（第 1 件）

| 方案 | 做法 | 结论 |
|---|---|---|
| A 放弃 / 降级到坐标点击 | 这个 app 标为不适用 | 否：管道明明可用，而且这是「一切 Chromium 内核软件」的目标客户 |
| B 改 app 二进制 / 补丁放行端口开关 | 改签名、动 asar | 否：破坏 app 完整性、升级即失效、触碰用户设备上的软件边界 |
| C **调试管道桥接** | 常驻进程 spawn app 并带 `--remote-debugging-pipe`，持有管道；同时在 `127.0.0.1:<注册端口>` 上模拟 DevTools 端点 | **采纳**：cdp 其余部分零改动，安全面与调试端口等价 |
| D 给 app 写插件当桥 | 走插件 API | 否：要用户装插件、插件能力面与 CDP 不同，且并非每个 app 都有插件机制 |

## 决定一：`transport: pipe` 与桥接进程

- pattern 声明 `transport: pipe`。`cdpa.mjs launch <app>` 不再 `open` / 直接 spawn，而是起一个自成一组的常驻进程 `scripts/pipedaemon.mjs`（ppid 归 1，终端关了也不带走 app），由它直接 spawn 可执行文件，stdio 多出两条管道。
- 桥接在注册端口上模拟 DevTools 端点：`GET /json/version`、`GET /json/list`（来自 `Target.getTargets`，补上 `webSocketDebuggerUrl`）、`/devtools/page/<id>`（`Target.attachToTarget {flatten:true}` + 按 sessionId 转发）、`/devtools/browser/<id>`。WebSocket 服务端是 Node 标准库手写的（零依赖铁律）。cdp.mjs / resolve / doctor 完全不知道背后是管道。
- 会话里记 `transport: pipe`，pid 是桥接进程（app 是它的子进程）。stop 结束桥接进程：它先经管道发 `Browser.close` 请 app 自己退出，等不到再 SIGTERM / SIGKILL。**不要手杀桥接进程**——管道一断 app 可能跟着退出。（2026-12-25 起 `stop` 改名 `detach` 且纯解绑：桥接进程与 app 都常驻，见 CHANGELOG。）
- 边界：管道只能在启动时继承，所以这类 app **只能 launch、不能 attach**（运行中的实例没有调试通道）；`transport: pipe` 不能与 `attach_only` 同写（validate 拒绝）。安全面：桥接只听 loopback，会话期间本机任意进程同样能经它完全控制 app——与调试端口等价，见 [security-notes](../security-notes.md)。
- 安全面实现细节：Host 头只认本机（防 DNS rebinding）；单条消息上限 64MB；找不到 target 时按 DevTools 的惯例回 1008 关闭码。

## 决定二：默认 target 的两条可选规则

原则：**默认行为不变**——没声明规则时，「匹配到多个就报歧义并列出候选」照旧（小米云服务那种同名 webview 的场景必须继续报错）。

- `default_target_filter`：JS 表达式，在匹配 `default_target` 的每个 target 里求值，只有严格为 `true` 的才能成为默认 target。Figma 写 `!!document.querySelector('[data-testid=file-browser-desktop-header]')`（首页视图独有的元素）。一个都不满足时报「默认 target 选不出来」（默认视图还没加载出来或已关），不落到别的窗口。只对省略 `--target` 生效，显式 `--target` 不过滤（调用方的明确选择）。launch 的就绪判定也用它：默认视图真加载出来才算就绪。
- `target_tiebreak: viewport`：过滤之后仍是多个时，逐个量视口面积（`innerWidth × innerHeight`），取最大的可见 page；都不可见或一样大仍然报歧义。Figma 两个都声明（过滤器认首页视图，决胜规则兜底）。
- 为什么不用别的标记：`document.visibilityState` 不行——被遮挡的窗口里连首页视图都是 hidden；openerId / browserContextId 各视图相同；title / url 随导航变。

## 决定三：`wake` 命令

`cdpa.mjs wake [--wait-until <js>] [--timeout <ms>] [--hold <ms>] [-o <路径>]`：连上 target，发 `Emulation.setFocusEmulationEnabled({enabled:true})` 与 `Page.setWebLifecycleState({state:'active'})`，让页面按可见、聚焦运行；保持连接直到条件满足（每 250ms 求值，默认上限 20 秒，超时 exit 1 并打印最后一次取值），再按 `--hold` 多保持一会儿，可选在同一会话里截图。

- 为什么是这两个调用：实测只发 `setWebLifecycleState` 页面仍是 hidden、rAF 不触发；只发焦点模拟页面立刻 visible、rAF 恢复但编辑器 12 秒没加载完；两个都发后 4 秒加载完成。有没有时间上的混杂没有区分——按「两个都发」定。
- 为什么不用别的办法：activate 窗口会抢用户焦点（用户正在用这台 Mac），否决；只用 `Page.captureScreenshot` 强制出帧不足以推进加载，否决。
- 边界：这个「可见」只在 DevTools 会话挂着时有效，断开后页面回到 hidden；已经加载完的页面不回退。所以 wake 是「保持一段时间」的命令，不是一个开关——需要页面继续推进的后续命令要么放在 `--hold` 的窗口里并行跑，要么对同一个 target 另开一次 wake。
- 不碰系统窗口、不发系统输入；浏览器后端不支持（web-access 的 HTTP API 没有这两个调用）。

## 顺带修掉的隐患

- `Cdp.send` 没有超时，而实测 Figma 有一个 **Runtime.evaluate 永不返回** 的 target。cdpa 自己选 target 时的探测（过滤器 / 量视口）现在都带 1.5 秒上限，超时即关连接、按「不通过 / 不可见」处理；`Cdp.connect` 增加了握手超时与「握手前被关闭」的 reject（以前这两种情况会让调用方永远等）。

## 改选条件

- 出现只认管道、但又必须 attach 运行中实例的需求 → 需要另一种通道（如厂商 API），不在本方案内扩展。
- 某个 app 在焦点模拟 + lifecycle active 下仍不推进 → 先查它是否依赖真实的系统级可见性（`Page.setWebLifecycleState` 之外还有 `Emulation.setFocusEmulationEnabled` 之外的手段吗），查不到就如实记录为不支持。
- 默认 target 需要比「表达式为真」「视口最大」更复杂的规则时再加第三种，不预先设计。
