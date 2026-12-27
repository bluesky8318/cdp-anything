# 更新日志

所有值得用户知道的改动都记在这里。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。用法见 [README](README.md)，设计取舍见 [docs/adr/](docs/adr/)。

## [Unreleased]

## [1.0.1] - 2026-12-27

### 变更

- **移除 Windows 真机验证手册**（`docs/windows-verification.md`）：首轮真机验证 [#10](https://github.com/bluesky8318/cdp-anything/issues/10) 的反馈表明它已过时，不再维护。Windows 上哪些验证过、哪些没有，见 README 的「平台验证状态」与该 issue。
- **CI 对 macOS 排队超时自动重试**：GitHub 托管的 macOS runner 排不上机器时，那一项会排队满 15 分钟被平台取消（一步没执行），以前整个检查就红了、只能人工重跑。现在三平台单测矩阵最多跑三轮——有哪一项没跑完（被取消，或排不上 runner 被平台放弃）就整套重排，有一轮整套通过就算通过；真实失败不重试（不掩盖偶发失败），手动取消整个 run 也不再排重试。
- **release 正文里的仓库内链接改写成完整网址**：发版脚本生成 release 正文时，把 CHANGELOG 小节里指向仓库内文件的相对链接（如 `[ADR-0004](docs/adr/…)`）改写成 `https://github.com/<owner>/<repo>/blob/vX.Y.Z/<路径>`；release 页面没有「当前目录」，此前这些链接点开是 404（v1.0.0 的两条是手工修的）。已经是完整网址、mailto、页内锚点的不动。

### 修复

- **release 正文不再改写代码里的链接**：上一条说的链接改写此前不区分代码，CHANGELOG 里写在行内代码或代码块里的 `[文字](目标)`（比如用来说明「改写前长什么样」的示例）也会被改成完整网址，那句话就自相矛盾了。现在行内代码与围栏代码块原样保留，只改正文里的链接。

## [1.0.0] - 2026-12-26

### 变更（破坏性）

- **`stop` 改名 `detach`，且语义从「还原」改为「纯解绑」**：不再退出调试实例、不再恢复正常启动。launch 起的实例（含 `transport: pipe` 的桥接进程与它 spawn 的 app）在 detach 后照常运行，调试口保持打开，下次 `use` / `launch`（端口在线自动转 attach）/ `attach` 直接复用——免得每次任务都重启 app。没有兼容别名：调用 `stop` 直接报未知命令。
- **会话与事件留痕**：`detach` 不再删除会话记录（补 `endedAt`，内容可回溯）；attach / launch / use / detach 事件追加写入 `~/.cdp-anything/sessions.jsonl`，`cdpa.mjs session --history` 看最近 20 条。对已解绑的会话执行操作命令会提示先 `use` / `attach` / `launch` 重新连上。
- **launch_env 随实例常驻**：注入的环境变量不再有「恢复正常启动」这一步可还原——要回到平时的环境（如 WorkBuddy 开发态的另一套登录态），手动完全退出 app 后自己正常打开。确认文案已按此口径更新。
- **安全口径**：实例常驻 = 调试口（本机提权面）持续存在。launch 的确认文案就是风险告知；敏感 app 用完建议手动完全退出。SKILL.md / README / SECURITY / security-notes / lifecycle / troubleshooting 已同步。

### 变更

- **小豆芽 pattern 重验到 4.2.49**：doctor 3/3；账号清单、展开 / 折叠、按账号名筛选、导航分组、截图在 4.2.49 上重验通过，补了几条新观察（筛选生效后重开浮层会预填关键词、「取消」保留筛选、浮层开关动画期间别连点、「确定」带了间距类、地址栏变成可编辑）；读内嵌 webview 那条没有重验（当时没有打开的平台后台标签页）。
- **发布流程改为 main / develop**（[ADR-0004](docs/adr/0004-release-process-main-develop.md)）：`main` 只收发版 PR，每个提交对应一个 tag，合并后自动打 tag 并建 release；功能改动经 PR 进 `develop`，合并须经维护者批准。CI 新增 `release-guard`（来源分支与发版前置条件）与 `release.yml`。
- **web-access 不再是所有命令的前置条件**（口径来自 Windows 真机验证 [#10](https://github.com/bluesky8318/cdp-anything/issues/10)）：浏览器型的命令（`backend: web-access`）需要的是本机的浏览器 CDP proxy，提供它的叫 provider——web-access skill（公开可装）或 pp-ai-cli（内置同款 HTTP API 的 proxy），本机装了哪个用哪个（都装了时 pp-ai-cli 在前，顺序只是 `scripts/browser.mjs` 里的一行）。桌面 app（Electron 直连 CDP）的命令不经过它；proxy 已在跑并已连接时也不需要 provider。起因：Windows 真机验证的机器用的是 pp-ai-cli 的 proxy、没装 web-access，旧规则让桌面 app 的命令也全部 exit 2。
- **exit 2 只给浏览器型的命令**：本机一个 provider 都没有且 proxy 没在跑时，浏览器型的命令 exit 2 并打印两个 provider 各自的安装指引（agent 原样转述给用户，不自己装、不绕过）；有 provider 时是 exit 1 的普通失败，报错写明下一步的拉起命令（web-access：`node <目录>/scripts/check-deps.mjs`；pp-ai-cli：`pp-ai-cli web ensure`）。`apps` 的浏览器行同样指路。`scripts/check-deps.mjs` 不再 exit 2（只有 Node 版本过低才非 0），改为报告「浏览器后端：<provider>」或「未检测到」。
- **发现规则**：pp-ai-cli → `CDPA_PP_AI_CLI`（可直接指向可执行文件）→ PATH → `~/.bun/bin`（Windows 认 `.exe` / `.cmd`）；web-access → `CDPA_WEB_ACCESS_DIR` → `~/.agents/skills/web-access` → `~/.claude/skills/web-access`。不扫描、不猜。选型与未验证项见 [ADR-0005](docs/adr/0005-browser-backend-provider.md)。
- **patterns 里残留的 `stop` 旧说法**：MiniMax Design / WorkBuddy / Figma 三份 pattern 里仍有按旧语义描述 `cdpa.mjs stop` 的句子（退出调试实例并恢复正常启动）——改成 `detach` 口径（只解绑、不退进程）；历史验证记录保留原文并加注，WorkBuddy 的 launch 确认文案引文按 2026-12-25 真机输出更新。

### 新增
- **apps 安装状态四级链**：● 在线（调试口可连）→ 注册表实测路径 → pattern 惯例候选 → data_dir 数据目录（推断「装过 / 用过」，卸载可能残留）→ ✗ 未安装。`apps` 的 ○ 标注安装依据（`[binary: 注册表实测]` / `[binary: 惯例候选]` / `[data: 数据目录·推断，可能已卸载]`）；未安装与「装了没开」从此可区分，且一套探测逻辑三平台通用（不按平台写分支）。
- **`register --binary <路径>`**：把本机实测可执行文件路径录入注册表——安装位置各机不同，cdpa 不猜；录入后它优先于 pattern 惯例候选，launch / apps 由此确定「装了」。浏览器型不接受（定位靠 data_dir）。
- **data_dir 升级为通用安装信号**：此前浏览器专用字段，桌面 app 的 pattern 也可声明（桌面 app 的数据目录多数不含 `Local State`，安装推断不要求它；浏览器身份层的判据不变）。8 个桌面 pattern 已补 darwin data_dir（2026-12-25 真机核实）；launch 只认真实可执行文件，只找到数据目录时拒绝并指引 `--binary`。

- **`cdpa.mjs apps` 三态**：● 可连接 / ○ 已安装未运行 / ✗ 未安装（按 pattern 里 binary 候选路径的存在性检查，一套逻辑三平台通用；注册表旧路径失效时以当下为准）。`resolve` 报错同步区分「未安装」（没有候选可执行文件）与「离线」（装了但调试口无响应）。
- **Windows 实例检测**：`findRunningInstances` 在 win32 用 `tasklist` 按映像名找——「已运行但没开调试口 → 先确认再退再开」的流程此前在 Windows 上失效（检测恒返回空）。
- **CI 三平台 matrix**：ubuntu / macos / windows 都跑单测（测试里的临时目录改用 `os.tmpdir()`，不再写死 `/tmp`）。
- **Windows 真机验证手册与平台验证状态标注**：`docs/windows-verification.md`（供在真实 Windows 环境逐层执行、按 issue 反馈结果）；README 新增「平台验证状态」（darwin 全量真机验证；linux 只有 CI 单测背书；Windows 的首轮真机验证见下方「修复」）。

### 修复（Windows 首轮真机验证发现，[#10](https://github.com/bluesky8318/cdp-anything/issues/10)）

- **Windows 路径**：pattern 的 binary / data_dir 候选支持 `%LOCALAPPDATA%` / `%APPDATA%` / `%PROGRAMFILES%` 等 `%VAR%` 占位（大小写不敏感；未定义的变量原样保留 → 不命中）。此前 binary 候选不做任何展开，内置 pattern 在 Windows 上全部显示 ✗。
- **pattern 的列表项写法**：`win:` 换行后 `  - 路径` 的写法此前被解析成空；现在与内联数组等价。
- **中文 Windows 的实例检测**：`tasklist` 的输出是 GBK，中文 exe 名（如 小豆芽.exe）匹配不上 → 按 UTF-8 解不出结果时再按 GBK 解一次。
- **Windows 上的版本提醒**：已安装版本改读 exe 的 ProductVersion（PowerShell）。此前恒为空，launch / doctor 的「版本不一致」提醒在 Windows 上从不出现。
- **`transport: pipe` 在 Windows 上动手前拒绝**：此前先拉起桥接进程、等 20 秒才报端口没就绪。管道桥接只支持 macOS / Linux。
- **`apps` 的浏览器型条目在线时显示 ○**：标记取错了字段，现按安装状态显示 ●。
- **`check-deps` 把已解绑的会话当活动会话**：detach 后的留档（带 `endedAt`）不再显示成「活动会话 … 后端 undefined」。
- **按 Windows 真机实测补 win 候选**：`doubao`（binary + data_dir，2.41.16，doctor 5/5）、`xiaodouya`（binary + data_dir，4.1.47，只验证到安装路径）、`workbuddy`（仅 data_dir，5.14.1；可执行文件候选未定）。其余 5 个桌面 app 在验证机上没装，仍无 win 候选。`docs/windows-verification.md` 更新为首轮结论 + 复验口径；README 的平台验证状态同步。

## [0.5.0] - 2026-12-25

### 新增

- MiniMax Design（`minimax-design`，4.0.24）：画布与聊天链路——targets / 画布节点清单（只读）/ 最新回复与生成状态（只读）/ 输入创作指令 / 发送并等生成完成 / 选中取消选中节点 / doctor 3/3。图片生成约 2 分钟且消耗配额；「整理」、删除节点、切换项目不收录。

### 修复

- `stop` / `launch` 请退实例时，一轮 Apple Event quit 不成功（app 正在退出流程里会取消 quit 事件，osascript 报「用户已取消」-128）不再立刻升级 SIGTERM：隔一拍重试一次，或等 app 自己退完。起因是 MiniMax Design 4.0.24：Browser.close 后调试口立刻关，进程却可能再拖几分钟才退。卡在系统「自动化」授权弹窗（超时）仍然不重试，原因原样带给调用方；重试仍不退出时照旧诚实报错并列出残留 pid。
- `stop` 失败时把 Apple Event quit 的失败原因（quitNote）带进提示，便于区分「没授权」与「app 不认」。
- `requestCdpClose` 成功发出 Browser.close 后也会关闭 WebSocket 连接：app 不认这条命令且不断开时，挂着的句柄曾让 CLI 打印完结果后停不住（实测挂约 3 分钟）。

## [0.4.0] - 2026-12-24

### 新增

- pattern 字段 `launch_env`：`launch` 时按 pattern 注入环境变量，只对这次调试实例生效，确认文案里会点名。用途是厂商自己留的环境变量条件——这仍算 CDP 通路。
- 「只走 CDP」定为铁律（[ADR-0003](docs/adr/0003-cdp-only-and-launch-env.md)）：打不开调试口的软件就是不支持，登记在 `patterns/registry.json` 的 `unsupported`（`apps` 会列出，`use` 直接报不支持），不引入无障碍树等旁路通道。首个条目：小米互联服务（超级小爱）4.0.5。
- `CHANGELOG.md`；版本号（`scripts/version.mjs`、`SKILL.md`、CHANGELOG）三处一致由测试守住。

### 变更

- WorkBuddy（国内版）在 5.14.0 上重新验证：厂商从 5.14.0 起剥离命令行调试开关，现在经 `launch_env`（`NODE_ENV=development`）打开调试口。开发态是另一套登录态，第一次 launch 后要登录一次，页面右上有性能浮层。

### 修复

- CI 自首个提交起没有真正跑过测试：Node 22–24 的 test runner 不认目录参数，测试命令改成 glob 写法；6 个依赖宿主平台的用例改成平台无关。`actions/checkout` / `actions/setup-node` 升到 v6。

### 流程

- `main` 由规则集保护：所有改动（包括维护者）经 PR 合入，CI 通过才能合并；新增 PR 模板与空白 issue 入口。

## [0.3.0] - 2026-12-24


### 新增

- 管道桥接 `transport: pipe`：只认 `--remote-debugging-pipe` 的 app（如 Figma）由桥接进程启动，并在注册端口上模拟 DevTools 端点（[ADR-0002](docs/adr/0002-debug-pipe-bridge-and-wake.md)）。
- pattern 字段 `default_target_filter` 与 `target_tiebreak: viewport`：多窗口 app 的默认 target 按声明选，选不出来就报错，不落到别的窗口。
- `wake` 命令：窗口被挡住时页面会停在 hidden、不再推进，`wake` 不抢焦点地让它继续。
- 新 pattern：小米云服务、豆包、ZCode、WorkBuddy（国内版）、WorkBuddy AI（国际版）、Figma。

### 变更

- `launch` / `stop` 加固：`stop` 先经 CDP 请 app 自己正常退出，恢复启动后等到进程出现才算完成；有歧义的 target 直接报错。

## [0.2.0] - 2026-12-23

### ⚠ 不兼容变更

- 仓库重构成单个 agent skill：不再发 npm 包、没有全局命令，入口是 `node <skill>/scripts/cdpa.mjs <命令>`。
- web-access skill 成为强依赖：浏览器经它那条已获授权的 CDP 连接操作，桌面 app 由本 skill 直连（[ADR-0001](docs/adr/0001-routing-proxy-vs-direct.md)）。

### 新增

- 按名字路由：`use <app>` / `doctor <app>`；注册表在 `~/.cdp-anything/registry.json`，端口在 9300–9399 段内分配。
- pattern 字段 `default_target`：声明省略 `--target` 时操作哪个窗口。
- 第一批真机 pattern：小豆芽（自己开调试口，永不 launch）、Chrome（经 web-access）。

0.1.0 是最初的 npm 包形态（注册表、端口分配、smart launch），已被 0.2.0 取代。

[Unreleased]: https://github.com/bluesky8318/cdp-anything/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/bluesky8318/cdp-anything/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.5.0...v1.0.0
[0.5.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.2.0...v0.3.0
