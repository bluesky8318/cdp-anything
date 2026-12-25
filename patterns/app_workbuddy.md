---
app: workbuddy
binary:
  darwin: [/Applications/WorkBuddy.app/Contents/MacOS/Electron]
data_dir:
  darwin: ~/Library/Application Support/WorkBuddy
  win: %APPDATA%/WorkBuddy
port: 9334
default_target: WorkBuddy
launch_env:
  NODE_ENV: development
verified_app_version: 5.14.0
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「WorkBuddy」，url 路径以 app.asar/renderer/index.html 结尾；query 里带 wbSeedToken（登录态相关的密钥；5.13.2 上还见过 accountSnapshot 账号快照）——wbSeedToken 每次启动都变，不要落日志、不要拿完整 url 当匹配键（default_target 用 title）
  设置窗口 = 第 2 个 page，title 同样是「WorkBuddy」，url 多出 windowAppId=settings&windowKind=settings、不带 wbSeedToken——设置开着时按 title 找会报歧义：主窗口用 --target wbSeedToken（只看参数名，不含值），设置窗口用 --target windowKind=settings
  主进程之外还有一个 Node 模式子进程（同一个可执行文件），不是 target
---

## 平台特征

- **调试口怎么开，分版本**：5.13.2 带参数就能开。5.14.0（构建 05a94a38，2026-12-22）起打包版在主进程启动早期把命令行上的 remote-debugging-port / remote-debugging-pipe / remote-allow-origins / inspect 等开关全剥掉，启动日志里不留任何提示（读 asar 的 `main/index.js` → `applyCliCommandLineSwitches` 确认：只有 `NODE_ENV=development` 下不剥）。所以本文件声明了 `launch_env: NODE_ENV=development`，`cdpa.mjs launch workbuddy` 在确认文案里点名后注入它。2026-12-24 实测 @ 5.14.0：带 launch_env 的 launch 成功（成功行「✓ 已启动「workbuddy」（pid=…，端口 9334，已注入 NODE_ENV（pattern 的 launch_env））」，会话里带 `launch_env`，`via: open`；/json/version 的 User-Agent 为 `… WorkBuddy/5.14.0 Chrome/138.0.7204.251 Electron/37.10.3 …`）；pattern 里没有 launch_env 时 launch 必然失败（20 秒后报「启动后调试端口 9334 没有就绪：20000ms 内无响应」，同日实测）。开发态的代价（同日同版本实测）：① **另一套登录态**——asar 里 `getWorkbuddyAuthenticationConfiguration` 在 `NODE_ENV=development` 时给 authentication.id 加 `-dev` 后缀，调试实例第一次起来停在登录页（整页只有「登录」「网络代理」两个按钮，没有输入框；启动日志里 feature-flags 接口 401），要用户在这个实例里登录一次——JS 点击「登录」后页面变「登录中…」并出现「复制登录链接」「重新发起登录」，授权在浏览器里完成（页面原文「没有自动打开浏览器？ 复制登录链接，用浏览器手动打开完成登录」）；② 右上角多一块开发态性能浮层，文案混在 `document.body.innerText` 末尾（形如「CPU: 0.00% Memory: 159MB FPS: 120 / 120」），读页面文本时去掉；③ 厂商自己的 `WORKBUDDY_REMOTE_DEBUGGING_PORT` 同样只在 `NODE_ENV=development` 下生效，有调试端口参数就够了，不用它。排除过的旁路（2026-12-23 @ 5.14.0）：`WORKBUDDY_PERF_PROFILING=1` 不开调试口（asar 里的条件是「非打包运行且开启性能剖析」）；叠加 `WORKBUDDY_IS_PACKAGED=false` 没用（`app.isPackaged` 为真时它会被改回去），还会拉起厂商内网 devtool 的引导（日志每 3 秒一条 `[WbDevtool] bootstrap fetch/verify failed`）；asar 里的 devtool 只执行厂商私钥签名的脚本，外部用不了。
- **5.14.0 上验证到哪**：全部语义操作已在 2026-12-24 重验通过（用户在开发态实例里登录之后）：确认在线 / 确认已登录 / 读当前状态 / 清空草稿 / 回到首页 / 派发并等完成 / 读取最新回复 / 运行中停止 / 切换历史会话 / 打开关闭设置窗口，doctor 4/4——`verified_app_version` 是 5.14.0。和 5.13.2 不一样、照旧办法会踩坑的三处：① 发送键变「停止」后有 400ms 冷却，出现后 0.5 秒内的点击无效；② 会话页的消息列表是虚拟列表，视口不在底部时 DOM 里没有最新回合；③ 设置窗口的关闭按钮没反应，要用 `window.close()`（分别写在对应语义操作里）。clickAt / scroll / ax 仍没有核对。
- 启动方式（2026-12-23 @ 5.13.2 验证，2026-12-24 @ 5.14.0 复验 launch / stop（当时的 `stop` = 退出调试实例并恢复正常启动，现名 `detach`、只解绑）；5.14.0 起多一步注入 launch_env，见上面的「调试口怎么开」）：`cdpa.mjs launch workbuddy`——对「正常运行、没开调试口」的实例，launch 先用 Apple Event（`osascript … to quit`）请它自己退出，再带参数冷启动，实测全程约 2 秒。WorkBuddy 不响应 SIGTERM / SIGINT（退出钩子跑完、窗口关了，进程留在后台），所以当时 `stop` 的退出顺序是 CDP Browser.close → Apple Event → 才轮到 SIGTERM；现在 `detach` 只解绑、不退进程，`launch` 请退旧实例走的是 Apple Event。在 Electron 类 agent 的内嵌终端里手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`。
- 它会自动升级：启动时自己拉起 BundleMigration 安装器换包并重启（2026-12-23 20:53 实测从 5.13.2 升到 5.14.0）。每次真机验证前先核对版本（launch 与 doctor 都会把已安装版本和本文件的 verified_app_version 比对并提示）。
- 调试口：注册端口 9334；/json/version 的 Browser 为 Chrome/138.0.7204.251（Electron 37.10.3）；5.13.2 与 5.14.0 相同，5.14.0 的 User-Agent 里多一段 WorkBuddy/5.14.0。
- 国内版（应用名 WorkBuddy，bundle id com.tencent.workbuddy.mac）；国际版见 app_workbuddy-ai.md。两个 app 的页面同源，但版本各自演进、选择器要各自核对。
- **Windows：只验证到安装路径为止**（2026-12-25，Windows 11，WorkBuddy 5.14.1；来源：issue #10 的 Windows 真机报告）。数据目录 `%APPDATA%\WorkBuddy` 命中，`apps` 显示 ○（`[data: …]`）。可执行文件没写进 binary.win：安装目录根部的 `WorkBuddy.exe` 只是约 761KB 的启动器，主体在版本化目录 `versions\<版本>\WorkBuddy-app.exe`（约 204MB，升级即变）——哪一个是该启动的、启动器会不会透传调试参数都没验证，写死会误导。所以 Windows 上 `launch workbuddy` 会在动手前拒绝并指路 `cdpa.mjs register workbuddy --binary <可执行文件路径>`；`launch_env` 在 Windows 版上是否同样打开调试口也未验证。
- 形态：单窗口 React 应用 + Slate 编辑器，没有 iframe / webview；左侧会话侧栏、主区是首页（`main.wb-home-route`）或会话页（`[data-testid="conversation-shell"]`）。URL 不随路由变（内存路由），页面状态只能靠 DOM 判。定位优先 data-testid / aria-label / data-track-id，其次 `cr-*` / `conversation-*` / `wb-*` 语义 class；`_xxx_<hash>_n` 是 CSS Modules 产物，每次构建都变，只能用 `[class*="_titleStatic_"]` 这种片段。
- WorkBuddy 本身是 agent：发送就是派任务，消耗用户的额度，在用户的会话列表里留下记录。内置 agent 引擎是 CodeBuddy CLI（asar 里 cli/ 为 @genie/agent-cli）并带 ACP 端点——本 pattern 走 CDP 操作界面，不走 ACP。
- 多行 JS 一律先写文件再 `eval "$(cat 文件)"`。

真机验证记录：2026-12-23，macOS，WorkBuddy 5.13.2 —— 带参数冷启动（手动 open 与 cdpa launch 两条路）→ 端口 9334 在线 → targets 核对 → 真实派发 1 个测试会话共 6 个回合（提示词要求只回复指定字、不调用工具）：发送 / 运行态 / 完成 / 停止 / 读回复 / 清空草稿 / 回首页 / 切换历史会话，全部按预期 → doctor 通过。同日 20:53 它自动升级到 5.14.0，此后不带 launch_env 的 launch 起不来调试口（三次实测）。测试会话留在了用户的「最近」列表里。

真机验证记录：2026-12-24，macOS，WorkBuddy 5.14.0（开发态，`launch_env: NODE_ENV=development`）—— 手动以 `NODE_ENV=development` + `--remote-debugging-port=9334` 启动 → 端口在线 → 停在登录页 → JS 点击「登录」→「登录中… / 复制登录链接 / 重新发起登录」；pattern 加上 launch_env 后 `cdpa.mjs launch workbuddy --yes` 成功（成功行点名注入了 NODE_ENV，会话带 launch_env）→ targets 1 个 page「WorkBuddy」→ 登录页上 `doctor` 1/4 passed ❌（只有 main-window-ready 过，exit 1：未登录时如实报红）→ `cdpa.mjs stop workbuddy` 后恢复启动的实例不带调试端口 → 回答 n 的 launch 打印确认文案（含注入说明）后取消、不动任何进程。同日用户在浏览器完成授权后，在同一个调试实例里重验：登录判定 `{"login":false,"composer":true}`、`doctor` 4/4 passed → 读状态 / 清空草稿 / 回首页 / 派发并等完成（测试会话追加到 10 个回合，提示词仍是只回复指定字或数数、不调用工具）/ 读取最新回复 / 运行中停止（含冷却窗口内外的对照）/ 切换历史会话 / 设置窗口开关，全部按本文步骤通过 → 收尾 `doctor` 仍 4/4 → `cdpa.mjs stop workbuddy` 后再次 `launch workbuddy --yes`，新实例直接是已登录状态（login false、composer true）、doctor 4/4。（记录里的 `cdpa.mjs stop workbuddy` 是当时的命令：退出调试实例并恢复正常启动；现在叫 `detach`，只解绑、不退进程——上面两处「stop 后…」都是实例完全退出之后才观察到的，detach 之后实例还在，不能照搬。）

动词核对：targets / eval / eval --json / click（JS 点击）/ type / key（Enter、a+meta、backspace、Escape）/ screenshot——2026-12-23 @ WorkBuddy 5.13.2；其中 targets / eval / click / type / key（a+meta、backspace）/ screenshot 2026-12-24 @ WorkBuddy 5.14.0 复验。clickAt、scroll、ax 没有核对。

共同前提：先 cdpa.mjs use workbuddy；省略 --target 时命令作用于 default_target「WorkBuddy」——设置窗口开着时会报歧义（exit 1），按 targets_topology 里的办法显式指定。targets 与歧义报错会把带 wbSeedToken / accountSnapshot 的完整 url 打出来——脚本里用 `--json`，不要把原始输出落日志。下文 <cdpa> 代指 node scripts/cdpa.mjs，<状态> 代指「读当前状态」里的表达式，<回复> 代指「读取最新回复」里的表达式。

## 语义操作

### 确认 WorkBuddy 在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 「targets（1，其中 page 1）：」+「★ [page] WorkBuddy … renderer/index.html」；离线 → exit 1，stderr「✗ 「workbuddy」离线（注册端口 9334 无响应）。下一步：cdpa.mjs launch workbuddy（执行前会确认）。」。
- 边界：已安装版本和 verified_app_version（现在是 5.14.0）不一致时，launch / doctor 开头会有「⚠ …」版本提示——那是提醒去重验，不是故障。确认文案（注入说明那段 2026-12-25 按新文案实测，其余行自 2026-12-24 起未变；实例没在运行时首行换成 `「workbuddy」当前未运行。将以调试端口 9334 启动它。`）：`「workbuddy」正在运行（pid: …）但未开调试端口。` / `launch 会先完全退出它（未保存状态可能丢失），再以调试端口 9334 冷启动。` / `启动时按 pattern 的 launch_env 注入环境变量：NODE_ENV=development（实例常驻，这套环境一直生效：app 在这个环境下的行为可能与平时不同，以 pattern 的记录为准；cdpa.mjs detach 不还原环境——要回到平时的环境，手动完全退出 app 后自己正常打开）。` / `继续？[y/N] `——把注入说明这段连同「开发态要单独登录一次」一起告诉用户；回答 n 时输出「✗ 用户取消 launch。」exit 1，不动任何进程。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；launch 的注入说明与取消路径、登录后的 targets 输出 2026-12-24 @ WorkBuddy 5.14.0。

### 确认调试实例已登录（5.14.0 开发态每次先过这一关）
- 步骤：<cdpa> eval "JSON.stringify({ login: [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === '登录'), composer: !!document.querySelector('[data-slate-editor=\"true\"][contenteditable=\"true\"]') })"，或直接 <cdpa> doctor workbuddy。
- 验证：未登录 → `{"login":true,"composer":false}`，doctor 1/4 passed ❌（exit 1，只有 main-window-ready 过）。已登录 → `{"login":false,"composer":true}`，doctor 4/4 passed ✅（exit 0）。
- 边界：登录是用户的账号操作——agent 只负责点出登录入口、然后等，不替用户填任何凭据。点出登录入口：<cdpa> eval "[...document.querySelectorAll('button')].find((b) => b.innerText.trim() === '登录').click()"，页面变「登录中…」、出现「复制登录链接」「重新发起登录」，授权在浏览器里完成；「复制登录链接」会改剪贴板，不点。登录态属于开发态命名空间（authentication.id 带 `-dev` 后缀），与平时用的那份分开，但存在磁盘上：登录过一次之后，调试实例完全退出（当时用的是 `cdpa.mjs stop workbuddy`；现在 `detach` 不退进程，要自己 ⌘Q）再 `launch workbuddy`，新实例直接是已登录状态（2026-12-24 实测 1 次：login false、composer true、doctor 4/4）——用户只需要在开发态登录一次。登录后的界面与 5.13.2 的选择器一致（下面的语义操作在 5.14.0 上重验通过）。
- 发现：2026-12-24 @ WorkBuddy 5.14.0（未登录、已登录两侧都实测）。

### 读当前状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const $ = (s) => document.querySelector(s); const send = $('button.cr-send-button'); const ed = $('[data-testid="conversation-input"] [data-slate-editor="true"][contenteditable="true"]') ?? $('main.wb-home-route [data-slate-editor="true"][contenteditable="true"]'); const frames = [...document.querySelectorAll('.cr-frame--left')]; const last = frames[frames.length - 1]; return { home: !!$('main.wb-home-route'), conversation: !!$('[data-testid="conversation-shell"]'), inputReady: !!$('[data-testid="conversation-input"][data-pane-input-ready]'), sendLabel: send?.getAttribute('aria-label') ?? null, sendDisabled: send?.disabled ?? null, empty: !!ed?.querySelector('[data-slate-placeholder]'), model: $('button.cr-model-selector__trigger')?.textContent.trim() ?? null, permission: $('button.cr-input-footer-item.cr-permission-setting')?.textContent.trim() ?? null, group: $('button.cr-input-footer-item.cr-workspace-picker')?.textContent.trim() ?? null, assistantFrames: frames.length, lastStatus: last?.getAttribute('data-status') ?? null, lastFinished: !!last?.querySelector('.conversation-finished-footer'), processTitle: (last?.querySelector('.cr-process-row .cr-collapse__title')?.textContent || '').trim() || null, cancelled: !!last?.querySelector('.cr-cancelled-indicator') } })()
  ```
