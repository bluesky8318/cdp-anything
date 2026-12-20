# lifecycle — launch / attach / stop 行为与确认口径

## attach（零侵入，优先）

- 前提：目标已在带调试端口运行
- 行为：`/json/version` 探活 → 写会话（`~/.cdpa/session.json`：mode/port/app/pid）
- 适用：浏览器（Chrome 通道）、用户手动带参数启动的 app、其他工具留下的调试端口
- 结束：无需要还原的状态，任务完即完（会话可留着复用，`cdpa session` 查看）

## launch（会话制，从严）

- 行为：读 pattern（binary + port）→ 检测运行实例 → **有实例时必须确认**（`--yes` 仅限 CI/脚本）→ 冷启动 `<binary> --remote-debugging-port=<port>` → 轮询端口就绪（20s 超时）→ 写会话
- 确认口径（本人拍板 v1 从严）：**每次 launch 前明确告知「将退出 X（pid …）并以调试模式重启，未保存状态可能丢失」，得到同意才执行**；没有运行实例时直接启动，但也要说明这是调试模式启动
- attach_only（浏览器）：pattern 标注后 launch 直接拒绝——浏览器是用户日常环境，永不注入
- 前置硬校验：port 必须已在 registry.json 登记（9300-9399 段）

## stop（还原）

- 只对 launch 会话有意义：SIGTERM 结束注入实例 → 等退出（8s）→ 恢复正常启动（darwin：`open -a <App>`；其他平台：不带参数重跑 binary）→ 清会话
- attach 会话执行 stop 只清会话记录，不碰目标进程

## 端口约定

- 9300-9399 为本工具保留段；每个 app 在 registry.json 固定一个（可预测、便于 attach）
- 9222 为 Chrome 惯用、9223 等已在用的端口不属于本工具分配范围；冲突时 doctor 报错，不自动抢占
