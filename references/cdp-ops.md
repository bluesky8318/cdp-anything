# cdp-ops — cdpa 命令速查与 web-access 语义对照

> 本文的 `cdpa.mjs <命令>` 即 `node <skill>/scripts/cdpa.mjs <命令>`（本 skill 没有全局命令）。命令完整列表以 `node <skill>/scripts/cdpa.mjs help` 为准。

所有命令 fail loudly：失败带原因与下一步指引。`--target <ref>` 接受 target id / url / title（精确匹配恰好 1 个才用；匹配到多个报「有歧义」并列出候选；没有精确匹配时按 url / title 的包含匹配且须唯一——title 会重名的 app 给 url 片段，如小米云服务的云相册用 `entries/gallery.html`）；省略时取 pattern 的 `default_target`（多窗口 app 用它钉住主窗口，如小豆芽），pattern 没写则取第一个 page target。

pattern 还能替省略 `--target` 的情况声明两条规则（显式 `--target` 不受它们影响）：`default_target_filter`（JS 表达式，在匹配到的每个 target 里求值，只有 true 的才是默认 target——同一个 url 下有多种视图的 app 用，如 Figma 的首页视图；一个都不满足时报「默认 target 选不出来」而不是落到别的窗口）、`target_tiebreak: viewport`（仍是多个时取视口面积最大的可见 page；都不可见或一样大仍报歧义）。

## 连接与会话

| 命令 | 说明 |
|---|---|
| `cdpa.mjs apps` | 列已注册软件与状态：● 在线（调试口可连）/ ○ 已安装未运行 / ✗ 未安装。○ 后标注安装依据：`[binary: 注册表实测]`（register --binary 录入的路径）/ `[binary: 惯例候选]`（pattern 声明的路径命中）/ `[data: 数据目录·推断，可能已卸载]` |
| `cdpa.mjs register <app> [--port <端口>] [--binary <路径>]` | 生成用户注册条目（pattern 探索完成后）。`--binary` 录入本机实测可执行文件路径——安装位置各机不同，录入后它优先于 pattern 的惯例候选；浏览器型不接受（浏览器定位靠 data_dir） |
| `cdpa.mjs use <app>` | 按名字切到已注册的软件（桌面 app 探注册端口；浏览器走 web-access），写入会话 |
| `cdpa.mjs attach <端口> [--app <名>]` | 连接已开调试端口的实例（零侵入） |
| `cdpa.mjs launch <app> [--yes]` | 冷启动注入（须确认；attach_only 拒绝）。可执行文件按链解析：注册表实测路径 → pattern 惯例候选；只找到数据目录（可能只是卸载残留）时拒绝并指引 `register --binary`；`transport: pipe` 的 app（如 Figma）由桥接进程带 `--remote-debugging-pipe` 启动，并在注册端口上模拟 DevTools 端点 |
| `cdpa.mjs detach [<app>]` | 解绑当前会话，实例常驻：进程与调试口不动，下次 use / launch / attach 直接复用；事件留痕 `~/.cdp-anything/sessions.jsonl`（敏感 app 用完建议手动完全退出，调试口开着=本机任意进程可控制它） |
| `cdpa.mjs doctor <app> [--json] [--target <ref>]` | 跑 pattern 检查点，输出 n/n passed；有不过的 exit 1（`--json` 把整份报告打到 stdout） |
| `cdpa.mjs session [--history]` | 查看当前会话；`--history` 看最近 20 条留痕事件（attach / launch / use / detach） |

## 原子操作 ↔ web-access 对照

| cdpa.mjs | web-access 等价 | 说明 |
|---|---|---|
| `cdpa.mjs targets [--json]` | `GET /targets` | 列窗口/tab；★ 标省略 --target 时实际作用的那个（pattern 的 default_target + filter / 决胜规则，没写则第一个 page）；选不出来不打 ★ 并说明原因 |
| `cdpa.mjs eval '<js>'` | `POST /eval` | Runtime.evaluate，returnByValue + awaitPromise |
| `cdpa.mjs click <sel>` | `POST /click` | JS click()，快，覆盖多数场景；`<sel>` 可以是 CSS 或 `text=可见文本` |
| `cdpa.mjs clickAt <sel>` | `POST /clickAt` | 真实手势（Input 域），算用户手势，能触发文件对话框；`<sel>` 同上（web-access 后端的 clickAt 只认 CSS） |
| `cdpa.mjs clickXY x y` | `GET /clickXY` | 视口坐标真实点击，可点中跨站 iframe |
| `cdpa.mjs frames` | `GET /frames` | 列 frame；跨进程 iframe 先看这个 |
| `cdpa.mjs type '<文本>'` | （Input.insertText） | 输入文本 |
| `cdpa.mjs key <k> [--modifiers <a,b>]` | — | 按键（仅桌面 app 直连）：`<k>` 是单个字符，或 backspace / tab / enter / escape / space / arrowleft / arrowup / arrowright / arrowdown / delete / insert / home / end / pageup / pagedown / f1–f12；`--modifiers` 逗号分隔：ctrl / alt / meta / shift |
| `cdpa.mjs scroll <y\|top\|bottom>` | `GET /scroll` | 滚动；到底触发懒加载 |
| `cdpa.mjs screenshot -o <路径>` | `GET /screenshot` | PNG；验证渲染结果 |
| `cdpa.mjs wake [--wait-until <js>] [--timeout <ms>] [--hold <ms>] [-o <路径>]` | — | 让后台 / 被遮挡窗口里的页面按可见、聚焦运行（仅桌面 app 直连）：CDP `Emulation.setFocusEmulationEnabled` + `Page.setWebLifecycleState('active')`。窗口被完全挡住时页面是 hidden、rAF 不触发，只在可见时推进的加载 / 动画会卡住（实测 Figma 的文件编辑器、首页搜索）。保持连接到 `--wait-until` 表达式为真（每 250ms 求值，默认上限 20 秒，超时 exit 1 并给出最后一次取值），再按 `--hold` 多保持一会儿（给并行的其它命令用）；`-o` 在同一会话里截图。不碰系统窗口、不抢焦点；会话断开后页面恢复原状 |
| `cdpa.mjs ax` | — | 无障碍树，canvas 类 app 的兜底感知 |
| — | `POST /new`、`/close`、`/navigate` | tab 管理：暂无专用命令，用 `eval window.open(...)` + `eval window.close()` 替代 |
| — | `POST /setFiles` | 文件上传：暂无专用命令，用 `eval` 设置 input.files 后 DataTransfer，或 clickAt 触发对话框 |

## eval 写法要点

- 返回值走 `returnByValue`：返回纯值（对象/数组/布尔），不要返回 DOM 节点
- 递归穿透 shadow DOM 的探查函数见 `scripts/discover.mjs` 的 DOM_PROBE_FN（可复制进 eval）
- 跨站 iframe 读不到 contentDocument：先 `cdpa.mjs frames` 拿 frameId，连它的 target（/json/list 里有）再操作

## 验证纪律

每个动作之后：

```bash
cdpa.mjs eval 'document.querySelector("<预期出现的选择器>") !== null'   # DOM 断言
cdpa.mjs screenshot -o /tmp/verify.png                                   # 视觉核对
```

「没报错」不是成功标准。
