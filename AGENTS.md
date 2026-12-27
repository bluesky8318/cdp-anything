# AGENTS.md — cdp-anything 仓库规约

面向在本仓库工作的 agent（与人）。项目背景与设计决策见 znote 侧项目枢纽，仓库内自足的规则如下。

## 项目一句话

仓库根目录就是一个 skill：`scripts/`（命令入口与运行时）+ `SKILL.md`（指挥）+ `patterns/`（经验文件），让 agent 经 CDP 操作一切 Chromium 内核软件（Electron 桌面 app + 浏览器）。只面向 agent，没有 npm 包与全局命令；浏览器型命令依赖本机的浏览器 CDP proxy（由 web-access skill 或 pp-ai-cli 提供，见 `docs/adr/0005-browser-backend-provider.md`）。

## 铁律（non-negotiable）

1. **零运行时依赖**：runtime 只用 Node 22+ 标准库（原生 WebSocket / fetch / node:test / node:http）。不引入任何 npm 依赖，也没有 package.json——需要的能力自己写，写不动再讨论。**浏览器后端依赖本机的浏览器 CDP proxy**（提供它的叫 provider：web-access skill，或内置同款 HTTP API 的 pp-ai-cli——本机装了哪个用哪个；都不是 npm 包）：只允许 `scripts/webaccess.mjs` 一个文件知道它的 HTTP API（以 web-access 的为准），其它模块不得直接调用；provider 的发现与拉起只在 `scripts/browser.mjs`。桌面 app（direct）的命令不经过它。本机一个 provider 都没有时，只有浏览器型的命令 exit 2 并打印安装指引（`scripts/check-deps.mjs` 不因此非 0，改为报告「未检测到」），不自动安装、不静默跳过。口径的来龙去脉见 `docs/adr/0005-browser-backend-provider.md`。
2. **真实软件是硬依赖**：涉及真实 app 的验证必须连真机，缺失即失败（fail loudly），不做静默降级、不 mock 结果冒充验证。
3. **不信 exit 0**：每个语义操作必须带可程序化判断的成功标准；doctor 输出 n/n passed。
4. **pattern 只写验证过的事实**：没真机验证的内容不进 patterns/；每条语义操作带发现日期与 app 版本。
5. **launch 从严**：`launch` 会完全退出正在用的 app 再注入调试参数重启——实现上必须在执行前明确输出将受影响的应用并等待确认（`--yes` 跳过仅限 CI/脚本场景）。浏览器（`attach_only: true` 的 pattern）永不 launch。pattern 的 `launch_env`（launch 时注入的环境变量）必须在确认文案里点名，只写真机验证过副作用的变量（如开发态换了一套登录态）。
6. **中文**：文档、注释、提交说明外的交互一律中文；commit message 用英文 conventional commits（`feat:` `fix:` `docs:` `chore:` `test:`）。
7. **只面向 agent**：仓库根目录就是 skill（照 web-access 形态），不提供 npm 包与全局命令；入口是 `node <skill>/scripts/cdpa.mjs <命令>`，文档与脚本提示里写作 `cdpa.mjs <命令>`。
8. **只走 CDP**：操作软件的唯一通道是 CDP（含 CDP 自己的 Accessibility / Input 域；浏览器经 web-access 那条已获授权的 CDP 连接）。打不开调试口的软件就是**不支持**——登记到 `patterns/registry.json` 的 `unsupported`（中文名、slug、bundle id、实测版本、原因、核对日期），README 的「已知不支持」与 troubleshooting 同步写明；不引入 CDP 之外的通道（系统级无障碍树、UI 脚本、改 app 包或注入代码去撬厂商的开关）来凑支持。让调试口开得出来的办法里，`transport: pipe` 与 pattern 的 `launch_env`（厂商自己留的环境变量条件）算 CDP 通路，可以用。launch 用 Apple Event 请在跑的旧实例退出属于生命周期管理，不算操作通道（detach 纯解绑，不碰进程）。
9. **合并须经用户批准**：agent 不得自行合并任何 PR——CI 绿不是合并许可。CI 绿后停下，把 PR 链接交给用户；批准必须由用户针对该 PR 明确给出（「开工」「方案 ok」「可以提 PR」都不算批准合并）；批准后先问这次由用户手工合还是放权给 agent，只有得到放权才执行合并。`main` 只收发版，功能改动一律 PR 到 `develop`。

## 结构速览

