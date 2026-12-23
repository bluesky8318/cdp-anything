# troubleshooting — 故障 → 处置表

| 症状 | 可能原因 | 处置 |
|---|---|---|
| 所有命令 exit 2，输出「未检测到 web-access」 | web-access skill 未安装（强依赖） | 把输出里的安装指引原样告诉用户：`npx skills add eze-is/web-access`；装在别处则设 `CDPA_WEB_ACCESS_DIR` 指向那个目录。不要自己装、不要绕过 |
| `/json/version` 连不上（launch 后超时） | app 过滤了调试参数 / fuses 禁用 | 该 app 对本方案不适用——如实记录，不硬绕；换官方 API 或别的通道 |
| launch 后秒退、端口永远不通 | 单实例锁：第二实例把参数移交既有实例后退出 | 完全退出全部实例（含托盘/后台）再 launch；pattern 里记录该 app 的锁行为 |
| attach 报 `/json/list` 403 | Chromium 对 Host 头校验 | 用 `127.0.0.1` 而非 `localhost` 或域名（cdpa 已内置 127.0.0.1，检查代理软件是否改写了请求） |
| targets 里没有预期窗口 | 多窗口 app 的 target 拓扑与预期不同 | `cdpa.mjs targets --json` 全量看；按 title/url 重新认主窗口并回写 pattern 的 targets_topology |
| eval 报「选择器未命中」 | 内容在 shadow DOM / iframe / canvas | eval 递归穿透 shadowRoot（discover.mjs 的 DOM_PROBE_FN）；iframe 先 `cdpa.mjs frames`；canvas 转 `cdpa.mjs ax` + clickXY |
| click 无效果 | 元素监听的是真实手势而非 JS click | 改用 `cdpa.mjs clickAt`（Input 域真实点击） |
| 端口被占（9300 段） | registry 冲突或残留实例 | doctor 会报；先查占用进程，别静默换端口——端口是 registry 登记的契约 |
| agent 沙箱读 userData 报 EPERM | macOS TCC 保护路径 | 不在沙箱里读该路径；把需要的文件操作写成命令交给用户终端执行 |
| launch 确认卡住不返回 | 非交互环境读 stdin 阻塞 | 脚本/CI 场景用 `--yes`；交互场景保持确认（从严口径） |
| doctor 某检查点红 | app 升级导致选择器漂移 | 按 pattern-discipline 回写：修选择器 → 更新 verified_app_version 与 updated |
