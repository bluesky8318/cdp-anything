# Windows 真机验证手册

给在**真实 Windows 环境**里执行的 agent（或人）：按层执行、如实记录、以 GitHub issue 反馈结果。每一步的「预期」都是验收口径——不符就是发现，原样上报，不要修饰、不要猜原因。

## 背景

**首轮真机验证已完成**（2026-12-25，Windows 11 专业版 x64 + Node 26.15.1，物理机；完整报告见 [issue #10](https://github.com/bluesky8318/cdp-anything/issues/10)）：第 1–4 层都跑过，结论见下面的「首轮结论」。在那之前，launch 的请退流程、`tasklist` 实例检测、apps 三态、路径解析都只有 CI 的 Windows runner 上的单测背书，全部真机验证（launch / attach / detach / doctor）都是在 macOS 上做的。

本手册保留作**复验口径**：改到平台相关代码（`scripts/lifecycle.mjs` 的 win32 分支、路径展开 `scripts/paths.mjs` / `scripts/pattern.mjs`、`transport: pipe` 桥接）、给 pattern 补 win 候选、换新的 Windows 大版本或 Node 大版本时，按层重跑并以 issue 反馈。

### 首轮结论（issue #10）

- **通过**：单测 fail = 0（并在那台机器上补了 Windows 专属回归：`%VAR%` 路径展开、中文 Windows 的 `tasklist` GBK 输出、已安装版本读取、`transport: pipe` 拒绝）；第 3 层 Edge 隔离实例的 attach → targets → eval → screenshot → detach 全流程与 detach 纯解绑三点；apps 三态（● / ○ / ✗）；launch 的确认、请退重启、冷启动、在线复用、端口顺延、`launch_env` 注入（用 Node SEA 打包的假 CDP exe 验证，走的是与真实 app 相同的代码路径）。
- **另有一处口径问题，已单独提方案待裁定**：那台机器的浏览器 CDP proxy 是 pp-ai-cli、没装 web-access，按当时「web-access 是所有命令的前置条件」的规则，连桌面 app 的命令也全部 exit 2。已改为「浏览器型命令依赖本机的浏览器 CDP proxy（web-access 或 pp-ai-cli），桌面 app 不依赖」，见 [ADR-0005](adr/0005-browser-backend-provider.md)。
- **由此修复**（本仓库的上游 bug）：浏览器型条目在线时 `apps` 仍显示 ○；pattern 的列表项写法（`win:` + `  - 路径`）被解析成空；binary / data_dir 候选里的 `%LOCALAPPDATA%` / `%APPDATA%` 不展开；中文 exe 名在 `tasklist` 里匹配不上；已安装版本在 Windows 上恒为空；`transport: pipe` 先拉起桥接进程才报错；`check-deps` 把已解绑的会话当活动会话。
- **仍未验证**：真实 Electron 应用的请退重启（只在假 CDP exe 上验过）；`workbuddy` 在 Windows 的可执行文件候选（版本化目录 `versions\<版本>\WorkBuddy-app.exe` + 根目录的启动器，尚未确认哪一个是该启动的）与 launch；除 `doubao`（2.41.16，doctor 5/5）外的内置 app 在 Windows 上的 CDP 操作（`xiaodouya` 4.1.47、`workbuddy` 5.14.1 只验证到安装路径）；其余 5 个桌面 app 在那台机器上没装。

## 环境要求

- Windows 10 / 11 x64，物理机或虚拟机均可（报告里注明哪种）
- Node.js ≥ 22（`node --version` 确认）
- git（PowerShell 可用）
- 一个 Chromium 内核浏览器：Chrome 或 Edge（系统里已装即可）
- 可选：一个可以牺牲的 Electron 应用（只做第 3.5 层；没有就跳过）

## 第 0 步 · 取代码

```powershell
git clone https://github.com/bluesky8318/cdp-anything.git
cd cdp-anything
node --version
```

记录：Node 版本、Windows 版本（`winver`）。

验证**未发版**的修复时切到 `develop`（或对应的 PR 分支）：`git checkout develop`——`main` 上只有已发版的提交。

## 第 1 层 · 单测（不碰任何真 app）

```powershell
node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'
```

预期：fail = 0（与 CI 一致的全部通过）。记录：末尾的 pass / fail 汇总行原文。有失败时把失败用例名与完整断言输出贴进报告。

## 第 2 层 · 一个浏览器后端 provider 都没有时的行为

浏览器型的命令依赖本机的浏览器 CDP proxy（provider：web-access skill 或 pp-ai-cli），桌面 app 的命令不依赖。本层验证缺 provider 时的表现——**桌面 app 的命令必须照常，只有浏览器型的命令停下**。本机一个 provider 都没装的机器直接跑；装了的用环境变量屏蔽掉，并把 proxy 指向死端口（= 没在跑）：

```powershell
$env:CDPA_WEB_ACCESS_DIR = ''
$env:CDPA_PP_AI_CLI = ''
$env:CDPA_WEB_ACCESS_PROXY = 'http://127.0.0.1:9'
node scripts/cdpa.mjs apps
node scripts/cdpa.mjs pattern list
node scripts/cdpa.mjs use chrome
node scripts/cdpa.mjs targets --app chrome
node scripts/cdpa.mjs targets --app doubao
node scripts/check-deps.mjs
Remove-Item Env:CDPA_WEB_ACCESS_PROXY, Env:CDPA_WEB_ACCESS_DIR, Env:CDPA_PP_AI_CLI
```

预期：`apps`、`pattern list` exit 0（`apps` 的浏览器行写明「本机一个都没有（web-access 或 pp-ai-cli）…桌面 app 的命令不受影响」）；`use chrome`、`targets --app chrome` exit 2 并打印安装指引；`targets --app doubao` 是桌面 app 的命令，exit 1 的普通离线提示（不是 2）；`check-deps` exit 0 且写明「浏览器后端：未检测到」。浏览器型命令 exit 0、或桌面 app 的命令 exit 2，都是 bug。记录：每条的 exit code 与文案原文。

环境变量屏蔽不掉默认查找位置（`~/.agents/skills/web-access` 等）时，把 `HOME` / `USERPROFILE` 临时指向一个空目录再跑，跑完改回。

## 第 3 层 · 真 Chromium 直连冒烟（核心）

浏览器按 `attach_only` 语义由人手动带调试参数启动，cdpa 不代启。

### 3.1 手动启动带调试口的 Chrome

先**完全退出** Chrome（含后台进程，任务管理器确认没有 chrome.exe），否则调试参数不生效（会被已有的实例吃掉）：

```powershell
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9330
```

路径按实际安装位置调整（Edge 通常是 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。记录：窗口是否正常打开、用的什么浏览器与版本。

### 3.2 attach 与基本操作

```powershell
node scripts/cdpa.mjs attach 9330
node scripts/cdpa.mjs targets
node scripts/cdpa.mjs eval 'document.title'
node scripts/cdpa.mjs screenshot -o "$env:TEMP\cdpa-win.png"
```

预期：targets 列出标签页；eval 返回标题；截图文件生成。记录每条输出原文与 exit code。

### 3.3 detach 纯解绑（本迭代的新语义）

```powershell
node scripts/cdpa.mjs detach
```

验证三点，逐一记录：

1. Chrome 进程还在（任务管理器有 chrome.exe）、窗口没有被关；
2. 调试口还在监听：`Test-NetConnection -ComputerName 127.0.0.1 -Port 9330` → `TcpTestSucceeded : True`（重跑 3.2 的 attach + eval 也应成功）；
3. 留痕生效：`%USERPROFILE%\.cdp-anything\session.json` 不再有活动会话，`%USERPROFILE%\.cdp-anything\sessions.jsonl` 里能找到 attach 与 detach 的事件行。

### 3.4 apps 三态

写一个只属于本机的测试 pattern（用户配置目录，不动仓库）：

```powershell
mkdir "$env:USERPROFILE\.cdp-anything\patterns" -Force
```

新建 `%USERPROFILE%\.cdp-anything\patterns\app_winprobe.md`：

````markdown
---
app: winprobe
port: 9330
verified_app_version: test
updated: <今天日期>
binary:
  win:
    - C:/Program Files/Google/Chrome/Application/chrome.exe
targets_topology: |
  手动带调试口启动的 Chrome，一个标签页一个 page
---

## 检查点

### 在线

```check
name: 页面可求值
eval: 1 + 1
expect: 2
```
````

然后：

```powershell
node scripts/cdpa.mjs register winprobe --port 9330
node scripts/cdpa.mjs use winprobe
node scripts/cdpa.mjs doctor winprobe
node scripts/cdpa.mjs apps
```

预期：doctor 输出 `1/1 passed`；`apps` 里 winprobe 显示 **●**（在线）。接着验证另外两态：

- **○ 已安装未运行**：完全退出 Chrome（进程没了、9330 不监听）后再 `apps` → winprobe 显示 ○；
- **✗ 未安装**：把 pattern 里 binary 的路径改成一个不存在的（如 `C:/not-exist/chrome.exe`）再 `apps` → winprobe 显示 ✗。

记录：三态各自的整行输出原文。

### 3.5（可选）launch 的确认与请退

只对**可以牺牲**的应用做（launch 会完全退出它再带调试参数重启；别用有未保存数据的 app）：

```powershell
node scripts/cdpa.mjs launch <app>
```

重点记录：确认文案是否点名受影响的应用（与 launch_env，如有）；已运行的旧实例是否真的被请退；新实例是否带调试口起来；Windows 上的请退方式与输出（darwin 走 Apple Event，Windows 路径正是要验证的点）。

### 3.6（可选）已装 app 的 doctor

机器上装有内置 pattern 里登记的 app 时（`apps` 里它显示 ● 或 ○），各跑一次：

```powershell
node scripts/cdpa.mjs doctor <app>
```

在线则应输出 `n/n passed`；离线时按输出的「下一步」处理（`launch <app>` 会先确认）。已安装版本与 pattern 的 `verified_app_version` 不一致时会有 ⚠ 提醒——照实记录版本号与 doctor 结果，这是给 pattern 补 Windows 验证事实的依据；没在 Windows 上验证过的语义操作不要因为 doctor 通过就当作可用。

## 第 4 层（可选）· 浏览器后端 provider 在 Windows 上

```powershell
npx skills add eze-is/web-access -g        # 或：让 pp-ai-cli 可被找到（PATH / ~/.bun/bin / $env:CDPA_PP_AI_CLI）
node scripts/check-deps.mjs                 # 应打印「浏览器后端：<provider>（…）」
node scripts/cdpa.mjs apps
node scripts/cdpa.mjs use chrome
node scripts/cdpa.mjs targets --app chrome
```

首轮（issue #10）在 Windows 上用的是 pp-ai-cli 的内置 proxy，浏览器型的命令经它跑通。web-access 未声明支持 Windows：装不上、装上但运行受阻，都**不算验证失败**——把现象原样记进报告（这正是需要的数据）。装成功了就按它的文档配置浏览器身份，再跑 `apps` / `use chrome` 并记录。两个都装了时本工具会先用 pp-ai-cli（只在 proxy 没在跑、需要拉起时才有区别），这一点在 Windows 上还没有真机验证过，遇到了请记录。

## 已知边界（遇到了不是 bug）

- `transport: pipe`（Figma 用）在 Windows 上直接报错不支持——属预期，记录文案即可；
- 内置 8 个桌面 app pattern 的 win 候选：`doubao`、`xiaodouya` 有 binary + data_dir（首轮验证机上实测的安装位置，用 `%LOCALAPPDATA%` / `%APPDATA%` 占位），`workbuddy` 只有 data_dir（可执行文件候选未定）；其余 5 个（`workbuddy-ai` / `zcode` / `minimax-design` / `micloud` / `figma`）没有 win 候选——装在非默认位置或没有候选时，`apps` 显示未安装不是 bug，可用 `cdpa.mjs register <app> --binary <可执行文件路径>` 录入实测路径；
- detach 之后调试实例会一直常驻（这是设计语义）：验证完想收尾，就手动完全退出相应应用。

## 反馈方式

全部做完（或中途受阻）后，到 https://github.com/bluesky8318/cdp-anything/issues 提一个 issue：

- 标题：`[win-verify] Windows 真机验证报告`；
- 正文小节：
  1. **环境**——Windows 版本、Node 版本、物理机还是虚拟机、用的哪个浏览器及其版本；
  2. **逐层结果**——第 1–4 层各一段：执行了哪些命令、exit code、pass/fail 汇总行原文；
  3. **异常与意外**——与「预期」不符的输出原文照贴；不确定的标「未确定」，不要下结论；
  4. **win 路径清单**——机器上实际验证过的可执行文件路径（Chrome / Edge / 你测试的 Electron 应用），供之后补进 pattern 候选；
- 脱敏（必须）：不得出现 Windows 用户名、家目录完整路径（写成 `C:\Users\<user>`）、账号、token、浏览器里的敏感标题；附截图前先检查。

## 判定口径

| 层 | 通过标准 |
|---|---|
| 1 单测 | fail = 0 |
| 2 缺 provider | 桌面 app 的命令照常（exit 0 / 1）；浏览器型命令 exit 2 + 安装指引；check-deps exit 0 且写明未检测到 |
| 3 冒烟 | 3.2 四条命令正常；3.3 三点成立；3.4 三态齐全且 doctor 全绿 |
| 3.5 launch | 无硬性标准，完整记录即可 |
| 3.6 doctor | n/n passed；与 pattern 不一致的版本号照实记录 |
| 4 provider | 无硬性标准，记录即可 |

受阻也算有效产出：做到哪一层、卡在什么输出，如实写进 issue 就是完整报告。