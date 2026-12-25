# ADR-0001 路由形态：常驻 proxy 还是逐命令直连

- 状态：**已采纳**（2026-12-22，方案 C：Electron 直连 + 名称路由，浏览器后端复用 web-access）。**2026-12-23 修订**：改为纯 skill 形态（无 npm 包、无全局命令，只面向 agent），web-access 由「浏览器后端的可选依赖」改为**强依赖**（未安装即停下并提示安装）——见下节「依赖说明」。**2026-12-25 再修订**：依赖口径由 [ADR-0005](0005-browser-backend-provider.md) 接管——浏览器后端需要的是本机的浏览器 CDP proxy（web-access 或 pp-ai-cli 提供都行），桌面 app 的命令不再以它为前置条件；下文「依赖说明」保留为当时的记录
- 日期：2026-12-22
- 关联迭代点：第 3 点（chrome / edge 注册制）、第 4 点（proxy 还是直连）
- 影响范围：`scripts/cdpa.mjs` 的命令解析、`scripts/cdp.mjs` 的连接层、`scripts/registry.mjs` 的注册模型、内置 pattern 的 frontmatter 字段

## 依赖说明：cdpa 依不依赖 web-access

**依赖，而且是强依赖。**（2026-12-23 修订：此前写的是「浏览器后端的可选依赖」；用户要求改为强依赖并写明白。）本仓库是纯 skill、没有 npm 包，所以这里的依赖指「另一个 skill 必须先装好」。

> 2026-12-25 起本节口径已由 [ADR-0005](0005-browser-backend-provider.md) 修订：只有浏览器型的命令依赖 proxy，且提供 proxy 的不限于 web-access（pp-ai-cli 也行）。下表是修订前的记录，保留备查。

| 用到什么 | 需要 web-access？ | 说明 |
|---|---|---|
| 安装本 skill（`npx skills add bluesky8318/cdp-anything -g`，全局） | 不需要 | 本 skill 自身零 npm 依赖，只用 Node 22+ 标准库 |
| 任何 `cdpa.mjs <命令>`（除 `help` / `version`） | **需要** | 未安装 → exit 2 并打印安装指引（`npx skills add eze-is/web-access -g`；装在别处则设 `CDPA_WEB_ACCESS_DIR`）。不自动安装、不静默跳过 |
| `scripts/check-deps.mjs` | **需要** | 同上，exit 2 |
| 桌面 app（Electron）的命令 | 技术上不经过它 | 连接由 `scripts/cdp.mjs` 直连 CDP 端口；但按强依赖规则，web-access 未安装时同样停下 |
| 浏览器（chrome / edge）的命令 | **需要，且要它在运行并已连接** | 操作经它的 proxy（默认 `http://127.0.0.1:3456`）；不直连、不回退。proxy 不在默认地址时设环境变量 `CDPA_WEB_ACCESS_PROXY`（只有 `scripts/webaccess.mjs` 的一个常量，所有模块共用） |
| `cdpa.mjs register chrome` | **需要** | 调它的 `scripts/check-deps.mjs` 申请一次授权 |

边界（不变）：只调用它的 `/health`、`/targets`、`/new`、`/close`、`/eval`、`/clickAt`、`/clickXY`、`/scroll`、`/screenshot`、`/frames`；从不调用 `/shutdown`，不改它的配置。它的 HTTP API 若变化，只改 `scripts/webaccess.mjs` 一个文件（`tests/runtime/webaccess.test.mjs` 用假 proxy 兜住请求形状）。查找顺序：`CDPA_WEB_ACCESS_DIR` → `~/.agents/skills/web-access` → `~/.claude/skills/web-access`（认 `scripts/check-deps.mjs`）。

这层依赖换来的：浏览器一条长连接只授权一次、多 agent 共享、cdpa 不必维护第二个常驻进程（见第五节）。

## 一、先把问题说准
现状不是「每个 app 通过 skill 描述来直连」。真实链路是：

```
skill（写给 agent 的说明书） → agent 敲 cdpa 命令 → cdpa 连该 app 的 CDP 端口 → 执行 → 断开
```

