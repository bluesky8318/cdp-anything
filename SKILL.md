---
name: cdp-anything
description: >
  操作 Chromium 内核软件（Electron 桌面 app 与浏览器）时使用：经 CDP 直接读写 UI、执行 JS、
  真实手势点击、截图验证。触发场景：要求操作桌面应用界面（如小豆芽、小米云服务、豆包、ZCode、Figma 等
  无官方 CLI 的 app）、给豆包 / ZCode / WorkBuddy 这类桌面 agent 派任务并取回结果、为无 API 的
  软件做流程自动化、或提到 cdpa / CDP / remote-debugging。
  浏览器任务优先直接用 web-access skill；需要与桌面 app 同一套入口时才用本 skill 的浏览器后端。
license: MIT
metadata:
  author: bluesky8318
  version: "1.0.0"
  github: https://github.com/bluesky8318/cdp-anything
---

# cdp-anything skill

只面向 agent：本仓库就是 skill，没有全局命令、不走 npm。执行入口是脚本，下文简写 `cdpa.mjs <命令>`（路径替换为实际 skill 路径）：

```bash
node "<skill 目录>/scripts/cdpa.mjs" <命令>
```

原则：**脚本执行、agent 指挥**、**launch 从严**、**fail loudly**、**验证输出**。

## 浏览器后端与它的 provider

浏览器型软件（chrome 等浏览器，`backend: web-access`）经**本机的浏览器 CDP proxy** 操作。提供 proxy 的叫 provider，本机装了哪个就用哪个（都装了时 pp-ai-cli 在前，顺序只是 `scripts/browser.mjs` 里的一行）：

