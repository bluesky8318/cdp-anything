# lifecycle — launch / attach / detach 行为与确认口径

## attach（零侵入，优先）

- 前提：目标已在带调试端口运行
- 行为：`/json/version` 探活 → 写会话（`~/.cdp-anything/session.json`：mode/port/app/pid）
- 适用：浏览器（Chrome 通道）、用户手动带参数启动的 app、其他工具留下的调试端口
- 结束：无需要还原的状态，任务完即完（会话可留着复用，`cdpa.mjs session` 查看）

## launch（三态智能启动，从严）

- **① 端口在线** → 直接转 attach（已在运行，零侵入，提示「无需重启」）
- **② 端口不通 + 进程未运行** → 提示「可以帮你带调试端口启动」→ 确认后冷启动
- **③ 端口不通 + 进程在跑** → 提示「需完全退出重启注入（未保存状态可能丢失）」→ 确认后执行：先请 app 自己退出（macOS 走 Apple Event `quit`，正在退出的 app 会取消 quit 事件，隔约 1.5 秒重试一轮），最多等 8 秒；没退干净才对剩余进程 SIGTERM（再等 8 秒，不强杀）——很多 Electron 应用不响应 SIGTERM（退出钩子跑完、进程留在后台）
- 端口来源：注册表（内置 registry.json + 用户 ~/.cdp-anything/registry.json，同名用户赢）；注册端口被其他进程占时**范围内顺延**（从 preferred 向后找第一个空闲，保持靠近原端口）并回写注册表
- 确认口径（本人拍板 v1 从严）：**每次 launch 前明确告知「将退出 X（pid …）并以调试模式重启，未保存状态可能丢失」，得到同意才执行**；没有运行实例时直接启动，但也要说明这是调试模式启动
- attach_only（浏览器）：pattern 标注后 launch 直接拒绝——浏览器是用户日常环境，永不注入
- 管道型（`transport: pipe`，如 Figma）：app 不认 `--remote-debugging-port`、只认 `--remote-debugging-pipe`。launch 由常驻的桥接进程 `scripts/pipedaemon.mjs` 直接 spawn 可执行文件并持有管道，同时在注册端口上模拟 DevTools 端点（`/json/version`、`/json/list`、页面与浏览器级 WebSocket），其余命令照常连注册端口。会话里的 pid 是桥接进程（带 `transport: pipe`），app 是它的子进程；桥接只听 127.0.0.1，日志在 `~/.cdp-anything/pipe-<app>.log`。管道只能在启动时继承 → 这类 app 只能 launch、不能 attach
- 前置硬校验：port 必须已在 registry.json 登记（9300-9399 段）
- 版本比对：launch 一开始就读 .app 的 Info.plist（macOS），已安装版本与 pattern 的 `verified_app_version` 不一致时打印 ⚠——厂商常在升级后封掉调试参数，launch 失败而启动日志里什么都没有时先看这一行
- 启动环境：launch 以净化过的环境启动 app（剔除 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / `NODE_ENV`；darwin 走 `open` 时同理）——在 Electron 类 agent 的内嵌终端里前两个变量常被继承，带着它们启动的 Electron 应用会以 Node 模式起来后因 `bad option: --remote-debugging-port=N` 退出；`NODE_ENV` 则是因为开发 shell 里常全局设着它，不少 app 据此切换后端环境与登录态存储。手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`
- pattern 的 `launch_env`：有的 app 只在特定环境变量下才保留调试开关（2026-12-24 实测 WorkBuddy 国内版 5.14.0：打包版只在 `NODE_ENV=development` 下不剥离）——pattern 用 `launch_env` 声明要注入的变量，launch 把它覆盖在净化过的环境之上，确认文案点名「注入了什么、app 行为可能与平时不同」；`--yes` 跳过确认时，注入了什么写在启动成功那一行里。这套环境随实例常驻：**detach 不还原环境**——要回到平时的环境（如开发态的另一套登录态），手动完全退出 app 后自己正常打开。副作用（如开发态要重新登录一次）必须在 pattern 里如实记录
- 就绪判定：`/json/version` 通了之后再等 pattern 的 `default_target` 能选出来（每 300ms 探一次，最多 10 秒；声明了 `default_target_filter` 的要过滤器通过，即默认视图真加载出来）——有的 app 端口不到 1 秒就通、窗口 title 要再等约 3 秒；超时只打印警告不算失败，接着 `cdpa.mjs targets` 看窗口是否加载完
- 端口就绪 ≠ 页面会推进：窗口被别的窗口完全挡住时（macOS），页面 `document.visibilityState` 是 hidden、requestAnimationFrame 不触发，只在可见时推进的加载会一直卡着（实测 Figma 126.13.7 的文件编辑器停在 Loading、首页搜索一直是骨架屏）。cdpa 不抢焦点——需要时对那个 target 跑 `cdpa.mjs wake`（见 cdp-ops）

## detach（解绑，实例常驻）

2026-12-25 拍板：`stop`（退出调试实例并恢复正常启动的「还原」语义）整个删除，改名 `detach` 且**纯解绑**——实例常驻，免得每次任务都重启 app。

- detach 不结束任何进程、不还原启动：launch 起的调试实例（含 `transport: pipe` 的桥接进程与它 spawn 的 app）在 detach 后照常运行，调试口保持打开，下次 `use` / `launch` / `attach` 直接复用（端口在线时 launch 自动转 attach，零侵入）
- detach 只做两件事：会话记录补 `endedAt`（记录保留不删，`requireConn` 视为无活动会话，内容可回溯）；事件追加到 `~/.cdp-anything/sessions.jsonl`——attach / launch / use / detach 都留痕（`cdpa.mjs session --history` 看最近 20 条）
- 不还原语义 = 确认即告知：launch 的确认文案就是风险告知，detach 不再有「恢复正常启动」这一步。**调试口保持打开期间，本机任意进程都能经它完全控制该 app**（读数据、执行 JS）——敏感 app 用完建议手动完全退出，环境随之回到平时状态
- attach 会话 detach 行为一致：纯解绑，目标进程本来就不归 cdpa 管
- 管道型会话：detach 同样只解绑——桥接进程与 app 都常驻。**不要手杀桥接进程**：管道一断 app 可能跟着退出，而且它的子进程会失去归属；不想留了就整个退出 app

## 端口约定

- 9300-9399 为本工具保留段；每个 app 在 registry.json 固定一个（可预测、便于 attach）
- 9222 为 Chrome 惯用、9223 等已在用的端口不属于本工具分配范围；`cdpa.mjs apps` 查看全部注册条目与状态：● 可连接 / ○ 已安装未运行 / ✗ 未安装（○ 与 ✗ 的区分来自 pattern 里 binary 候选路径的存在性检查，一套逻辑三平台通用；旧注册表条目路径失效时以当下为准）