- `scripts/` —— runtime，刻意扁平：cdpa（入口）/ check-deps / cdp / lifecycle / registry / resolve / pattern / doctor / discover / validate / paths / webaccess / browser / keys / selectors / version / pipedaemon，一模块一文件；pipedaemon 是 `transport: pipe` 的桥接进程（spawn app、持有调试管道、在注册端口上模拟 DevTools 端点，自带 WebSocket 服务端）；webaccess 是唯一知道浏览器 CDP proxy HTTP API（以 web-access 的为准）的文件；browser 管 provider（web-access / pp-ai-cli）的发现与拉起；resolve 做名称路由（名字 → direct 端口 / 浏览器 CDP proxy）；paths 是配置目录（~/.cdp-anything）、version 是版本号的唯一出处
- `patterns/` —— 全扁平、文件名前缀分型：`app_<app>.md` / `site_<domain>.md`，前缀即型别单一真源；`registry.json` 登记 app、端口、verified 版本（CI 校验端口不重）；`unsupported` 登记实测打不开调试口、本项目不支持的软件（`cdpa.mjs apps` 列出，`use` 直接报不支持）
- `SKILL.md` + `references/` —— agent 入口与按需加载的参考（cdp-ops / lifecycle / pattern-discipline / discover-checklist / troubleshooting）；仓库根目录就是 skill，不发 npm、没有全局命令；pattern 不复制进说明
- `templates/pattern.template.md` —— 新 pattern 骨架
- `tests/` —— runtime 单测（node:test）+ pattern 格式校验（CI 可跑）+ 发版闸门判定的单测（`release-lib.test.mjs`，脚本本体在 `.github/scripts/`）；真机 doctor 进不了 CI，靠贡献者附输出；`tests/runtime/fixtures/` 有假 CDP 服务端（HTTP + WebSocket），CLI 级测试不需要真 app
- `docs/` —— pattern-spec、security-notes、adr/（架构决策记录，提议→拍板→已采纳）
- `.github/` —— `workflows/ci.yml`（三平台单测，最多三轮：macOS runner 排不上机器、那一项被平台取消时整套重排，有一轮整套通过就算过；目标为 main 的 PR 加跑 `release-guard`）、`workflows/release.yml`（main 有新提交就打 tag + release）、`actions/unit-tests`（单测步骤，首轮与重试共用）、`scripts/`（这两个 workflow 用的脚本，纯函数在 `release-lib.mjs`）；PR / issue 模板

## 工作约定

- 开发：改完即生效（入口 `node scripts/cdpa.mjs <命令>`）；测试 `node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'`（Node 22–24 的 test runner 不认目录参数，只能用 glob；写法与 `.github/actions/unit-tests/action.yml` 保持一致）；pattern 格式校验在 `tests/patterns/`。
- 提交走 PR（维护者自己也不例外），分支模型见 [ADR-0004](docs/adr/0004-release-process-main-develop.md)：`main` = 最新发版，每个提交对应一个 tag，只收发版来源的 PR；`develop` = 集成分支，所有功能 PR 的目标，不对外发布；短命分支从 develop 切（分支名 `<type>/<简述>`），发版切 `release/vX.Y.Z`（从 develop），补丁切 `hotfix/vX.Y.Z`（从 main）。仓库默认分支仍是 `main`（`skills add` 装的是默认分支），所以 `gh pr create` 必须显式 `--base develop`——漏写会落到 main，被 `release-guard` 拒绝。PR 标题写成英文 conventional commit（`feat:` `fix:` `docs:` `chore:` `test:` `ci:`），squash 后它就是目标分支上的提交说明；PR 正文按模板写清改了什么、为什么、怎么验证的（测试数字；涉及真实 app 的附 `cdpa.mjs doctor <app>` 输出与版本号）。合并按铁律 9：CI 绿后停下交链接，等用户批准，再问由谁合——没有「CI 绿就合并」这回事。两个分支都由规则集保护：必须经 PR，禁止 force push 与删除，没有任何 bypass，直接 push 会被拒绝；合并方式也由规则集限定——`main` 只能 squash，`develop` 可 squash 或 merge commit（仅回合 PR 用）。合并后自动删除 head 分支——分支是一次性的，找回用 PR 页的 Restore branch。
- 发版（用户发话才做）：① 确认上一轮回合已完成（develop 包含 main 的最新提交）、develop 已过用户验收；② 从 develop 切 `release/vX.Y.Z`，改 `scripts/version.mjs` 与 `SKILL.md` 的 metadata.version（两处一致，有测试守着），在 `CHANGELOG.md` 顶部补这一版，提 PR 到 main（标题 `chore(release): vX.Y.Z`）；③ CI 的 `release-guard` 核对前置条件：来源分支是 develop / release/* / hotfix/*、main 已是来源分支的祖先、版本号高于 main、CHANGELOG 有这一版、tag 不存在、main 的 HEAD 已有 tag（流程刚迁移或有发版没走完时，只放行 release/* 与 hotfix/*）；④ 用户真机验收这个 PR 的代码（`skills add …@<分支名>` 或本地跑）后批准，并决定谁点合并；⑤ 合并后 `release.yml` 自动在 main 的新提交上打附注 tag 并建 GitHub release（正文取 CHANGELOG 对应小节；小节里指向仓库内文件的相对链接由发版脚本改写成指向该 tag 的完整网址——release 页面没有「当前目录」，不改就是坏链），main 与最新 tag 一致；⑥ 回合：agent 立即从 develop 切分支、`git merge --no-ff origin/main`、提回合 PR 到 develop（标题 `chore: back-merge main into develop after vX.Y.Z`，步骤见 CONTRIBUTING.md），经用户同意后用 merge commit 合并。不发 npm。
- 补丁（hotfix）：从 main（= 最新 tag）切 `hotfix/vX.Y.Z`，修复 + 改版本号 + 补 CHANGELOG，PR 到 main，其余同发版——不会带上 develop 上未发版的功能。回滚 = 从 main 切补丁分支 revert，再走一次补丁发版；旧版本随时可以用 `@v0.x.y` 安装。
- app 升级：不必每次重验 pattern，也不要把版本变化记成待办（2026-12-26 用户拍板）；`launch` / `doctor` 遇到版本不一致时的提醒照常输出。
- pattern PR：必须附本地 `cdpa.mjs doctor <app>` 全绿输出 + app 版本号；不出现个人用户名/家目录/账号（binary 路径写平台惯例候选数组，darwin/linux/windows 分列）。
- 闭源商业 app 的 pattern：README 与 SECURITY 声明适用（仅供自动化自己的设备与账号），敏感 app 默认只读操作。
