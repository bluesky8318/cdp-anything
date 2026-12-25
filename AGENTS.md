# AGENTS.md — cdp-anything 仓库规约

面向在本仓库工作的 agent（与人）。项目背景与设计决策见 znote 侧项目枢纽，仓库内自足的规则如下。

## 项目一句话

仓库根目录就是一个 skill：`scripts/`（命令入口与运行时）+ `SKILL.md`（指挥）+ `patterns/`（经验文件），让 agent 经 CDP 操作一切 Chromium 内核软件（Electron 桌面 app + 浏览器）。只面向 agent，没有 npm 包与全局命令；强依赖 web-access skill。

## 铁律（non-negotiable）

1. **零运行时依赖**：runtime 只用 Node 22+ 标准库（原生 WebSocket / fetch / node:test / node:http）。不引入任何 npm 依赖，也没有 package.json——需要的能力自己写，写不动再讨论。**web-access 是强依赖**（另一个 skill，非 npm 包）：只允许 `scripts/webaccess.mjs` 一个文件知道它的 HTTP API，其它模块不得直接调用；未安装时所有命令（除 help / version）与 `scripts/check-deps.mjs` 一律 exit 2 并打印安装指引，不自动安装、不静默跳过。
2. **真实软件是硬依赖**：涉及真实 app 的验证必须连真机，缺失即失败（fail loudly），不做静默降级、不 mock 结果冒充验证。
3. **不信 exit 0**：每个语义操作必须带可程序化判断的成功标准；doctor 输出 n/n passed。
4. **pattern 只写验证过的事实**：没真机验证的内容不进 patterns/；每条语义操作带发现日期与 app 版本。
5. **launch 从严**：`launch` 会完全退出正在用的 app 再注入调试参数重启——实现上必须在执行前明确输出将受影响的应用并等待确认（`--yes` 跳过仅限 CI/脚本场景）。浏览器（`attach_only: true` 的 pattern）永不 launch。pattern 的 `launch_env`（launch 时注入的环境变量）必须在确认文案里点名，只写真机验证过副作用的变量（如开发态换了一套登录态）。
6. **中文**：文档、注释、提交说明外的交互一律中文；commit message 用英文 conventional commits（`feat:` `fix:` `docs:` `chore:` `test:`）。
7. **只面向 agent**：仓库根目录就是 skill（照 web-access 形态），不提供 npm 包与全局命令；入口是 `node <skill>/scripts/cdpa.mjs <命令>`，文档与脚本提示里写作 `cdpa.mjs <命令>`。
8. **只走 CDP**：操作软件的唯一通道是 CDP（含 CDP 自己的 Accessibility / Input 域；浏览器经 web-access 那条已获授权的 CDP 连接）。打不开调试口的软件就是**不支持**——登记到 `patterns/registry.json` 的 `unsupported`（中文名、slug、bundle id、实测版本、原因、核对日期），README 的「已知不支持」与 troubleshooting 同步写明；不引入 CDP 之外的通道（系统级无障碍树、UI 脚本、改 app 包或注入代码去撬厂商的开关）来凑支持。让调试口开得出来的办法里，`transport: pipe` 与 pattern 的 `launch_env`（厂商自己留的环境变量条件）算 CDP 通路，可以用。launch 用 Apple Event 请在跑的旧实例退出属于生命周期管理，不算操作通道（detach 纯解绑，不碰进程）。

## 结构速览

- `scripts/` —— runtime，刻意扁平：cdpa（入口）/ check-deps / cdp / lifecycle / registry / resolve / pattern / doctor / discover / validate / paths / webaccess / browser / keys / selectors / version / pipedaemon，一模块一文件；pipedaemon 是 `transport: pipe` 的桥接进程（spawn app、持有调试管道、在注册端口上模拟 DevTools 端点，自带 WebSocket 服务端）；webaccess 是唯一知道 web-access HTTP API 的文件；resolve 做名称路由（名字 → direct 端口 / web-access proxy）；paths 是配置目录（~/.cdp-anything）、version 是版本号的唯一出处
- `patterns/` —— 全扁平、文件名前缀分型：`app_<app>.md` / `site_<domain>.md`，前缀即型别单一真源；`registry.json` 登记 app、端口、verified 版本（CI 校验端口不重）；`unsupported` 登记实测打不开调试口、本项目不支持的软件（`cdpa.mjs apps` 列出，`use` 直接报不支持）
- `SKILL.md` + `references/` —— agent 入口与按需加载的参考（cdp-ops / lifecycle / pattern-discipline / discover-checklist / troubleshooting）；仓库根目录就是 skill，不发 npm、没有全局命令；pattern 不复制进说明
- `templates/pattern.template.md` —— 新 pattern 骨架
- `tests/` —— runtime 单测（node:test）+ pattern 格式校验（CI 可跑）；真机 doctor 进不了 CI，靠贡献者附输出；`tests/runtime/fixtures/` 有假 CDP 服务端（HTTP + WebSocket），CLI 级测试不需要真 app
- `docs/` —— pattern-spec、security-notes、adr/（架构决策记录，提议→拍板→已采纳）

## 工作约定

- 开发：改完即生效（入口 `node scripts/cdpa.mjs <命令>`）；测试 `node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'`（Node 22–24 的 test runner 不认目录参数，只能用 glob；写法与 `.github/workflows/ci.yml` 保持一致）；pattern 格式校验在 `tests/patterns/`。
- 提交走 PR（维护者自己也不例外）：`main` 由仓库规则集保护——必须经 PR、CI 的 `test` 检查通过才能合并，禁止 force push 与删除，没有任何 bypass，直接 push 会被拒绝。改动一律从分支提 PR（分支名 `<type>/<简述>`），PR 标题写成英文 conventional commit（`feat:` `fix:` `docs:` `chore:` `test:` `ci:`），squash 合并后它就是 main 上的提交说明；PR 正文按模板写清改了什么、为什么、怎么验证的（测试数字；涉及真实 app 的附 `cdpa.mjs doctor <app>` 输出与版本号）；`gh pr checks <编号> --watch` 等绿了再合并。仓库设置只允许 squash 合并（squash 提交说明默认取 PR 标题），并开启了「合并后自动删除 head 分支」——分支是一次性的，合并即被 GitHub 删掉，找回用 PR 页的 Restore branch。
- 发版：版本号只改 `scripts/version.mjs` 与 `SKILL.md` 的 metadata.version（两处一致，有测试守着），并在 `CHANGELOG.md` 顶部补这一版；PR 标题写 `chore(release): vX.Y.Z`，合并后在 main 的那个提交上打附注 tag，再 `gh release create`（正文取 CHANGELOG 对应小节）；不发 npm。
- pattern PR：必须附本地 `cdpa.mjs doctor <app>` 全绿输出 + app 版本号；不出现个人用户名/家目录/账号（binary 路径写平台惯例候选数组，darwin/linux/windows 分列）。
- 闭源商业 app 的 pattern：README 与 SECURITY 声明适用（仅供自动化自己的设备与账号），敏感 app 默认只读操作。
