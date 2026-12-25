# ADR-0005 浏览器后端的 provider：本机有 web-access 或 pp-ai-cli 哪个就用哪个

- 状态：**已采纳**（2026-12-25 用户裁定，裁决见文末）
- 日期：2026-12-25
- 关联迭代点：[issue #10](https://github.com/bluesky8318/cdp-anything/issues/10)（Windows 首轮真机验证报告）的 F3
- 影响范围：`scripts/browser.mjs`（provider 的发现与拉起）、`scripts/check-deps.mjs`、`scripts/resolve.mjs`、`scripts/cdpa.mjs`（exit 码与 `apps` 提示）；AGENTS.md 铁律 1；SKILL.md / README / troubleshooting / windows-verification / pattern-spec / security-notes / SECURITY.md；ADR-0001 的依赖口径

## 背景

ADR-0001 在 2026-12-23 的修订把 web-access 从「浏览器后端的依赖」升级为「所有命令的前置条件」：没装 web-access 时，除 help / version 外所有命令 exit 2。当时的理由是纯 skill 形态下要「不静默降级」，提示统一，桌面 app 的命令也一并停下。

Windows 首轮真机验证（issue #10，2026-12-25）暴露了问题：那台机器的浏览器 CDP proxy 是 pp-ai-cli 内置的（`127.0.0.1:3456`），web-access 只是备选。按旧规则，连 `apps`、`pattern list` 和桌面 app 的全部命令都 exit 2——而桌面 app 的命令根本不经过 proxy。规则把一个不相干的依赖强加给了不依赖它的命令。

## 事实（只列验证过的）

1. 浏览器后端的代码只依赖 proxy 的 HTTP API，全部收在 `scripts/webaccess.mjs` 一个文件里。pp-ai-cli 的内置 proxy 实现的是同一套 API（issue #10 作者在 Windows 11 上用它跑通了浏览器型的命令）。macOS 上没有装 pp-ai-cli，API 兼容性没有在本机复验。
2. 桌面 app（direct）的命令不经过 proxy。2026-12-25 在 macOS 上实测：把两个 provider 都屏蔽掉、proxy 指向死端口，`pattern list` exit 0，`targets --app doubao` 是 exit 1 的普通离线提示，只有 `use chrome` / `targets --app chrome` exit 2。
3. proxy 已经在跑且已连接时，不需要任何 provider——不管当初是谁把它拉起来的。2026-12-25 在 macOS 上实测：HOME 指向空目录、两个发现变量置空，`apps` 里 chrome 仍显示已连接，`use chrome` → `targets --app chrome` → `detach chrome` 都 exit 0。
4. pp-ai-cli 提供拉起命令 `pp-ai-cli web ensure`（对应 web-access 的 `scripts/check-deps.mjs`）。来源同第 1 条，只有那台 Windows 机器验证过。
5. web-access 没有声明支持 Windows；pp-ai-cli 是 Windows 上已验证可用的那个。
6. 本机装了哪个，用户自己往往说不清——需要一条「查过哪里、没查哪里」的可核对输出，而不是猜。

## 决策

把两件事拆开：

- **`backend: web-access` 不变。** 它表示「路由到本机的浏览器 CDP proxy，走以 web-access 为准的那套 HTTP API」；pattern 字段、注册表、会话记录里的写法都不改。
- **provider 是新概念**：谁提供这个 proxy。两个 provider：
  - `web-access` skill（公开可装，HTTP API 以它为准）
  - `pp-ai-cli`（内置同款 HTTP API 的 proxy）

规则：

1. **发现**（只在 `scripts/browser.mjs`，不扫描、不猜）：
   - pp-ai-cli：`CDPA_PP_AI_CLI`（可直接指向可执行文件，或含它的目录）→ PATH → `~/.bun/bin`；Windows 认 `.exe` / `.cmd` / 无扩展名三种名字。
   - web-access：`CDPA_WEB_ACCESS_DIR` → `~/.agents/skills/web-access` → `~/.claude/skills/web-access`。
2. **选用**：proxy 已连接 → 不需要 provider；否则按 `PROVIDER_ORDER = ['pp-ai-cli', 'web-access']` 取第一个找得到的。换顺序只改这一行。
3. **exit 码**：本机一个 provider 都没有且 proxy 没在跑 → 只有浏览器型的命令 exit 2，打印两个 provider 各自的安装指引与「已查过」的位置；agent 原样转述给用户，不自己装、不绕过。有 provider → exit 1 的普通失败，报错写明下一步的拉起命令。桌面 app 的命令两种情况下都不受影响。
4. **`scripts/check-deps.mjs` 不再 exit 2**：改为报告「浏览器后端：<provider>（路径；拉起命令）」或「未检测到（不影响桌面 app…）」；只有 Node 版本过低才非 0。
5. **拉起**：`ensureConnected` 按 provider 调 `pp-ai-cli web ensure` 或 `node <web-access 目录>/scripts/check-deps.mjs`，不信退出码，以 `/health` 为准；`.cmd` 包装在 Windows 上走 shell。

不做什么：

- **provider 拉起失败不自动换另一个。** web-access 的拉起要人在浏览器里点一次授权，等待超时不是「失败」的可靠信号；自动再拉一个可能弹两次窗、申请两条连接。
- **不加 provider 偏好配置项。** 需要时再加；现有两个环境变量指向哪个，哪个就优先。
- **不改 `backend` 字段的取值，不新增 `backend: pp-ai-cli`。** 路由只关心「走 proxy」，provider 是机器的事，不该写进 pattern。

## 为什么 pp-ai-cli 排在前面

来自 issue #10 的提案，理由是 Windows 上 web-access 未声明支持、pp-ai-cli 已验证可用。这个顺序**只在 proxy 没在跑、且两个都装了的机器上才有区别**；其余情况（只装了一个，或 proxy 已连接）结果与顺序无关。所以它不值得加一个配置项，留成一行常量。

用户 2026-12-25 确认维持这个顺序。如果以后希望公开可装的 web-access 优先，把 `PROVIDER_ORDER` 调个个即可；`tests/runtime/browser.test.mjs` 有一条用例守着这个顺序，改了要一起改。

## 影响

- 行为变化：没装 web-access 的机器上，桌面 app 的命令从「全部 exit 2」变成照常工作。已装 web-access 的机器没有变化（仍是它提供 proxy）。
- 文档同步：AGENTS.md 铁律 1 与结构速览、SKILL.md「浏览器后端与它的 provider」、README 依赖段与目录表、CONTRIBUTING.md、references/troubleshooting.md（exit 2 / exit 1 两行）、docs/windows-verification.md（第 2 层、第 4 层、判定表）、docs/pattern-spec.md、docs/security-notes.md、SECURITY.md、patterns/app_chrome.md、ADR-0001 的修订注记。
- 测试：全量单测全绿（叠到 develop 上重放后 229/229）。`tests/runtime/browser-dep.test.mjs` 7 条覆盖无 provider / 只有 web-access / 两个都有；`tests/runtime/browser.test.mjs` 新增 provider 发现、选用、拉起命令、缺依赖错误 6 条；`tests/runtime/resolve.test.mjs` 新增 2 条。

## 未验证

- pp-ai-cli 的 HTTP API 兼容性与 `pp-ai-cli web ensure`：只有 issue #10 作者的 Windows 11 机器验证过；macOS / Linux 没有装它的机器可复验。
- 两个 provider 都装了的机器上「pp-ai-cli 优先」的真实拉起：没有真机验证过（单测覆盖了选择逻辑）。
- web-access 在 Windows 上：未声明支持，首轮验证没有把它装成功。

## 用户裁决（2026-12-25）

1. 采纳：替代 ADR-0001 的「web-access 是所有命令的前置条件」。
2. provider 顺序维持 pp-ai-cli 在前。
3. 「pp-ai-cli 未在 macOS 复验」接受为已知边界，不要求先在本机装一个验证——上面「未验证」一节原样保留，用到 pp-ai-cli 的机器出问题时按它排查。