- **web-access skill**（公开可装，HTTP API 以它为准）：[eze-is/web-access](https://github.com/eze-is/web-access)
- **pp-ai-cli**（内置同款 HTTP API 的 proxy）：放进 PATH 或 `~/.bun/bin` 就会被自动发现；装在别处用环境变量 `CDPA_PP_AI_CLI` 指向它的可执行文件

桌面 app（Electron 直连 CDP）的命令**不需要**任何 provider；proxy 已经在跑并已连接时也不需要（不管是谁拉起的）。本机一个 provider 都没有、proxy 又没在跑时，只有浏览器型的命令停下（exit 2）并打印安装指引——**把指引原样告诉用户、请用户安装，不要自己装、不要绕过**：

```bash
npx skills add eze-is/web-access -g
```

web-access 装在别的目录时，设置环境变量 `CDPA_WEB_ACCESS_DIR` 指向它（里面应有 `scripts/check-deps.mjs`）。默认查找：`~/.agents/skills/web-access`、`~/.claude/skills/web-access`。选型见 [docs/adr/0005-browser-backend-provider.md](docs/adr/0005-browser-backend-provider.md)。

## 前置检查（每次会话第一步）

```bash
node "${CLAUDE_SKILL_DIR}/scripts/check-deps.mjs"   # 把 ${CLAUDE_SKILL_DIR} 替换为实际 skill 路径
```

退出码：`0` 检查完成（没有浏览器后端 provider 也算完成，输出里会写明「浏览器后端：未检测到」）；`1` Node 版本过低等环境问题（按输出处理）。看到「未检测到」而这次任务要操作浏览器型软件：按输出里的指引请用户任装其一后重试；只操作桌面 app 则不受影响。检查通过后，在回复里向用户说明：这次会操作哪些 app；浏览器首次使用会弹一次授权窗。

## 生命周期纪律

- **按名字，不碰端口**：已注册的软件用 `cdpa.mjs use <app>` 切过去，或任意命令加 `--app <app>`；只有「有调试端口但没注册」的目标才用 `cdpa.mjs attach <端口> --app <名称>`（零侵入）
- **浏览器走 web-access**：chrome / edge 是浏览器型（`backend: web-access`）。首次 `cdpa.mjs register chrome` 会弹**一次**浏览器授权窗——执行前先告知用户；之后所有操作必须 `--target <id|url|title>` 指定 tab（不替用户挑 tab），`key` / `ax` 不可用。未连接时命令会报错并给出下一步——**不要改成直连**（浏览器逐连接弹授权窗）；proxy 不在默认地址（`127.0.0.1:3456`，比如跑了第二个 web-access 实例）时设环境变量 `CDPA_WEB_ACCESS_PROXY`
- **launch 须确认**：`launch` 会完全退出正在用的 app 再注入重启，未保存状态可能丢失——每次都向用户确认后才执行；pattern 标 `attach_only: true`（浏览器）的，launch 会被拒绝，不要尝试。pattern 声明了 `launch_env` 的（app 只在特定环境变量下才保留调试开关，如 WorkBuddy 国内版 5.14.0 的 `NODE_ENV=development`），确认时把注入的变量和 pattern 里记的副作用（如开发态要单独登录一次）一起告诉用户
- **版本变了要重验**：launch 与 doctor 会把已安装版本和 pattern 的 `verified_app_version` 比对并提示——不一致时先 doctor、再按 pattern 里的语义操作重验，别直接信任旧经验
- **只走 CDP，不支持就是不支持**：打不开调试口的软件本项目操作不了——`cdpa.mjs use <app>` 遇到已登记为不支持的软件会直接报「不支持 CDP」并给出原因（`cdpa.mjs apps` 末尾也列着）。如实告诉用户，不要改走系统无障碍树、UI 脚本或别的通道去凑
- **给 agent 派任务先报备**：豆包 / ZCode / WorkBuddy 这类 app 本身就是 agent——发送就是派任务，会消耗用户的额度并在用户的账号里留下记录；每次把要发的任务文本告诉用户后再发，用户正在运行的任务不要打断
- **用完解绑，实例常驻**：任务结束 `cdpa.mjs detach <app>`——只解绑会话，进程与调试口保持运行（下次直接复用，不用再 launch）；事件留痕 sessions.jsonl。调试口开着=本机任意进程可控制该 app，敏感 app 用完建议请用户手动完全退出
- **窗口被挡住时页面不推进**：app 的窗口被别的窗口完全挡住时，页面是 hidden、只在可见时推进的加载会卡住（实测 Figma 的文件编辑器、首页搜索）。不要 activate、不要抢焦点——对那个 target 跑 `cdpa.mjs wake`（`--wait-until '<条件>'` 等加载完成，或后台 `--hold <ms>` 保持）

## 工作流

1. **确定对象**：桌面 app → 读 `patterns/app_<app>.md`（本地 `~/.cdp-anything/patterns/` 优先于内置，同名覆盖）；网页 → `patterns/site_<domain>.md`
2. **进入会话**：已注册的用 `cdpa.mjs use <app>`（或单次 `--app <app>`）；其余 attach / launch（按纪律）
3. **看再动**：`cdpa.mjs targets` 认主窗口（★ = 省略 `--target` 时默认落在的窗口，来自 pattern 的 `default_target`）→ `eval` 查 DOM/状态 → 再决定动作；先探查后变更
4. **组合原子操作**：eval / click / clickAt（真实手势）/ type / key / scroll / screenshot / ax / frames / wake——语义对照见 `references/cdp-ops.md`；选择器除 CSS 外可用 `text=可见文本`（哈希类名、无 class 的按钮用这个）
5. **验证结果**：每个动作后用 eval 断言或截图确认，「命令没报错」不是成功标准
6. **回写经验**：发现新的可用模式或踩坑 → 更新对应 pattern（只写验证过的事实，标注日期与版本）；pattern 操作失败时回退通用模式，修好后回写

## References 索引（按需加载）

| 文件 | 何时加载 |
|---|---|
| `references/cdp-ops.md` | 需要命令详细用法、web-access 语义对照时 |
| `references/lifecycle.md` | launch/attach/detach 的行为细节与确认口径时 |
| `references/pattern-discipline.md` | 读取/更新 pattern、处理经验漂移时 |
| `references/discover-checklist.md` | 为新软件产出 pattern（跑 DISCOVER 流程）时 |
| `references/troubleshooting.md` | 连接失败、targets 空、端口占用、依赖缺失等故障时 |

## 最小示例

```bash
CDPA="<skill 目录>/scripts/cdpa.mjs"        # 替换为实际 skill 路径；下面每条都等价于 node "$CDPA" <命令>

# 已注册的软件：按名字，不碰端口
node "$CDPA" use xiaodouya && node "$CDPA" targets && node "$CDPA" eval 'document.title'   # 内置 pattern 的桌面 app

# 浏览器：走 web-access 后端，必须指定 tab
node "$CDPA" eval --app chrome --target https://example.com 'document.title'

# 有调试端口但没注册的实例
node "$CDPA" attach 9223 --app myapp && node "$CDPA" eval --target <id> 'document.title'
# 没开调试口的桌面 app：launch 会先向用户确认，再带参数冷启动；实例常驻，用完 detach 解绑
node "$CDPA" launch doubao && node "$CDPA" doctor doubao
node "$CDPA" detach doubao

# 只认调试管道的 app（Figma）：launch 走管道桥接；窗口被挡住时页面不渲染，先 wake（后台保持）再截图
node "$CDPA" launch figma && node "$CDPA" doctor figma
node "$CDPA" wake --hold 5000 & node "$CDPA" screenshot -o /tmp/figma.png
node "$CDPA" detach figma

node "$CDPA" screenshot -o /tmp/verify.png   # 用截图/eval 断言验证结果，不是「没报错就算成」
```

安全：开调试端口期间本机任意进程可控制该 app——会话用完即收尾；敏感 app 只读操作。仅供自动化自己的设备与账号。
