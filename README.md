# CDP-Anything

> 让 agent 经 CDP 操作一切 Chromium 内核软件：Electron 桌面 app + 浏览器。

大部分桌面端 app 底层是 Electron（即 Chromium），启动参数加上 `--remote-debugging-port` 就能经 CDP（Chrome DevTools Protocol）操作它的 UI——零编译、零逆向。浏览器本身就是 Chromium，接入已获授权的调试连接即可。**CDP 通达一切 Chromium 应用。**

## 它是什么

一个**只给 agent 用的 skill**（照 [web-access](https://github.com/eze-is/web-access) 的形态）：仓库根目录就是 skill，没有 npm 包、没有全局命令，人不需要安装任何东西。三件套都在这一个目录里：

| 组成 | 在哪 | 做什么 |
|---|---|---|
| 入口脚本 | `scripts/cdpa.mjs` | agent 用 `node <skill>/scripts/cdpa.mjs <命令>` 调用：生命周期（launch / attach / detach）、CDP 原子操作、doctor 检查点 |
| 说明书 | `SKILL.md` + `references/` | 何时用、纪律（launch 须确认、失败回退、验证后回写）、命令速查 |
| pattern | `patterns/` | 每软件的经验：拓扑、语义操作、检查点、坑；agent 读、doctor 校验 |

## 给 agent 安装

装到**用户级全局**：本 skill 操作的是本机环境（调试口、进程、`~/.cdp-anything/`），不属于任何单个项目——全局装一次，任何项目里的 agent 都能用。

```bash
npx skills add bluesky8318/cdp-anything -g
```

`main` 上的每个提交都是一个发版（提交与 tag 一一对应），所以这条命令装到的永远是最新版；要试还没发版的改动，把地址写成 `bluesky8318/cdp-anything@develop`。

依赖两样：

- **Node 22+**：只用标准库，零 npm 依赖。
- **浏览器型命令需要一个浏览器 CDP proxy**（提供它的叫 provider，本机装了哪个用哪个）：[web-access](https://github.com/eze-is/web-access) skill（公开可装）或 pp-ai-cli（内置同款 HTTP API 的 proxy）。桌面 app 由本 skill 直连 CDP，**不需要**它。本机一个都没有时，只有浏览器型的命令停下（exit 2）并打印安装指引，由用户决定是否安装：

  ```bash
  npx skills add eze-is/web-access -g
  ```

  proxy 不在默认地址（`127.0.0.1:3456`，比如跑了第二个实例）时设 `CDPA_WEB_ACCESS_PROXY`；web-access 装在别的目录时设 `CDPA_WEB_ACCESS_DIR`，pp-ai-cli 不在 PATH 里时设 `CDPA_PP_AI_CLI` 指向它的可执行文件。选型见 [ADR-0005](docs/adr/0005-browser-backend-provider.md)。

## 30 秒看懂

下文 `cdpa.mjs …` 即 `node <skill>/scripts/cdpa.mjs …`。

```bash
cdpa.mjs apps                        # 已注册软件：端口 / 后端、在线状态、pattern 来源
cdpa.mjs use xiaodouya              # 按名字切到某软件（小豆芽是内置 pattern），之后不用再写端口
cdpa.mjs targets                     # 认窗口 / tab
cdpa.mjs eval 'document.title'       # 读状态（桌面 app 默认作用于主窗口）
cdpa.mjs doctor xiaodouya           # 跑 pattern 检查点，输出 n/n passed

cdpa.mjs launch doubao               # 没开调试口的桌面 app：确认后带参数冷启动（已运行的会先请它退出）
cdpa.mjs use doubao                   # 豆包这类 agent：之后按 pattern 的「派发一个任务并等它完成」发任务、读回复
cdpa.mjs detach doubao               # 用完解绑：实例常驻（进程与调试口不动），下次直接复用

cdpa.mjs launch figma                # 只认调试管道的 app（Figma）：确认后由桥接进程带管道启动，端口照常
cdpa.mjs wake --hold 5000 &          # 窗口被挡住时页面不推进：先让页面按可见运行（后台保持 5 秒），不抢焦点
cdpa.mjs screenshot -o /tmp/figma.png && cdpa.mjs detach figma

cdpa.mjs register chrome             # 浏览器首次：申请一次授权 + 真机验证（需要浏览器 CDP proxy：web-access 或 pp-ai-cli）
cdpa.mjs eval --app chrome --target <id|url|title> 'document.title'
```

## 现在支持哪些软件

| 软件 | 类型 | pattern 里验证过的操作 | 验证版本 | 备注 |
|---|---|---|---|---|
| 小豆芽 | `xiaodouya` | 账号清单与筛选、导航分组、读内嵌的平台后台页面 | 4.2.49 | 自己开调试口（attach_only），cdpa 永不 launch |
| 小米云服务 | `micloud` | 云相册：按月读照片数与清单、相册清单、预览详情（只读） | 3.0.2 | 模块页是独立 webview，要指定 `--target` |
| 豆包 | `doubao` | 派发任务、等完成、读回复、运行中停止、切换会话 | 2.40.20 | 对话模式；agent 类，发送消耗额度 |
| ZCode | `zcode` | 派发任务、排队、停止、读回复 | 4.2.1 | agent 类，发送消耗额度 |
| WorkBuddy AI（国际版） | `workbuddy-ai` | 派发任务、等完成、读回复、运行中停止、切换会话 | 5.12.5 | agent 类，发送消耗额度 |
| WorkBuddy（国内版） | `workbuddy` | 同上（在 5.14.0 开发态上验证过） | 5.14.0 | **5.14.0 起厂商剥离了命令行调试开关**，只在 `NODE_ENV=development` 下保留——pattern 用 `launch_env` 打开调试口；调试实例是另一套登录态，第一次 launch 后要在里面登录一次（之后不用）。见 pattern |
| Figma | `figma` | 读首页状态、首页搜索、打开文件并截图、关标签（全部只读） | 126.13.7 | 只认 `--remote-debugging-pipe`（`transport: pipe`，只能 launch）；窗口被挡住时要先 `wake`；不收录任何写入操作 |
| MiniMax Design | `minimax-design` | 读画布节点清单、读回复与生成状态、输入并发送创作指令、等生成完成、选中节点（画布内容为用户创作数据，只做指派的任务） | 4.0.24 | 图片生成约 2 分钟且消耗配额；「整理」/删节点/切项目不收录 |
| Chrome | `chrome` | 经本机浏览器 CDP proxy 操作指定 tab | — | 浏览器型，注册时弹一次授权窗 |

其它 Chromium 内核软件按 [DISCOVER.md](DISCOVER.md) 自己产出 pattern。**本项目只走 CDP**：打不开调试口的软件就是不支持，不换系统无障碍树等旁路通道（[ADR-0003](docs/adr/0003-cdp-only-and-launch-env.md)）。

`cdpa.mjs apps` 区分安装状态：● 在线（调试口可连）/ ○ 已安装未运行 / ✗ 未安装。安装判定是一条四级链：注册表实测路径（`cdpa.mjs register <app> --binary <可执行文件路径>` 录入，装在非默认位置时用它）→ pattern 的 binary 惯例候选 → data_dir 数据目录（推断「装过 / 用过」，卸载可能残留）→ 全都没有即 ✗。○ 后标注依据；launch 只认真实可执行文件，只找到数据目录时会拒绝并指引 `--binary`。

已知不支持：小米互联服务（超级小爱，`com.xiaomi.hyperConnect`）——4.0.5 的打包版拒绝调试参数与调试管道，没有环境变量例外（2026-12-24 读它的主进程代码确认）。登记在 `patterns/registry.json` 的 `unsupported`：`cdpa.mjs apps` 会列出，`cdpa.mjs use` 直接报「不支持 CDP」。

### 平台验证状态

- **darwin（macOS）**：上表全部真机验证过（「验证版本」即真机版本）。
- **linux**：CI（ubuntu runner）跑通全部单测；真实桌面环境未验。
- **windows**：**首轮真机验证已通过**（2026-12-25，Windows 11 专业版 x64 + Node 26.15.1；完整报告见 [issue #10](https://github.com/bluesky8318/cdp-anything/issues/10)，结论与复验口径见 [docs/windows-verification.md](docs/windows-verification.md)）：单测 fail = 0；Edge 隔离实例（`--user-data-dir` 指到临时目录）带 `--remote-debugging-port` 启动后 attach → targets → eval → screenshot → detach（纯解绑）全流程；`apps` 三态；launch 的确认 / 请退重启（`tasklist` 实例检测，含中文 exe 名）/ 冷启动 / 在线复用 / 端口顺延 / `launch_env` 注入——请退重启这一步是在假 CDP exe 上验证的（与真实 app 同一条代码路径），真实 Electron 应用的请退重启未验；`transport: pipe` 在 Windows 上直接拒绝（只支持 macOS / Linux）。内置 app 里只有 `doubao`（2.41.16）在 Windows 上跑过 CDP 操作（doctor 5/5）；`xiaodouya`（4.1.47）与 `workbuddy`（5.14.1）只验证到安装路径（win 候选已按真机实测写入 pattern）；其余 5 个桌面 app 在那台机器上没装，仍没有 win 候选。

## 目录

| 位置 | 内容 |
|---|---|
| `SKILL.md` | agent 入口：前置检查、纪律、工作流 |
| `scripts/cdpa.mjs` | 命令入口（解析参数、分发） |
| `scripts/check-deps.mjs` | 前置检查：Node 版本、浏览器后端的 provider 是哪个（web-access / pp-ai-cli / 未检测到）、当前会话 |
| `scripts/cdp.mjs` | CDP 连接层（唯一真正开口说话的模块） |
| `scripts/lifecycle.mjs` / `registry.mjs` / `resolve.mjs` | 会话与启停 / 注册表与端口 / 名称路由（名字 → 直连端口或浏览器 CDP proxy） |
| `scripts/webaccess.mjs` / `browser.mjs` | 浏览器后端：proxy HTTP API 适配（以 web-access 的为准）/ provider 发现与拉起、数据目录与授权流程 |
| `scripts/pattern.mjs` / `doctor.mjs` / `discover.mjs` / `validate.mjs` | pattern 解析 / 检查点 / 采集草稿 / 格式校验 |
| `scripts/keys.mjs` / `selectors.mjs` | 按键名与修饰键 → 真实 CDP 按键事件；`text=` 文本选择器定位 |
| `scripts/paths.mjs` / `version.mjs` | 配置目录与版本号的唯一出处 |
| `scripts/pipedaemon.mjs` | 管道桥接进程：以子进程方式启动只认 `--remote-debugging-pipe` 的 app（`transport: pipe`），持有管道并在注册端口上模拟 DevTools 端点 |
| `patterns/` | 内置 pattern（`app_<app>.md`、`site_<domain>.md`）与 `registry.json`；现有：`chrome`（浏览器型）、`xiaodouya`（小豆芽）、`micloud`（小米云服务）、`doubao`（豆包）、`zcode`、`workbuddy-ai`、`workbuddy`、`figma` |
| `references/` | 按需加载：命令速查、生命周期、pattern 纪律、discover 清单、故障排查 |
| `templates/` | 新 pattern 骨架 |
| `docs/` | pattern 规范、安全说明、架构决策记录（ADR）、Windows 真机验证手册 |
| `tests/` | 单测：`node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'` |

配置目录 `~/.cdp-anything/`：`registry.json`（用户注册表）、`session.json`（当前会话）、`patterns/`（本地 pattern，同名优先于内置）、`discover/`（采集草稿）、`pipe-<app>.log`（管道桥接进程的日志）。`CDPA_HOME` 可整体换位置。

## 与既有路线的关系

| 路线 | 盲区 | 本项目 |
|---|---|---|
| 截图 + 坐标点击（GUI agent） | 像素交互脆弱、无结构化反馈 | 结构化命令 + JSON 反馈 + 程序化验证 |
| 源码分析生成 CLI（[CLI-Anything](https://github.com/HKUDS/CLI-Anything)） | 依赖源码，闭源 app 进不去 | 零源码依赖，接入成本 = 写一份 markdown |
| 官方 API/CLI | 大多数桌面 app 没有 | 直接操作现有 UI，等官方不如自己通 |

浏览器为什么不直连、为什么复用一条常驻连接，见 [ADR-0001](docs/adr/0001-routing-proxy-vs-direct.md)；proxy 由谁提供（web-access 或 pp-ai-cli）、哪些命令依赖它，见 [ADR-0005](docs/adr/0005-browser-backend-provider.md)。
只认调试管道的 app 怎么接（管道桥接）、默认 target 的过滤 / 决胜规则、窗口被挡住时的 `wake`，见 [ADR-0002](docs/adr/0002-debug-pipe-bridge-and-wake.md)。

## 安全须知

开调试端口 = 本机任意进程可完全控制该 app（读数据、执行 JS）。CDP 只绑 127.0.0.1，风险限于本机，但仍请：launch 用完即 `detach` 解绑（2026-12-25 起实例常驻：进程与调试口保持运行，复用免重启）——调试口开着风险就在，敏感 app 用完请手动完全退出；敏感 app 只做只读操作。详见 [SECURITY.md](SECURITY.md) 与 [docs/security-notes.md](docs/security-notes.md)。**仅供自动化你自己的设备与账号。**

## 文档

- [SKILL.md](SKILL.md) —— agent 使用入口
- [DISCOVER.md](DISCOVER.md) —— 为新软件接入 pattern 的方法论（七阶段 SOP）
- [docs/pattern-spec.md](docs/pattern-spec.md) —— pattern 文件规范
- [docs/adr/0001-routing-proxy-vs-direct.md](docs/adr/0001-routing-proxy-vs-direct.md) —— 路由形态选型（常驻 proxy vs 直连）、浏览器注册制；其中对 web-access 的依赖口径已由 ADR-0005 修订
- [docs/adr/0002-debug-pipe-bridge-and-wake.md](docs/adr/0002-debug-pipe-bridge-and-wake.md) —— 调试管道桥接（transport: pipe）、默认 target 的过滤 / 决胜规则、wake
- [docs/adr/0003-cdp-only-and-launch-env.md](docs/adr/0003-cdp-only-and-launch-env.md) —— 只走 CDP（打不开调试口就登记为不支持，不换通道）、pattern 的 `launch_env`
- [docs/adr/0004-release-process-main-develop.md](docs/adr/0004-release-process-main-develop.md) —— 发布流程：main 只收发版、功能走 develop、合并须经用户批准、自动打 tag 与回合
- [docs/adr/0005-browser-backend-provider.md](docs/adr/0005-browser-backend-provider.md) —— 浏览器后端的 provider：proxy 由 web-access 或 pp-ai-cli 哪个提供都行，桌面 app 的命令不依赖
- [docs/windows-verification.md](docs/windows-verification.md) —— Windows 真机验证手册：按层执行、以 issue 反馈结果
- [CONTRIBUTING.md](CONTRIBUTING.md) —— 贡献指南：功能改动经 PR 进 `develop`，`main` 只收发版；合并须经维护者批准；pattern PR 须附真机 doctor 全绿输出
- [CHANGELOG.md](CHANGELOG.md) —— 每个版本改了什么

## 致谢

- [eze-is/web-access](https://github.com/eze-is/web-access) —— 浏览器通道的形态与连接来源，浏览器后端 HTTP API 的参考实现（provider 之一）
- [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything)（Apache-2.0）—— 方法论与质量铁律的参照

## 许可

[MIT](LICENSE)
