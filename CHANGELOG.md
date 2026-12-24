# 更新日志

所有值得用户知道的改动都记在这里。格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本。用法见 [README](README.md)，设计取舍见 [docs/adr/](docs/adr/)。

## [Unreleased]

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

[Unreleased]: https://github.com/bluesky8318/cdp-anything/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/bluesky8318/cdp-anything/compare/v0.2.0...v0.3.0