pattern 是数据文件，skill 里没有任何连接代码，连 CDP 的只有 `cdpa` 自己。所以真正要选的是一件事：

> **`cdpa` 命令与各 app 的 CDP 端点之间，要不要有一个常驻进程。**

另外，「让 agent 用名字而不是端口」是另一个独立问题（名称路由），无论选哪个方案都要做，见第八节。

## 二、决定答案的四条事实

### 事实 1：用户的日常浏览器只能 attach，永远不能 launch

Chrome 官方博客（[remote-debugging-port](https://developer.chrome.com/blog/remote-debugging-port)，2025-03）：从 Chrome 136 起，`--remote-debugging-port` 与 `--remote-debugging-pipe` 对**默认数据目录**不再生效，必须搭配 `--user-data-dir`。也就是说，带登录态的那个 Chrome 没法靠「重启注入参数」拿到调试口，只剩一条路：在运行的浏览器里打开 `chrome://inspect/#remote-debugging` 勾选允许（Chrome 144 起），然后 attach。

### 事实 2：授权弹窗是按「连接」弹的，不是按「命令」

Chrome 官方博客（[chrome-devtools-mcp-debug-your-browser-session](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session)）：「every time … requests a remote debugging session, Chrome will show a dialog to the user and ask for their permission」。

社区实测（[trycua/cua#5115](https://github.com/trycua/cua/pull/5115)，Chrome 155，逐项记录）：

| 动作 | 是否弹窗 |
|---|---|
| 第一条浏览器级 WebSocket（`/devtools/browser/<id>`） | **弹** |
| 同一条连接上 `Target.getTargets` / `createTarget` / `attachToTarget {flatten:true}` / `Runtime.evaluate`（多个 tab、多个 session） | 不弹 |
| 第二条并发的浏览器级 WebSocket | **弹**（点取消，新连接得 403，旧连接不受影响） |
| 断开后重连 | **弹** |
| 页面级连接 `/devtools/page/<id>` | 不弹，但直接 403 |
| 该模式下 `/json/version`、`/json/list` | 不提供，返回 404 |
| 已授权的连接闲置约 8 分钟 | 仍然有效，不弹 |

结论：**一条长连接 = 一次弹窗，之后随便用；逐命令直连 = 每条命令弹一次窗**。本机旁证：Chrome 159 的 9222 端口在监听、`DevToolsActivePort` 第 1 行就是 9222，但 `/json/*` 返回 404——与实测表最后一行吻合。cdpa 现在的 `attach`（先 GET `/json/version`）对日常浏览器永远失败，根因就在这里。

### 事实 3：Electron 没有这个弹窗

Electron 用启动参数开端口，走的是旧模式：`/json/*` 正常、连接不弹窗。本机小豆芽（9223）实测：`cdpa.mjs targets`、`cdpa.mjs eval` 逐命令直连即时返回。对 Electron 来说，**常驻进程在「授权」上没有任何收益**。

### 事实 4：这台机器上已经有一个长连接持有者

web-access skill 的 proxy（`127.0.0.1:3456`）已经把「一条长连接服务所有 agent」做完了：浏览器身份 = 用户数据目录、首次连接后 pin 身份、`Target.attachToTarget {flatten:true}` 多会话、端口守卫、闲置标签页清理、带实例身份校验的 `/shutdown`、独立的维护命令。体量：8 个脚本约 10 万字节源码 + 8 个测试文件约 18 万字节——这就是「自己做一个 proxy」的真实维护成本。

而且同一个浏览器实例上，**每多一个长连接持有者就多弹一次窗**。再做一个自己的 proxy 与它并存，用户会被弹两次。

## 三、候选方案

### 方案 A：全直连（名称路由，无常驻进程）

`cdpa --app <名字>` → 查注册表拿到端口 → 每条命令建一条连接、用完即断。

- 浏览器：**做不到**。每条命令弹一次授权窗。除非用户专门开一个带 `--user-data-dir` 的独立 profile（没有登录态，违背「用用户自己的浏览器」的初衷）。
- Electron：可行，就是现状。

### 方案 B：全 proxy（cdpa 自己的常驻进程，统一路由所有 app）

`cdpa proxy` 常驻，开一个本地 HTTP 口；CLI 与 skill 都只跟它说话；它对每个已注册 app 持有一条连接（浏览器一条、每个 Electron 一条），用扁平会话服务多 target。

- 浏览器：可行，一条连接一次弹窗。
- Electron：可行，但没有任何授权上的收益，只是「统一」。
- 代价（都是真实要写的代码，参考 web-access 的体量）：
  - 每个 app 的生命周期都要跟踪：用户自己重启了某个 Electron app，端口变了、会话死了，proxy 必须自己发现并重连；
  - 一个进程挂了，所有 agent 的所有 app 一起断；
  - 本机上多出一个「能用 HTTP 驱动全部 app + 登录态浏览器」的口子，Origin 校验、写操作限 POST、实例身份、优雅停机、忙时拒绝停机……全要自己再做一遍；
  - CLI 与 proxy 的版本漂移、升级要重启、残留进程、日志与 pid 文件；
  - 与 web-access 并存时浏览器被弹两次窗。

### 方案 C：混合——Electron 直连，浏览器借用现成的长连接（推荐）

- **Electron**：保持逐命令直连，不加任何常驻进程；补上名称路由（第八节）。
- **浏览器（chrome / edge）**：cdpa 增加一个 `backend` 概念。注册 `chrome` 时写的是 `backend: web-access`，之后 `cdpa <命令> --app chrome` 由 cdpa 把动词翻译成 web-access proxy 的 HTTP 调用。长连接、授权、多 agent 共享全部由它负责，cdpa 不再持有第二条连接。
- cdpa 在浏览器场景的价值不变：**一个入口、一套动词、一份注册表**，agent 不需要知道背后是谁；site 经验、doctor 检查点照常工作。

代价（如实列出）：浏览器后端的能力上限 = web-access 的 HTTP API。它有 targets / new / eval / click / clickAt / clickXY / screenshot / navigate / frames / setFiles / scroll / close；**没有**原生按键事件（`cdpa.mjs key`）、可访问性树（`cdpa.mjs ax`）、裸 CDP 透传。这三项在浏览器后端上要么用 `eval` 模拟（文本输入可以，全局快捷键不行），要么标记为不支持。

## 四、对比

| 维度 | A 全直连 | B 全 proxy | C 混合 |
|---|---|---|---|
| Electron 授权弹窗 | 无 | 无 | 无 |
| 浏览器可用性 | ✘ 每条命令弹窗 | ✔ 一条连接一次弹窗 | ✔ 一条连接一次弹窗 |
| 与 web-access 并存 | 不冲突 | 浏览器弹两次窗 | 同一条连接，不重复弹 |
| 多 agent 共享一条连接 | ✘（浏览器场景不成立） | ✔ | 浏览器 ✔ / Electron 各自直连（本来就不需要） |
| 新增故障域 | 无 | 常驻进程 + 版本漂移 + 残留进程 | 无（依赖的是已存在的服务） |
| 新增安全面 | 无 | 一个能驱动全部 app 的本地 HTTP 口 | 无新增 |
| 新写代码量（估） | 名称路由约 150 行 | 名称路由 + proxy 本体 + 维护命令 + 测试，数千行 | 名称路由 + 后端适配层，约 400 行 |
| 浏览器能力上限 | — | 完整 CDP | 受 web-access API 限制（缺 key / ax / 透传） |
| 契合「零依赖、CLI-first、fail loudly」 | 最契合 | 偏重 | 契合 |

## 五、推荐 C，理由

1. **按事实 3，Electron 不需要 proxy**；为它加常驻进程是纯成本。
2. **按事实 2，浏览器必须有且最好只有一个长连接持有者**；按事实 4，它已经存在。cdpa 复用它，比自己再做一个更快、更稳、更少弹窗。
3. B 的收益（跨命令持有状态、集中编排）目前没有需求：`cdpa` 的每条命令本来就是自洽的多步操作（定位 → 操作 → 验证），不依赖上一次连接留下的句柄。
4. C 把风险留了退路：适配层是一个很薄的接口（`backend.direct` / `backend.web-access`），将来真要换 B，只换这一个文件。

## 六、什么时候该改选（触发条件，写死）

出现以下任一条，重开本 ADR：

1. 需要跨命令持有状态：事件订阅、网络拦截、拖拽中途停顿、`Runtime` 对象句柄——且无法在单条命令内完成。
2. 一台机器要同时编排 5 个以上 Electron app 并要求共享会话或集中限流。
3. Electron 也开始逐连接弹授权（Chromium 的授权策略下沉到 Electron）——每次升级 Electron 应用后留意。
4. 目标机器上没有 web-access → 已不适用：2026-12-23 起 web-access 是强依赖，未安装时停下并提示用户安装，不再提供 cdpa 自带连接保持器的备选。（2026-12-25 再修订：没有 web-access 但有 pp-ai-cli 时浏览器后端照常可用，见 ADR-0005。）
5. 浏览器后端的能力缺口（key / ax / 透传）在实际 pattern 里反复出现，且 web-access 不打算补端点。

## 七、浏览器注册制怎么落（迭代点 3）

目标：agent 只需说「注册 chrome」，cdpa 完成「申请权限 + attach」，agent 全程不碰端口、不碰 CDP。

### 注册表与 pattern

内置两份 pattern（随包发布，不靠用户本地文件）：

```yaml
# patterns/app_chrome.md（示意）
---
app: chrome
kind: browser            # 浏览器型：永不 launch
attach_only: true
backend: web-access      # 连接由谁持有
data_dir:                # 浏览器身份 = 用户数据目录（含 Local State 的那一层）
  darwin: ~/Library/Application Support/Google/Chrome
  linux: ~/.config/google-chrome
  win32: %LOCALAPPDATA%/Google/Chrome/User Data
verified_app_version: <真机验证后填写>
updated: <日期>
---
```

`app_edge.md` 同构，数据目录取 web-access 已写好的平台路径：darwin `~/Library/Application Support/Microsoft Edge`、linux `~/.config/microsoft-edge`、win32 `%LOCALAPPDATA%/Microsoft/Edge/User Data`；授权入口是 `edge://inspect/#remote-debugging`。

注册表里浏览器条目**没有固定端口**（端口由浏览器每次启动时写进 `DevToolsActivePort`，会变）：

```json
{ "chrome": { "backend": "web-access", "proxy": "http://127.0.0.1:3456", "registeredAt": "…", "verifiedAt": "…" } }
```

### `cdpa.mjs register chrome` 的流程

1. **定位数据目录**：按平台路径检查存在且含 `Local State`。不存在 → 明确报错「未检测到 Chrome」，退出 1。
2. **看浏览器是否已开远程调试**（只读文件 + TCP 探测，不建 WebSocket、不弹窗）：读 `<数据目录>/DevToolsActivePort` 第 1 行的端口，探测是否在监听。没有文件或端口没监听 → 打印「地址栏打开 chrome://inspect/#remote-debugging，勾选 Allow remote debugging for this browser instance」，退出 1。
3. **申请权限（唯一一次弹窗）**：运行 web-access 的前置检查 `node <web-access skill>/scripts/check-deps.mjs --browser <数据目录>`——已有 proxy 就复用，没有就拉起并连接；此时浏览器弹一次 Allow，用户点允许。
4. **验证连接**：`GET /health` 必须 `status: ok` 且 `connected: true`，否则注册失败（不信 exit 0，也不把「服务在跑」当成「连接有效」）。
5. **写注册表**，然后自动跑 `cdpa.mjs doctor chrome`（检查点：health 已连接；`/targets` 能列出；`/eval` 执行 `navigator.userAgent` 返回含 Chrome）。

之后的一切都是 `cdpa <命令> --app chrome`，由适配层翻译：

| cdpa 动词 | web-access API |
|---|---|
| `targets` | `GET /targets` |
| `eval --target` | `POST /eval?target=`（body 为表达式） |
| `click`（选择器） | `POST /click?target=` |
| `clickAt` / `clickXY` | `POST /clickAt` / `GET /clickXY` |
| `screenshot -o` | `GET /screenshot?target=&file=` |
| `frames` | `GET /frames?target=` |
| `scroll` | `GET /scroll?target=&y=` |
| `type`（向输入框写值） | 用 `eval` 模拟 |
| `key` / `ax` | **不支持**，明确报错并指向 web-access skill |

### 两个实现取舍

- **cdpa 怎么找到 web-access**：优先 `CDPA_WEB_ACCESS_DIR` 环境变量 → 常见技能目录（`~/.agents/skills/web-access`、`~/.claude/skills/web-access`）；都找不到时不猜，改为检查 proxy 是否已在 `127.0.0.1:3456` 运行，没运行就打印需要执行的那一条命令。不在 package.json 里加任何依赖。
- **Chrome 与 Edge 同时用**：web-access 一个实例只 pin 一个浏览器（配置里只有一个 `WEB_ACCESS_BROWSER`）。同时用两个浏览器需要第二个实例（`CDP_PROXY_PORT` 换端口）加独立配置，并用 `CDPA_WEB_ACCESS_PROXY` 指向新端口——**未验证**。本机只装了 Chrome，首版只保证单浏览器。

## 八、名称路由（无论选哪个都要做）

让 skill 和 agent 彻底不写端口：

```bash
cdpa.mjs targets --app obsidian        # 单次指定
cdpa.mjs use obsidian                 # 或：写进会话，后续命令默认用它
cdpa.mjs eval 'document.title'        # 不带 --target 时按 pattern 的 targets_topology 选主窗口
```

内部 `resolveApp(name)`：

1. 注册表（内置 + 用户，同名用户优先）→ 得到 `backend`。
2. `backend: direct`（Electron）→ 用注册端口探活；不在线时按 pattern 里的用户数据目录读 `DevToolsActivePort` 兜底一次；仍不在线 → 报错并给出下一步（launch 需确认）。
3. `backend: web-access` → `GET /health`，`connected` 必须为 true。
4. 主窗口选择改用 pattern 的 `targets_topology`，不再固定取 `pages[0]`（这是首轮评估列出的问题 4）。

## 九、没验证的、有风险的

- **Edge 本机未安装**，以上 Edge 内容来自 web-access 源码里的平台路径与官方授权入口名称，**未真机验证**。按铁律 4，`patterns/app_edge.md` 在真机 doctor 全绿之前不进 `patterns/`。
- 「每条新连接弹一次窗」的逐项数据来自社区在 Chrome 155 上的实测，本机 159 只有旁证（404 + 端口文件一致），没有主动连过用户的 Chrome（会弹窗，且用户规则是浏览器任务走 web-access）。
- `DevToolsActivePort` 在 app 退出后残留，只读文件不够，必须配合 TCP 探活。
- 首轮评估的其它问题（launch 的「在跑无端口 → 退出重启注入」未实现、`doctor --json` 退出码、register 不接 doctor、原子操作弱）不在本 ADR 范围，按首轮建议顺序排在后面。

## 十、需要你拍板

1. **路由形态**：C 混合（推荐）／ B 全 proxy ／ A 全直连。
2. **浏览器后端**：复用 web-access（推荐）／ cdpa 自带只做透传的连接保持器。
3. **首批范围**：名称路由 + Chrome 注册先落；Edge 只写设计与代码路径，pattern 标注「未真机验证」不随包发布。

**拍板结果（2026-12-22）**：方案 C。浏览器后端复用 web-access——用户原话「依赖也没问题，写明白就可以」，见上文「依赖说明」。首批范围：名称路由 + Chrome 注册；Edge 只保留设计与代码路径，pattern 不随包发布（本机未安装，未真机验证）。

**2026-12-23 修订**：用户要求不走 npm、不做 CLI、采用 web-access 同款形态（只给 agent 用），并把 web-access 写成强依赖——未安装时提示用户安装。形态从「npm 包 + 独立 skill」改为「仓库即 skill，入口 `node <skill>/scripts/cdpa.mjs`」，版本 0.2.0。
