# 安全说明：调试端口的来龙去脉

## 风险模型

CDP 端口（`--remote-debugging-port`）开启期间，**本机任意进程**可经 `127.0.0.1:<port>` 完全控制目标软件：读取页面/DOM 数据、执行任意 JS、注入鼠标键盘事件、截图。它是一个本机提权面，不是 app 自己的功能开关。

风险限于本机（Chromium 只绑 loopback），但意味着：不要在不受信任的机器上跑；不要对装着敏感数据且你不掌控本机环境的 app 开端口。

## cdpa 的缓解

- **会话制**（launch/attach/detach）：launch 注入端口前明确确认；detach 解绑会话——2026-12-25 起实例常驻，调试口在 detach 后保持打开（复用免重启），**风险面随之留存**，敏感 app 用完请手动完全退出
- **attach 不改进程**：只连接既有实例，断连即止
- **launch 从严**：执行前输出将退出的应用并等待确认
- **浏览器 attach-only**：Chrome 是日常环境，cdpa 永不对它 launch
- **launch_env 点名**：pattern 声明的环境变量在确认文案里列出，只注入调试实例；副作用（如开发态换一套登录态）必须在 pattern 里如实记录

## Chrome 的特殊限制

已核实（2026-12-22，来源：Chrome 官方博客 [remote-debugging-port](https://developer.chrome.com/blog/remote-debugging-port) 与 [chrome-devtools-mcp-debug-your-browser-session](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session)）：

- Chrome 136 起，`--remote-debugging-port` / `--remote-debugging-pipe` 对**默认数据目录**不再生效，必须搭配 `--user-data-dir`——带登录态的日常浏览器无法靠「重启注入」拿到调试口。
- Chrome 144 起改为 `chrome://inspect/#remote-debugging` 开关 + 授权弹窗；弹窗按**连接**触发：每条新的浏览器级 WebSocket 弹一次，同一条连接上可服务任意多 tab 与命令（社区逐项实测：[trycua/cua#5115](https://github.com/trycua/cua/pull/5115)）。该模式下不提供 `/json/*`。
- 因此 cdpa 的浏览器后端（`backend: web-access`）不直连浏览器，只复用本机浏览器 CDP proxy（provider：web-access skill 或 pp-ai-cli）已获授权的那一条长连接；逐命令直连会让用户每条命令被弹一次窗，也绕开了「一次授权」的设计意图。

选型与依赖边界见 [ADR-0001](adr/0001-routing-proxy-vs-direct.md)。

## 管道桥接（transport: pipe）

`--remote-debugging-pipe`：app 经继承来的 fd 3/4 管道通信，自己不监听任何端口。有的 app（Figma 126.1.2 起）把端口开关丢掉、只认这种方式，所以 cdpa 实现了桥接：launch 时由常驻的 `scripts/pipedaemon.mjs`（Node）spawn app 并持有管道，同时在 `127.0.0.1:<注册端口>` 上模拟 DevTools 端点（`/json/version`、`/json/list`、页面与浏览器级 WebSocket），其余命令照常连注册端口。

安全面与调试端口**等价**：桥接只听 loopback，但实例运行期间本机任意进程同样能经它完全控制 app——上面的风险模型与缓解（会话制、launch 从严、用完解绑 / 敏感 app 退出）原样适用。两点差异：管道只能在启动时继承，这类 app 只能 launch、不能 attach；桥接进程是 app 的父进程，不要手杀——用 `cdpa.mjs detach` 解绑（实例与桥接进程都常驻），不想留了就整个退出 app