- 验证：首页空闲 → home true、sendLabel「发送」、sendDisabled true、empty true、group「选择分组」、permission「默认权限」；会话页空闲 → conversation true、inputReady true、lastStatus "complete"、lastFinished true，最后一回合正常完成时 processTitle「已完成 <n>s」，被停过的回合是「已取消 <n>s」或 null（输出开始前就被停）、cancelled 为 true。
- 边界：输入框选择器必须排除会话页里用户消息气泡（它也是 `[data-slate-editor="true"]`，但 contenteditable="false"，在 `.cr-message-list-viewport` 里）——不带限定时 `document.querySelector('[data-slate-editor="true"]')` 先命中它，focus 返回 false、读到「陈旧」文本都是这个原因。运行态的唯一可靠信号是 `button.cr-send-button` 的 aria-label；`.cr-message-list-viewport` 的 aria-busy 和最后一个 `.cr-frame--left` 的 data-status 在运行中一直是 "false" / "complete"，不能当运行信号。会话页要先滚到底再读：消息列表 `.cr-message-list` 是虚拟列表，只渲染视口附近的帧，视口不在底部时 DOM 里最后一个 `.cr-frame--left` 是旧回合（2026-12-24 @ 5.14.0 实测：9 回合的会话滚到顶时 assistantFrames 只有 2、读到的是第 2 回合的帧；滚到底后才读到最新回合）。滚到底：<cdpa> eval "document.querySelector('.cr-message-list').scrollTop = 1e9"（会改动用户看到的滚动位置）。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；取值与虚拟列表的边界 2026-12-24 @ WorkBuddy 5.14.0 复验。

