# cdp-ops — cdpa 命令速查与 web-access 语义对照

> 本文的 `cdpa.mjs <命令>` 即 `node <skill>/scripts/cdpa.mjs <命令>`（本 skill 没有全局命令）。命令完整列表以 `node <skill>/scripts/cdpa.mjs help` 为准。

所有命令 fail loudly：失败带原因与下一步指引。`--target <ref>` 接受 target id / url / title（精确匹配恰好 1 个才用；匹配到多个报「有歧义」并列出候选；没有精确匹配时按 url / title 的包含匹配且须唯一——title 会重名的 app 给 url 片段，如小米云服务的云相册用 `entries/gallery.html`）；省略时取 pattern 的 `default_target`（多窗口 app 用它钉住主窗口，如小豆芽），pattern 没写则取第一个 page target。

## 连接与会话

| 命令 | 说明 |
|---|---|
| `cdpa.mjs use <app>` | 按名字切到已注册的软件（桌面 app 探注册端口；浏览器走 web-access），写入会话 |
| `cdpa.mjs attach <端口> [--app <名>]` | 连接已开调试端口的实例（零侵入） |
| `cdpa.mjs launch <app> [--yes]` | 冷启动注入（须确认；attach_only 拒绝） |
| `cdpa.mjs stop [<app>]` | 结束 launch 实例并恢复正常启动 |
| `cdpa.mjs doctor <app> [--json] [--target <ref>]` | 跑 pattern 检查点，输出 n/n passed；有不过的 exit 1（`--json` 把整份报告打到 stdout） |
| `cdpa.mjs session` | 查看当前会话 |

## 原子操作 ↔ web-access 对照

| cdpa.mjs | web-access 等价 | 说明 |
|---|---|---|
| `cdpa.mjs targets [--json]` | `GET /targets` | 列窗口/tab；★ 标省略 --target 时实际作用的那个（pattern 的 default_target，没写则第一个 page） |
| `cdpa.mjs eval '<js>'` | `POST /eval` | Runtime.evaluate，returnByValue + awaitPromise |
| `cdpa.mjs click <sel>` | `POST /click` | JS click()，快，覆盖多数场景；`<sel>` 可以是 CSS 或 `text=可见文本` |
| `cdpa.mjs clickAt <sel>` | `POST /clickAt` | 真实手势（Input 域），算用户手势，能触发文件对话框；`<sel>` 同上（web-access 后端的 clickAt 只认 CSS） |
| `cdpa.mjs clickXY x y` | `GET /clickXY` | 视口坐标真实点击，可点中跨站 iframe |
| `cdpa.mjs frames` | `GET /frames` | 列 frame；跨进程 iframe 先看这个 |
| `cdpa.mjs type '<文本>'` | （Input.insertText） | 输入文本 |
| `cdpa.mjs key <k> [--modifiers <a,b>]` | — | 按键（仅桌面 app 直连）：`<k>` 是单个字符，或 backspace / tab / enter / escape / space / arrowleft / arrowup / arrowright / arrowdown / delete / insert / home / end / pageup / pagedown / f1–f12；`--modifiers` 逗号分隔：ctrl / alt / meta / shift |
| `cdpa.mjs scroll <y\|top\|bottom>` | `GET /scroll` | 滚动；到底触发懒加载 |
| `cdpa.mjs screenshot -o <路径>` | `GET /screenshot` | PNG；验证渲染结果 |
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
