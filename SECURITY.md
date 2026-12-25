# 安全政策

## 调试端口的本质风险

`--remote-debugging-port` 开启的 CDP 端口是**本机提权面**：端口开着期间，本机任意进程都可以经它完全控制目标 app——读取数据、执行任意 JS、注入输入事件。CDP 只绑定 127.0.0.1，风险范围限于本机，但请不要在不受信任的机器上使用本工具。

缓解措施（cdpa 内建）：

- 会话制：`launch` 注入端口前明确确认；`detach` 解绑会话（2026-12-25 起实例常驻：进程与调试口保持运行以便复用，**风险面随之留存**——敏感 app 用完请手动完全退出）
- `attach` 只连接、不改动进程；断连即结束
- doctor / discover 的输出不含页面数据本身，只含结构信息与路径
- 管道桥接（`transport: pipe`，如 Figma）：app 不开端口、只经继承来的管道通信；cdpa 用常驻桥接进程持有管道，并在 `127.0.0.1:<注册端口>` 上模拟 DevTools 端点。安全面与调试端口**等价**（同样只听 loopback、同样只在会话内存在），见 [docs/security-notes.md](docs/security-notes.md)
- pattern 的 `launch_env`（launch 时注入的环境变量）在确认文案里点名，随实例常驻（detach 不还原环境——要回平时环境，手动完全退出 app 后自己正常打开）；它可能让 app 换一套登录态（如 WorkBuddy 国内版 5.14.0 的开发态），launch 前先让用户知道

## 已知边界

- 浏览器（chrome / edge）**永不由 cdpa 启动**：Chrome 136 起 `--remote-debugging-port` 对默认数据目录失效（官方要求搭配 `--user-data-dir`）；Chrome 144 起改为 `chrome://inspect/#remote-debugging` 开关 + **逐连接授权弹窗**。cdpa 的浏览器后端不直连浏览器，只复用本机浏览器 CDP proxy（provider：web-access skill 或 pp-ai-cli）已获授权的那一条长连接——授权与连接安全由提供 proxy 的那个工具自己的机制约束，cdpa 不扩大它。详见 [docs/security-notes.md](docs/security-notes.md)
- 主进程不可达：CDP 只到渲染层，无法读取 Node 主进程数据；这既是能力边界也是安全边界

## 报告漏洞

请通过 GitHub Security Advisories（Security 标签 → Report a vulnerability）私下报告，不要开公开 issue。