### 清空输入框里的草稿
- 步骤：<cdpa> eval "<输入框选择器>.focus()"（会话页 `[data-testid="conversation-input"] [data-slate-editor="true"][contenteditable="true"]`，首页 `main.wb-home-route [data-slate-editor="true"][contenteditable="true"]`）→ <cdpa> key a --modifiers meta → <cdpa> key backspace。
- 验证：<状态> 的 empty 为 true、sendDisabled 为 true。
- 边界：首页的草稿是用户的（发任务前读到非空内容就先停下来问，不要替用户清）。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；2026-12-24 @ WorkBuddy 5.14.0 复验。

### 回到首页（新建任务的入口）
- 步骤：<cdpa> click 'button[role="tab"][data-track-id="agent_new_task_button_clicked"]'。
- 验证：<状态> 的 home 为 true、conversation 为 false；<cdpa> eval "document.querySelector('button[role=\"tab\"][data-track-id=\"agent_new_task_button_clicked\"]').getAttribute('aria-selected')" 为 "true"（实测 2 秒内）。
- 边界：回首页不会丢会话，会话都在左侧「最近」里。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；2026-12-24 @ WorkBuddy 5.14.0 复验。

### 派发一个任务并等它完成
- 步骤：
  1. 确认空闲：<状态> 的 sendLabel 为「发送」（不是「发送中…」或「停止」），empty 为 true
  2. 聚焦 <cdpa> eval "<输入框选择器>.focus()"，再 <cdpa> eval "document.activeElement === document.querySelector('<输入框选择器>')" → true
  3. 输入 <cdpa> type '<任务文本>'，核对 <状态> 的 empty 为 false、sendDisabled 为 false
  4. 发送 <cdpa> click '[data-testid="conversation-input"] button.cr-send-button[aria-label="发送"]'（首页用 'main.wb-home-route button.cr-send-button'）
  5. 从外部轮询 <状态>：sendLabel 走「发送中…」（disabled，t+0）→ 1 秒内「停止」→ 完成后回到「发送」
  6. 完成判定：<状态> 的 sendLabel 为「发送」、lastFinished 为 true、processTitle 以「已完成」开头；再读结果 <回复>
