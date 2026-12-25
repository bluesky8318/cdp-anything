# troubleshooting — 故障 → 处置表

| 症状 | 可能原因 | 处置 |
|---|---|---|
| 浏览器型的命令（`use chrome`、`--app chrome` 等）exit 2，输出「未检测到浏览器 CDP proxy（web-access 或 pp-ai-cli）」 | 本机一个 provider 都没有，且 proxy 没在跑。桌面 app 的命令不受影响 | 把输出里的安装指引原样告诉用户：任装 web-access（`npx skills add eze-is/web-access -g`；装在别处则设 `CDPA_WEB_ACCESS_DIR`）或 pp-ai-cli（放进 PATH / `~/.bun/bin`，或设 `CDPA_PP_AI_CLI`）。不要自己装、不要绕过 |
| 浏览器型的命令 exit 1，输出「…这一路依赖本机 CDP proxy…下一步：运行 `node <web-access 目录>/scripts/check-deps.mjs`」或「…`pp-ai-cli web ensure`」 | proxy 没在跑，但本机有 provider | 按输出里的「下一步」拉起 proxy（web-access 的前置检查会弹一次浏览器授权窗，先告知用户）；`cdpa.mjs register chrome` 与 `apps` 的提示也会指到同一条命令 |
| `/json/version` 连不上（launch 后超时） | app 过滤了调试参数 / fuses 禁用 | 该 app **不支持 CDP**：按 DISCOVER.md 阶段 2 读它的主进程代码，确认没有可用条件（管道 / 环境变量）后登记到 `patterns/registry.json` 的 `unsupported` 并写进 README；不换通道硬绕（ADR-0003） |
| launch 后秒退、端口永远不通 | 单实例锁：第二实例把参数移交既有实例后退出 | 完全退出全部实例（含托盘/后台）再 launch；pattern 里记录该 app 的锁行为 |
| attach 报 `/json/list` 403 | Chromium 对 Host 头校验 | 用 `127.0.0.1` 而非 `localhost` 或域名（cdpa 已内置 127.0.0.1，检查代理软件是否改写了请求） |
| targets 里没有预期窗口 | 多窗口 app 的 target 拓扑与预期不同 | `cdpa.mjs targets --json` 全量看；按 title/url 重新认主窗口并回写 pattern 的 targets_topology |
| eval 报「选择器未命中」 | 内容在 shadow DOM / iframe / canvas | eval 递归穿透 shadowRoot（discover.mjs 的 DOM_PROBE_FN）；iframe 先 `cdpa.mjs frames`；canvas 转 `cdpa.mjs ax` + clickXY |
| click 无效果 | 元素监听的是真实手势而非 JS click | 改用 `cdpa.mjs clickAt`（Input 域真实点击） |
| 端口被占（9300 段） | registry 冲突或残留实例 | doctor 会报；先查占用进程，别静默换端口——端口是 registry 登记的契约 |
| agent 沙箱读 userData 报 EPERM | macOS TCC 保护路径 | 不在沙箱里读该路径；把需要的文件操作写成命令交给用户终端执行 |
| launch 确认卡住不返回 | 非交互环境读 stdin 阻塞 | 脚本/CI 场景用 `--yes`；交互场景保持确认（从严口径） |
| doctor 某检查点红 | app 升级导致选择器漂移 | 按 pattern-discipline 回写：修选择器 → 更新 verified_app_version 与 updated |
| launch / 手动 `open` 后 app 秒退，stderr 有 `<App>: bad option: --remote-debugging-port=N` | 启动方环境带 `ELECTRON_RUN_AS_NODE=1`（在 Electron 类 agent 的内嵌终端里常见）；macOS `open` 会把调用方环境传给 app，Electron 应用就以 Node 模式启动 | `cdpa.mjs launch` 已剔除该变量与 `NODE_OPTIONS`；手动启动用 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS open -a <App> --args --remote-debugging-port=<port>`。抓 stderr 最快：`open --stderr <文件> …` |
| launch 后秒退，stderr 只有「[security] Debugging switches are unavailable in packaged applications.」 | 厂商在 app 自己的代码里黑名单了 `remote-debugging-port` / `remote-debugging-pipe` / `inspect*`，打包版里还删 `NODE_OPTIONS`、fuse 关掉 NodeOptionsEnv / NodeCliInspectArguments（实测小米互联服务 4.0.5） | **不支持**——登记到 registry.json 的 `unsupported`（小米互联服务 4.0.5 已登记），如实告诉用户；不做注入式绕过、不换通道（ADR-0003） |
| launch 成功但紧接着 doctor / eval 报找不到 target 或 title 为空 | 页面还在加载，窗口 title 没出来 | launch 会等 default_target 最多 10 秒；超时后 `cdpa.mjs targets` 看，等 title 出来再 doctor |
| `--target <title>` 报「有歧义：N 个 target…」 | 多个 target 的 title 或 url 相同（如小米云服务的云相册与设置页都叫 Xiaomi Cloud） | 按报错列出的候选改用 url 片段（`--target entries/gallery.html`）或 target id；不要靠 title |
| 目标页面在 targets 里是 `[webview]`，对主窗口 eval 找不到元素 | 模块页是独立的 webview target，不在主窗口的 frame 树里 | `--target` 指到那个 webview（title 或 url 片段）；id 每次启动都变，别写死 |
| 同一页面几个 tab 的统计数加在一起 | tab 面板常驻挂载，只切换显示 | 选择器限定在当前面板内（如 `.ant-tabs-tabpane-active …`） |
| launch 等满 20 秒报「调试端口没有就绪」，启动日志里没有任何提示 | app 在新版本里把调试开关静默剥掉了（实测 WorkBuddy 国内版 5.14.0），或者被别的机制拦下 | 先看 launch 开头有没有「⚠ 已安装版本 X，pattern 验证过的是 Y」——版本不一致就按 pattern-discipline 重验；确认是新版剥了开关 → 读它的主进程代码看剥离有没有条件（WorkBuddy 国内版 5.14.0 只在 `NODE_ENV=development` 下不剥 → pattern 的 `launch_env`，见 app_workbuddy.md）；无条件可用的标不支持 |
| `use <app>` / `--app <app>` 报「不支持 CDP，本项目操作不了它」 | 这个软件已登记为打不开调试口（registry.json 的 `unsupported`） | 如实告诉用户；不换系统无障碍树等通道。厂商出了新版本、或发现有 `launch_env` / 管道这类条件时，重新核对后再接入 |
| launch 开头打印「⚠ 已安装版本 … pattern 验证过的是 …」 | app 自动升级了 | `cdpa.mjs doctor <app>` 看检查点与版本行；全绿也要把 pattern 里的语义操作挑关键的重验，再更新 `verified_app_version` |
| 对 app 进程发 SIGTERM 后窗口关了、进程还在 | 这个 app 不响应 SIGTERM（实测 WorkBuddy） | cdpa 的 launch 会先走 CDP `Browser.close` 与 Apple Event quit；手动处理用 `osascript -e 'tell application id "<bundle id>" to quit'`，不要 `kill -9` |
| launch 请退旧实例时报「✗ 调试实例没有完全退出（pid: …）（Apple Event 退出没有成功：…用户已取消。(-128)…）」 | 有的 app 收到 `Browser.close` 后只关调试口、进程拖延几秒到几分钟才退（实测 MiniMax Design 4.0.24）；正在退出的 app 会取消新来的 Apple Event quit（-128），SIGTERM 也拦不住 | cdpa 已隔一拍自动重试 quit；仍失败就等它自己退完（几分钟内），期间别强杀（丢状态），再重跑 `cdpa.mjs launch <app>`——实例已退出时会当「未运行」走正常启动，无需手动清理 |
| launch 成功、端口在线，页面却一直停在「Loading」/ 骨架屏，`eval document.visibilityState` 是 hidden | 窗口被别的窗口完全挡住（macOS）：页面不渲染、rAF 不触发，只在可见时推进的加载卡住（实测 Figma 126.13.7 的文件编辑器与首页搜索） | 不抢焦点。对那个 target 跑 `cdpa.mjs wake --wait-until '<加载完成的条件>'`；首页类操作在后台挂 `cdpa.mjs wake --hold <ms>` 再做。会话断开后页面回到 hidden，已经加载完的不回退 |
| `eval` / 自己写的勘察脚本对某个 target 永不返回 | 有的 target 不回应 Runtime.evaluate（实测 Figma 126.13.7 的无标题 page） | 不要对无标题的 target 求值；勘察脚本每一步都带超时。cdpa 选 target 时的探测（过滤器 / 量视口）已内置 1.5 秒上限，不会因此挂住 |
| 报「默认 target 选不出来：N 个 target 匹配「…」，但没有一个满足 pattern 的 default_target_filter」 | 匹配 `default_target` 的 target 在，但默认视图还没加载出来（或已关闭） | 等几秒重试（窗口被挡住时先 `wake`）；`cdpa.mjs targets` 看现在有哪些；显式 `--target` 不经过滤器，由调用方自己负责 |
| 省略 --target 报「有歧义：…但没有一个可见」或「…视口一样大」 | pattern 声明了 `target_tiebreak: viewport`，匹配到的却都不可见 / 一样大（如 Figma 打开文件后首页视图与文件标签都是 1400×862） | 用 `--target <id>` 或 url 片段明确指定；能稳定复现时由 pattern 作者补 `default_target_filter` |
| launch 等满 20 秒报端口没就绪，app 明明起来了，日志里什么都没有（Figma） | app 静默丢弃了 `--remote-debugging-port`（Figma 126.1.2 起），只认 `--remote-debugging-pipe` | pattern 写 `transport: pipe`（launch 走管道桥接）；别的 app 先查它的主进程代码剥了哪些开关，如实记录，不硬绕 |
| launch / use 报「…未安装（本机既没有 binary 候选路径里的可执行文件，也没有 data_dir 数据目录）」或「只找到「<app>」的数据目录（…），没有可执行文件」 | 安装位置不在 pattern 的惯例候选里（自选安装目录），或只剩数据目录（卸载残留也算「装过」的证据）；launch 只认真实可执行文件 | 装在非默认位置：`cdpa.mjs register <app> --binary <可执行文件路径>` 录入实测路径后重试；确实没装：先装 app（数据目录命中只是推断，cdpa 不猜可执行文件在哪） |
