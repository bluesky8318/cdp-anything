# 安全说明：调试端口的来龙去脉

## 风险模型

CDP 端口（`--remote-debugging-port`）开启期间，**本机任意进程**可经 `127.0.0.1:<port>` 完全控制目标软件：读取页面/DOM 数据、执行任意 JS、注入鼠标键盘事件、截图。它是一个本机提权面，不是 app 自己的功能开关。

风险限于本机（Chromium 只绑 loopback），但意味着：不要在不受信任的机器上跑；不要对装着敏感数据且你不掌控本机环境的 app 开端口。

## cdpa 的缓解

- **会话制**（launch/stop）：调试端口只在会话内存在，stop 杀掉带参数实例并恢复正常启动
- **attach 不改进程**：只连接既有实例，断连即止
- **launch 从严**：执行前输出将退出的应用并等待确认
- **浏览器 attach-only**：Chrome 是日常环境，cdpa 永不对它 launch

## Chrome 的特殊限制

已核实（2026-12-22，来源：Chrome 官方博客 [remote-debugging-port](https://developer.chrome.com/blog/remote-debugging-port) 与 [chrome-devtools-mcp-debug-your-browser-session](https://developer.chrome.com/blog/chrome-devtools-mcp-debug-your-browser-session)）：

- Chrome 136 起，`--remote-debugging-port` / `--remote-debugging-pipe` 对**默认数据目录**不再生效，必须搭配 `--user-data-dir`——带登录态的日常浏览器无法靠「重启注入」拿到调试口。
- Chrome 144 起改为 `chrome://inspect/#remote-debugging` 开关 + 授权弹窗；弹窗按**连接**触发：每条新的浏览器级 WebSocket 弹一次，同一条连接上可服务任意多 tab 与命令（社区逐项实测：[trycua/cua#5115](https://github.com/trycua/cua/pull/5115)）。该模式下不提供 `/json/*`。
- 因此 cdpa 的浏览器后端（`backend: web-access`）不直连浏览器，只复用 web-access proxy 已获授权的那一条长连接；逐命令直连会让用户每条命令被弹一次窗，也绕开了「一次授权」的设计意图。

选型与依赖边界见 [ADR-0001](adr/0001-routing-proxy-vs-direct.md)。

## 加固路线（v2 评估）

`--remote-debugging-pipe`：经 fd 3/4 管道通信，不监听任何端口——要求 cdpa 作为父进程启动目标 app，与 launch 场景天然匹配。attach 场景无法使用 pipe。
