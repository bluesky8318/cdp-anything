# CDP-Anything

> 让 agent 经 CDP 操作一切 Chromium 内核软件：Electron 桌面 app + 浏览器。

大部分桌面端 app 底层是 Electron（即 Chromium），启动参数加上 `--remote-debugging-port` 就能经 CDP（Chrome DevTools Protocol）操作它的 UI——零编译、零逆向。浏览器本身就是 Chromium，接入已获授权的调试连接即可。**CDP 通达一切 Chromium 应用。**

## 它是什么

一个**只给 agent 用的 skill**（照 [web-access](https://github.com/eze-is/web-access) 的形态）：仓库根目录就是 skill，没有 npm 包、没有全局命令，人不需要安装任何东西。三件套都在这一个目录里：

| 组成 | 在哪 | 做什么 |
|---|---|---|
| 入口脚本 | `scripts/cdpa.mjs` | agent 用 `node <skill>/scripts/cdpa.mjs <命令>` 调用：生命周期（launch / attach / stop）、CDP 原子操作、doctor 检查点 |
| 说明书 | `SKILL.md` + `references/` | 何时用、纪律（launch 须确认、失败回退、验证后回写）、命令速查 |
| pattern | `patterns/` | 每软件的经验：拓扑、语义操作、检查点、坑；agent 读、doctor 校验 |

## 给 agent 安装

```bash
npx skills add bluesky8318/cdp-anything
```

依赖两样：

- **Node 22+**：只用标准库，零 npm 依赖。
- **web-access skill（强依赖）**：浏览器后端经它的 proxy 操作；桌面 app 虽由本 skill 直连 CDP，同样以它为前置条件。未安装时所有命令停下（exit 2）并打印安装指引，由用户决定是否安装： proxy 不在默认地址（`127.0.0.1:3456`，比如跑了第二个实例）时设 `CDPA_WEB_ACCESS_PROXY`。

  ```bash
  npx skills add eze-is/web-access
  ```

## 30 秒看懂

下文 `cdpa.mjs …` 即 `node <skill>/scripts/cdpa.mjs …`。

```bash
cdpa.mjs apps                        # 已注册软件：端口 / 后端、在线状态、pattern 来源
cdpa.mjs use xiaodouya              # 按名字切到某软件（小豆芽是内置 pattern），之后不用再写端口
cdpa.mjs targets                     # 认窗口 / tab
cdpa.mjs eval 'document.title'       # 读状态（桌面 app 默认作用于主窗口）
cdpa.mjs doctor xiaodouya           # 跑 pattern 检查点，输出 n/n passed

cdpa.mjs register chrome             # 浏览器首次：申请一次授权 + 真机验证（需要 web-access）
cdpa.mjs eval --app chrome --target <id|url|title> 'document.title'

cdpa.mjs launch <你注册的桌面 app>   # 智能启动（执行前确认）；用完 cdpa.mjs stop 还原
```

## 目录

| 位置 | 内容 |
|---|---|
| `SKILL.md` | agent 入口：前置检查、纪律、工作流 |
| `scripts/cdpa.mjs` | 命令入口（解析参数、分发） |
| `scripts/check-deps.mjs` | 前置检查：Node 版本、web-access 是否安装、当前会话 |
| `scripts/cdp.mjs` | CDP 连接层（唯一真正开口说话的模块） |
| `scripts/lifecycle.mjs` / `registry.mjs` / `resolve.mjs` | 会话与启停 / 注册表与端口 / 名称路由（名字 → 直连端口或 web-access proxy） |
| `scripts/webaccess.mjs` / `browser.mjs` | 浏览器后端：web-access HTTP API 适配 / 数据目录与授权流程 |
| `scripts/pattern.mjs` / `doctor.mjs` / `discover.mjs` / `validate.mjs` | pattern 解析 / 检查点 / 采集草稿 / 格式校验 |
| `scripts/keys.mjs` / `selectors.mjs` | 按键名与修饰键 → 真实 CDP 按键事件；`text=` 文本选择器定位 |
| `scripts/paths.mjs` / `version.mjs` | 配置目录与版本号的唯一出处 |
| `patterns/` | 内置 pattern（`app_<app>.md`、`site_<domain>.md`）与 `registry.json`；现有：`chrome`（浏览器型）、`xiaodouya`（小豆芽，桌面型） |
| `references/` | 按需加载：命令速查、生命周期、pattern 纪律、discover 清单、故障排查 |
| `templates/` | 新 pattern 骨架 |
| `docs/` | pattern 规范、安全说明、架构决策记录（ADR） |
| `tests/` | 单测：`node --test tests/runtime/ tests/patterns/` |

配置目录 `~/.cdp-anything/`：`registry.json`（用户注册表）、`session.json`（当前会话）、`patterns/`（本地 pattern，同名优先于内置）、`discover/`（采集草稿）。`CDPA_HOME` 可整体换位置。

## 与既有路线的关系

| 路线 | 盲区 | 本项目 |
|---|---|---|
| 截图 + 坐标点击（GUI agent） | 像素交互脆弱、无结构化反馈 | 结构化命令 + JSON 反馈 + 程序化验证 |
| 源码分析生成 CLI（[CLI-Anything](https://github.com/HKUDS/CLI-Anything)） | 依赖源码，闭源 app 进不去 | 零源码依赖，接入成本 = 写一份 markdown |
| 官方 API/CLI | 大多数桌面 app 没有 | 直接操作现有 UI，等官方不如自己通 |

浏览器为什么不直连、为什么复用 web-access 的连接，见 [ADR-0001](docs/adr/0001-routing-proxy-vs-direct.md)。

## 安全须知

开调试端口 = 本机任意进程可完全控制该 app（读数据、执行 JS）。CDP 只绑 127.0.0.1，风险限于本机，但仍请：launch 用完即 `stop` 还原；敏感 app 只做只读操作。详见 [SECURITY.md](SECURITY.md) 与 [docs/security-notes.md](docs/security-notes.md)。**仅供自动化你自己的设备与账号。**

## 文档

- [SKILL.md](SKILL.md) —— agent 使用入口
- [DISCOVER.md](DISCOVER.md) —— 为新软件接入 pattern 的方法论（七阶段 SOP）
- [docs/pattern-spec.md](docs/pattern-spec.md) —— pattern 文件规范
- [docs/adr/0001-routing-proxy-vs-direct.md](docs/adr/0001-routing-proxy-vs-direct.md) —— 路由形态选型（常驻 proxy vs 直连）、浏览器注册制、对 web-access 的依赖说明
- [CONTRIBUTING.md](CONTRIBUTING.md) —— 贡献指南（pattern PR 须附真机 doctor 全绿输出）

## 致谢

- [eze-is/web-access](https://github.com/eze-is/web-access) —— 浏览器通道的形态与连接来源，也是本 skill 的强依赖
- [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything)（Apache-2.0）—— 方法论与质量铁律的参照

## 许可

[MIT](LICENSE)
