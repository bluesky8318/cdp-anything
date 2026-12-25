# DISCOVER.md — 为任意新软件产出 pattern 的方法论

> 本仓库的灵魂文档：一套把「任意 Chromium 内核软件」接入 CDP-Anything 的标准作业程序。references/discover-checklist.md 是它的 agent 执行清单版；`templates/pattern.template.md` 是产物骨架。

## 总则

- **只写验证过的事实**：pattern 里每一条语义操作、选择器、坑，都必须是你真机跑通的；猜测不进仓库
- **fail loudly**：失败要报清楚原因；不做静默降级
- **验证输出**：每个语义操作必须带可程序化判断的成功标准（DOM 断言 / 文件存在 / 返回结构），不信 exit 0
- **launch 从严**：注入调试参数需要完全退出正在用的 app——执行前明确告知影响并等待确认；浏览器只能 attach

## 七阶段

### 阶段 1 · 识别

- binary 路径：macOS `/Applications/<App>.app/Contents/MacOS/<App>`（Windows/Linux 各自惯例，按平台分列）
- 确认是 Chromium 内核：存在 `Contents/Frameworks/Electron Framework.framework`（macOS）或等价物
- 版本号（写进 frontmatter `verified_app_version`）
- 冲突检查：运行中的实例（`pgrep`）、端口占用（registry.json 里的已分配端口 + 本机在用端口）

### 阶段 2 · 注入

- launch 路径：完全退出 app → 以 `--remote-debugging-port=<registry 分配端口>` 冷启动 → `GET http://127.0.0.1:<port>/json/version` 通
- attach 路径：app/浏览器已在带端口运行 → 直接连
- 管道路径：只认 `--remote-debugging-pipe` 的 app（Figma 126.1.2 起）在 pattern 写 `transport: pipe`——launch 由桥接进程带管道启动，并在注册端口上模拟 DevTools 端点；这类 app 只能 launch、不能 attach（见 ADR-0002）
- 版本先核对：读 .app 的 Info.plist 记下版本，与 pattern 的 `verified_app_version` 不一致时，旧经验只能当线索（有的 app 会在启动时自动升级——验证中途版本可能变）
- **失败如实记录**：参数被过滤（`/json/version` 永远不通，启动日志里可以什么都没有）、单实例锁移交（第二实例秒退）。先查它的主进程代码剥了哪些开关、剥离有没有条件——只剥端口开关、留了管道的（Figma 126.1.2 起）用 `transport: pipe`；剥离只在特定环境下发生的（WorkBuddy 国内版 5.14.0：只有 `NODE_ENV=development` 下不剥）用 pattern 的 `launch_env`，副作用如实记录；无条件可用的**标「不支持」**——登记到 `patterns/registry.json` 的 `unsupported`（中文名、slug、bundle id、实测版本、原因、核对日期），README 的「已知不支持」与 troubleshooting 同步。本项目只走 CDP，不换通道硬绕（见 ADR-0003）

### 阶段 3 · 拓扑

- `GET /json/list` 列出全部 target；逐个记录 title / url / type
- 截图比对认出主窗口；webview、弹窗、devtools 等辅助 target 各自标注识别方式
- 写成 frontmatter `targets_topology`（多行）；多窗口 app 再把主窗口的 title 写进 `default_target`，省略 `--target` 的命令才不会落到别的窗口；同一 url 下有多种视图的 app（如 Figma 的首页视图与文件标签）再加 `default_target_filter`（表达式），仍分不出时加 `target_tiebreak: viewport`

### 阶段 4 · 探查

- DOM 结构概要：递归穿透 shadow DOM 的容器树（框架应用通常有深度 shadow 层）
- 无障碍树（CDP 的 `Accessibility.getFullAXTree`——仍是经 CDP，不是系统级无障碍 API）：canvas 类 app 的兜底感知；若确认 canvas 绘制无 DOM，如实标注「本 pattern 仅坐标/AX 可用」
- 结论写「平台特征」段：UI 技术形态、单实例锁行为、状态恢复成本、userData 目录

### 阶段 5 · 试错（语义操作）

- 按 web-access 的浏览哲学目标驱动：看（eval 查询）→ 做（click/输入）→ 读结果（eval 断言/截图）
- 把验证过的操作序列写成「语义操作」条目：完整可复制的 JS / 选择器步骤 + 成功标准
- 程序化与 GUI 交互结合：真实手势点击（Input 域）能触发文件对话框，JS click 覆盖大多数场景
- **agent 类 app 的发送要授权**：豆包 / ZCode / WorkBuddy 这类 app 的「发送」会消耗额度、在用户账号里留记录——只读勘察可以先做，真实派发前把测试用的任务文本告诉用户并征得同意；提示词要求对方只回复指定内容、不调用工具
- **窗口被挡住时页面不推进**：macOS 上窗口被别的窗口完全挡住后，页面 hidden、rAF 不触发，只在可见时推进的加载会一直卡在 Loading / 骨架屏——先 `cdpa.mjs eval 'document.visibilityState'` 确认，再对那个 target 跑 `cdpa.mjs wake`（不抢焦点；见 ADR-0002）

### 阶段 6 · 固化

- 把「后续操作的前提」写成 check 检查点块（\`\`\`check 围栏：eval 表达式 + 期望值），如主窗口存活、核心容器存在
- frontmatter 填全：binary、port、verified_app_version、targets_topology（多窗口加 default_target；多视图加 default_target_filter / target_tiebreak；只认管道的加 transport: pipe；厂商只在特定环境变量下才保留调试开关的加 launch_env）

### 阶段 7 · 验收

- `cdpa.mjs doctor <app>` 全绿（n/n passed）
- ≥3 个语义操作端到端走通（launch 的 app 需验证 detach 后实例保持运行、调试口仍在线可直接复用）
- 注册进本机注册表：pattern 放 `~/.cdp-anything/patterns/` → `cdpa.mjs register <app>`（格式校验 + doctor 全绿才放行，自动分配 9300-9399 段固定端口）
- 💡 **贡献**：探索出的新 pattern 或对已有 pattern 的增强，欢迎提 issue（app wishlist）或按 CONTRIBUTING.md 提 PR——本机经验开源化，是本项目迭代的唯一方式

## 各平台启动参数速查（通用机制，逐 app 有效性见各自 pattern）

| 平台 | 注入方式 |
|---|---|
| macOS | 直接执行 `/Applications/<App>.app/Contents/MacOS/<App> --remote-debugging-port=<port>` |
| Windows | `<App>.exe --remote-debugging-port=<port>` |
| Linux | `<app> --remote-debugging-port=<port>` |

只认管道的 app：上面的端口参数会被静默丢弃，要改用 `--remote-debugging-pipe`（启动时继承 fd 3/4）——cdpa 的桥接进程负责带，pattern 写 `transport: pipe` 即可，不用手拼。

浏览器（Chrome 等）：**只 attach** 已开调试端口的实例；新版 Chrome 对默认用户数据目录 + 调试端口组合有安全限制，具体以官方文档为准并核实后记录。
