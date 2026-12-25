# ADR-0003 只走 CDP：打不开调试口就登记为不支持；pattern 的 `launch_env`

- 状态：**已采纳**（2026-12-24，用户拍板：「不走无障碍，本项目全部用 cdp，不支持 cdp 的就标记不支持」）
- 日期：2026-12-24
- 影响范围：`patterns/registry.json`（`unsupported`）、`scripts/registry.mjs`（`unsupportedApps` / `findUnsupported`）、`scripts/resolve.mjs`（按名字对上不支持的软件时明确报错）、`scripts/cdpa.mjs`（`apps` 末尾列出已知不支持）、pattern 字段 `launch_env`（`scripts/validate.mjs`、`scripts/lifecycle.mjs`、launch 成功行）、AGENTS.md 铁律 5 / 8、README、DISCOVER、references、SECURITY
- 前置：[ADR-0001](0001-routing-proxy-vs-direct.md)、[ADR-0002](0002-debug-pipe-bridge-and-wake.md)

## 背景：两个在新版本上打不开调试口的 app

1. **小米互联服务（超级小爱）4.0.5。** 打包版启动早期（asar 里的 `dist-electron/quickLock.js`）无条件检查 `process.argv` 与 `process.execArgv`：出现 `--remote-debugging-port` / `--remote-debugging-pipe` / `--inspect` / `--inspect-brk` / `--inspect-wait`（含 `=` 形式）就打印 `[security] Debugging switches are unavailable in packaged applications.` 并 `app.exit(1)`，同时强制 `NODE_ENV=production`、删 `NODE_OPTIONS`；Electron fuse 关掉 NodeOptionsEnv / NodeCliInspectArguments。2026-12-23 真机 `launch` 复现（秒退、端口永远不通）；2026-12-24 读代码确认条件只有 `app.isPackaged`，没有环境变量例外。此前的设想是「CDP 走不通就退到系统级无障碍树」。
2. **WorkBuddy 国内版 5.14.0。** 2026-12-23 自动升级后 `cdpa.mjs launch` 起不来调试口，当时记为「不适用」。2026-12-24 读 asar 里的 `main/index.js`：`applyCliCommandLineSwitches` 只在「没开 office devtools、也不是 dev-env 切换构建」时剥离调试开关，而 `isOfficeDevToolsEnabled()` 在 `NODE_ENV=development` 下为真——厂商自己留了口子。代价：`getWorkbuddyAuthenticationConfiguration` 在 `NODE_ENV=development` 时给 authentication.id 加 `-dev` 后缀，调试实例是另一套登录态，要先登录一次；右上角多一块开发态性能浮层。2026-12-24 真机验证：带 `NODE_ENV=development` 的 launch 调试口正常，停在登录页；用户在调试实例里登录后，pattern 的全部语义操作在 5.14.0 上重验通过（登录态存在磁盘上，之后 stop → launch 不用再登录），`verified_app_version` 更新为 5.14.0。

两件事指向同一个问题：打不开调试口时，本仓库该怎么表态。一个软件「有没有办法操作」与「本仓库支不支持」要分开——本仓库的回答只有一个通道。

## 决定

1. **本项目只走 CDP。** 操作软件的唯一通道是 CDP：Runtime / DOM / Page / Network / Input / Accessibility 等 CDP 域，浏览器经 web-access 那条已获授权的 CDP 连接（ADR-0001）。CDP 的 `Accessibility.getFullAXTree` 也是经 CDP，可以用；系统级无障碍 API（macOS AX 之类）不是。
2. **打不开调试口 = 不支持，登记而不是绕。** 写进 `patterns/registry.json` 的 `unsupported`：中文名、slug、bundle id、实测版本、原因、核对日期。`cdpa.mjs apps` 末尾列出；`cdpa.mjs use <名字>`（slug / 中文名 / bundle id 都认）直接报「不支持 CDP」并给出原因，不再给「去 discover」的指引。README 的「已知不支持」与 troubleshooting 同步。
3. **厂商自己留的条件算 CDP 通路，可以用。** 调试口要靠 `--remote-debugging-pipe` 才开得出来的，pattern 写 `transport: pipe`（ADR-0002）；只在特定环境变量下才不剥离调试开关的，pattern 写 `launch_env`。

## 边界：什么算、什么不算

| 做法 | 算不算 CDP 通路 | 说明 |
|---|---|---|
| `--remote-debugging-port` / `--remote-debugging-pipe` + pattern 的 `launch_env` | 算 | 调试口由 app 自己的 Chromium 开，cdpa 只是提供了让它留下来的启动条件 |
| CDP 的 `Input.dispatch*`、`Accessibility.getFullAXTree`、`Page.captureScreenshot` + 坐标点击 | 算 | 全是 CDP 域 |
| launch / stop 用 Apple Event 请 app 退出 | 算（生命周期管理） | 不是操作通道，只是让重启与还原走得干净 |
| 系统级无障碍树（macOS AX）、System Events 的 UI 脚本、模拟键鼠 | 不算 | CDP 之外的第二条通道，本仓库不引入 |
| 改 app 包、往 asar 里注入代码、替换文件去撬掉厂商的检查 | 不算 | 不是「让调试口留下来」，是篡改软件 |
| 逐个连接弹授权窗的浏览器直连 | 不算 | 见 ADR-0001：浏览器只复用 web-access 那一条连接 |

## `launch_env` 的约束

- 值必须是「环境变量名: 非空字符串」的映射；`ELECTRON_RUN_AS_NODE` 与 `NODE_OPTIONS` 不许设（cdpa 启动 app 时一律去掉它们），`NODE_ENV` 也从继承的环境里去掉、只由 pattern 显式加回。
- 只在 `launch` 时注入，只对这一次调试实例生效；确认文案里点名每个变量；随实例常驻，`detach` 不还原环境（2026-12-25 起，见 CHANGELOG）。
- 副作用必须真机验证并写进 pattern（如 WorkBuddy 国内版：开发态换了一套登录态、多一块性能浮层）。没验证过副作用的变量不写。
- `attach_only` / 浏览器型的 pattern 永不 launch，不能声明 `launch_env`（校验会报错）。

## 不支持的软件怎么登记

`patterns/registry.json`：

```json
"unsupported": [
  {
    "name": "小米互联服务",
    "slug": "xiaomi-hyperconnect",
    "bundle_id": "com.xiaomi.hyperConnect",
    "tested_app_version": "4.0.5",
    "checked": "2026-12-24",
    "reason": "打包版启动早期无条件检查启动参数……没有环境变量例外"
  }
]
```

`tests/patterns/registry.test.mjs` 校验字段齐全、日期合法、slug 不与已注册软件重名。

登记的依据要分两层写清：**真机现象**（launch 秒退、端口不通、日志原文）与**代码确认**（读主进程代码：剥离有没有条件、是剥离还是退出）。只有真机现象时写「待读代码确认」，不要直接下「无条件」的结论——WorkBuddy 国内版就是从「不适用」改判为「有条件可用」的例子。

## 改选条件

- 要支持的不是 Chromium 内核软件（原生 AppKit / Flutter / Qt），或厂商把调试口彻底封死而用户又确实需要自动化：另立项目或另找该软件官方的 API / CLI，不在本仓库里加第二条通道。
- 已登记为不支持的软件出了新版本、或读代码时发现了 `launch_env` / 管道这类条件：按 DISCOVER.md 重新核对，通过后从 `unsupported` 移除、登记为正式 pattern。