- 验证：点击后输入框立刻清空（empty 回到 true）；首页发送会在 1 秒内进入会话页（conversation 变 true、home 变 false），会话页发送是追加回合（assistantFrames 加 1）。只回复两个字的回合 1–8 秒。
- 边界：发送后输入框要 1–2 秒才清空，这期间再 type 的文字会拼到上一条后面——等 empty 回到 true 再输下一条。`key Enter` 成功发送过一次，但那次测试前按过 Esc、不干净，以点击为主。带项目（分组）的任务会在项目的工作区里执行、可能弹权限确认——没有验证。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；2026-12-24 @ WorkBuddy 5.14.0 复验。

### 读取最新回复（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const f = [...document.querySelectorAll('.cr-frame--left')].pop(); if (!f) return { frame: false }; return { frame: true, status: f.getAttribute('data-status'), finished: !!f.querySelector('.conversation-finished-footer'), processTitle: (f.querySelector('.cr-process-row .cr-collapse__title')?.textContent || '').trim() || null, cancelled: !!f.querySelector('.cr-cancelled-indicator'), markdown: f.querySelector('.cr-markdown[data-markdown-content="true"]')?.innerText ?? null } })()
  ```
- 验证：完成的回合 status "complete"、finished true、markdown 非空（实测「收到」）；被停的回合 cancelled true、`.cr-cancelled-indicator` 文案「用户已取消」，输出开始前就被停的回合 markdown 为空、processTitle 为 null。
- 边界：先滚到底再读——消息列表 `.cr-message-list` 是虚拟列表，只渲染视口附近的帧，DOM 里的帧数随滚动位置变化（2026-12-24 @ 5.14.0 实测 2–5 个）；视口不在底部时最后一个 `.cr-frame--left` 是旧回合，不是最新回合。滚到底：<cdpa> eval "document.querySelector('.cr-message-list').scrollTop = 1e9"（`.cr-message-list-viewport` 不是滚动容器，往它上面设 scrollTop 无效）。只要正文取 `.cr-markdown[data-markdown-content="true"]`；`.cr-agent__content[data-assistant-copy-root]` 的 innerText 更完整但开头带过程行标题（如「已完成 5s」）。工具调用、表格、代码块里的按钮文案会混进 innerText。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；2026-12-24 @ WorkBuddy 5.14.0 复验。

### 运行中停止
- 步骤：运行中（sendLabel 为「停止」）等半秒，再 <cdpa> click 'button.cr-send-button[aria-label="停止"]'（JS 点击就够，不需要 clickAt）；之后轮询 <状态>，sendLabel 还是「停止」就再点一次。
- 验证：sendLabel 回到「发送」（2026-12-24 @ 5.14.0 实测点击后 0.2–0.9 秒；5.13.2 上半秒内）；被停的回合 finished 为 true、cancelled 为 true、data-status "complete"，DOM 里多一个 `.cr-cancelled-indicator`，文案「用户已取消」。输出过内容的回合 processTitle 以「已取消」开头（如「已取消 5s」）、正文留着停之前的那部分；输出开始前就被停的回合 processTitle 为 null、正文为空。被停的回合留在会话里，接着派发下一个任务照常完成（实测）。
- 边界：发送键从「发送中…」变成「停止」的那一刻起有 400ms 冷却（asar 里 SendButtonImpl 的 handleClick 在冷却期内直接丢弃点击）——「停止」出现后 0.1–0.3 秒内的点击（JS 点击、真实点击都试过）静默无效，0.5 秒后点击生效（2026-12-24 @ 5.14.0 实测）。鼠标点「停止」没有二次确认，点一次就停。`key Escape` 实测两次都不停止（运行中、输入框聚焦时）——设置里的「停止生成 Esc」在 CDP 下不可靠，不要用。运行中的回合不要关窗口 / 重启 app。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；冷却与被停帧的形态 2026-12-24 @ WorkBuddy 5.14.0。

### 切换到某条历史会话
- 步骤：<cdpa> eval "JSON.stringify([...document.querySelectorAll('[data-flat-section=\"tasks\"] .conversation-item[data-conversation-id] > .conversation-agent-card')].map((c, i) => ({ i, id: c.dataset.conversationId, time: c.querySelector('.cb-agent-card__time-wrapper')?.textContent.trim() })))" 取「最近」里的会话（默认只列 5 条，后面是「查看更多」；标题在 `[class*="_titleStatic_"]` 里，是用户的隐私，按需再读），再 <cdpa> eval "document.querySelector('[data-flat-section=\"tasks\"] .conversation-item[data-conversation-id=\"<id>\"] > .conversation-agent-card').click()"。
- 验证：<状态> 的 conversation 为 true、inputReady 为 true（实测 3 秒内）；侧栏那张卡带高亮。
- 边界：「最近」后面是用户的旧会话、「分组」区是用户的分组名——都是个人信息，不打印。「更多」按钮（`button.agent-card-more-button`）不要点。卡片上的时间只有文案（「刚刚」「11月10日」），没有机器可读的时间戳。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；2026-12-24 @ WorkBuddy 5.14.0 复验。

### 打开 / 关闭设置窗口
- 步骤：<cdpa> click 'button.user-menu-trigger[data-track-id="user_avatar_menu"]' → <cdpa> click 'div.user-menu-item[data-track-id="settings_system_entry"]'；关闭 <cdpa> eval "(() => { window.close(); return 'close called'; })()" --target windowKind=settings。
- 验证：<cdpa> targets 在打开后是 2 个 page（设置窗口排第一），关闭后回到 1 个（2026-12-24 @ 5.14.0 实测 1.5 秒内，连续 4 次；关掉后还能再打开）。
- 边界：关闭统一用上面的 `window.close()`——5.14.0 上关闭按钮 `button.mac-close-btn[aria-label="Close settings"]` 点了没反应：JS click、clickAt、`key Escape`、`key w --modifiers meta`（都带 --target windowKind=settings）都试过，窗口不关也不报错，原因没查到；5.13.2 上点按钮能关。设置窗口开着时省略 --target 的命令会报 target 歧义（exit 1），是预期行为。头像菜单里同一个列表还有「退出登录」（`div.user-menu-item.user-menu-item--logout`）、「检查更新」、「升级套餐」「购买积分」——只点 data-track-id 对得上的那一项，其余禁点；菜单顶部的账号 / 套餐 / 积分区块不要读。设置窗口里没有输入框，也不是本 pattern 的操作对象。
- 发现：2026-12-23 @ WorkBuddy 5.13.2；`window.close()` 关法 2026-12-24 @ WorkBuddy 5.14.0。

### 没有对应动词的事
- 读过程行里调了哪些工具、读未展开的过程明细、附件上传、选分组 / 项目、切换模型与权限、右侧面板（资料库 / 文档）、定时任务、资料库标签页：没有验证。

## 检查点

### main-window-ready
```check
eval: document.title === 'WorkBuddy' && !!document.querySelector('div#root div.layout-window-frame') && window.__workbuddyAppReady === true
expect: true
```

### sidebar-present
```check
eval: !!document.querySelector('div.conversation-sidebar') && document.querySelectorAll('button[role="tab"][data-track-id="agent_new_task_button_clicked"]').length === 1
expect: true
```

### composer-ready
```check
eval: (() => { const ed = document.querySelector('[data-slate-editor="true"][contenteditable="true"]'); return !!ed && !ed.closest('.cr-message-list-viewport') && !!document.querySelector('button.cr-send-button'); })()
expect: true
```

### composer-uncovered
```check
eval: (() => { const ed = document.querySelector('[data-slate-editor="true"][contenteditable="true"]'); if (!ed) return false; const r = ed.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && ed.contains(hit); })()
expect: true
```

检查点在首页与会话页都成立；composer-ready 在任务运行中也成立（发送键只是换了 aria-label）。doctor 的「app 版本」行不是 5.14.0 时，检查点通过也不代表上面的语义操作仍成立。开发态实例上 4/4 的前提是已登录（未登录时 1/4，见「确认调试实例已登录」）。

## 已知陷阱

- **5.14.0 起命令行调试开关被厂商剥离，只有 `NODE_ENV=development` 下不剥**：靠 pattern 的 `launch_env` 打开，没有用户可见的开关；其余环境变量旁路（性能剖析开关、`WORKBUDDY_IS_PACKAGED=false`）实测无效，asar 里的 devtool 只认厂商私钥签名的脚本，不要再试（见平台特征）。（发现：2026-12-23、2026-12-24 @ WorkBuddy 5.14.0）
- **开发态实例是另一套登录态**：launch 后停在登录页、doctor 1/4——不是选择器漂移，是没登录，先过「确认调试实例已登录」；登录过一次之后再 launch 还是已登录状态，doctor 4/4。性能浮层的文案会混进 `document.body.innerText` 末尾。（发现：2026-12-24 @ WorkBuddy 5.14.0）
- 它会在启动时自动升级：一次 `stop` → `launch`（当时的 stop 会退出调试实例；现在 `detach` 不退进程，冷启动只发生在 `launch` 请退旧实例之后）的几十秒里就从 5.13.2 换成了 5.14.0，紧接着的 launch 起的是旧 build、带调试口；安装器换包重启后的实例才没有端口——验证中途版本可能变，以 Info.plist 为准。（发现：2026-12-23 @ WorkBuddy 5.13.2 → 5.14.0）
- 不响应 SIGTERM / SIGINT：只发信号会留下「窗口关了、进程还在」的实例，下一个带参数的实例输掉单实例锁竞争后静默退出。（发现：2026-12-23 @ WorkBuddy 5.13.2）
- 设置窗口与主窗口同名（都叫 WorkBuddy），且打开后排在 targets 列表第一位：省略 --target 且 default_target 解析失败时会落到设置窗口；按 title 找报歧义是预期行为，不是故障。（发现：2026-12-23 @ WorkBuddy 5.13.2）
- 页面 url 的 query 带 wbSeedToken（密钥）与 accountSnapshot（账号快照）：不落日志、不写进 pattern；CLI 的 targets 文本与 target 歧义报错都会把它们打出来。（发现：2026-12-23 @ WorkBuddy 5.13.2）
- 会话页上用户消息气泡也是 `[data-slate-editor="true"]`：不带限定的选择器会先命中它。（发现：2026-12-23 @ WorkBuddy 5.13.2）
- 空草稿时编辑器的 innerText 非空（BOM + 占位符文案）：判空看 `[data-slate-placeholder]` 是否还在。（发现：2026-12-23 @ WorkBuddy 5.13.2）
- `key Escape` 不停止生成；停止只认发送键的「停止」形态，而且「停止」出现后 0.5 秒内的点击不算（发送键的 400ms 冷却），点了没反应就再点一次。（发现：2026-12-23 @ WorkBuddy 5.13.2；冷却 2026-12-24 @ WorkBuddy 5.14.0）
- 视口不在底部时读不到最新回合：会话页的消息列表是虚拟列表，只渲染视口附近的帧——读状态、读回复之前先把 `.cr-message-list` 滚到底。（发现：2026-12-24 @ WorkBuddy 5.14.0）
- 5.14.0 上设置窗口的关闭按钮没反应：用 `window.close()`（带 `--target windowKind=settings`）。（发现：2026-12-24 @ WorkBuddy 5.14.0）
- 右上角的「N 项能力已闲置」通知、侧栏左下的运营气泡（shadow DOM，带「立即连接」）不要点，也不遮挡输入框。（发现：2026-12-23 @ WorkBuddy 5.13.2）
