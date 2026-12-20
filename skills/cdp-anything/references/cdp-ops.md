# cdp-ops — cdpa 命令速查与 web-access 语义对照

所有命令 fail loudly：失败带原因与下一步指引。`--target <ref>` 接受 target id / url / title；省略时取第一个 page target。

## 连接与会话

| 命令 | 说明 |
|---|---|
| `cdpa attach <端口> [--app <名>]` | 连接已开调试端口的实例（零侵入） |
| `cdpa launch <app> [--yes]` | 冷启动注入（须确认；attach_only 拒绝） |
| `cdpa stop [<app>]` | 结束 launch 实例并恢复正常启动 |
| `cdpa session` | 查看当前会话 |

## 原子操作 ↔ web-access 对照

| cdpa | web-access 等价 | 说明 |
|---|---|---|
| `cdpa targets [--json]` | `GET /targets` | 列窗口/tab；★ 标第一个 page |
| `cdpa eval '<js>'` | `POST /eval` | Runtime.evaluate，returnByValue + awaitPromise |
| `cdpa click <sel>` | `POST /click` | JS el.click()，快，覆盖多数场景 |
| `cdpa clickAt <sel>` | `POST /clickAt` | 真实手势（Input 域），算用户手势，能触发文件对话框 |
| `cdpa clickXY x y` | `GET /clickXY` | 视口坐标真实点击，可点中跨站 iframe |
| `cdpa frames` | `GET /frames` | 列 frame；跨进程 iframe 先看这个 |
| `cdpa type '<文本>'` | （Input.insertText） | 输入文本 |
| `cdpa key <k> [--modifiers]` | — | 按键；modifiers: ctrl/alt/shift/meta |
| `cdpa scroll <y\|top\|bottom>` | `GET /scroll` | 滚动；到底触发懒加载 |
| `cdpa screenshot -o <路径>` | `GET /screenshot` | PNG；验证渲染结果 |
| `cdpa ax` | — | 无障碍树，canvas 类 app 的兜底感知 |
| — | `POST /new`、`/close`、`/navigate` | tab 管理：v0.1 用 `eval window.open(...)` + `eval window.close()` 替代，专用命令 v0.2 |
| — | `POST /setFiles` | 文件上传：v0.1 用 `eval` 设置 input.files 后 DataTransfer，或 clickAt 触发对话框 |

## eval 写法要点

- 返回值走 `returnByValue`：返回纯值（对象/数组/布尔），不要返回 DOM 节点
- 递归穿透 shadow DOM 的探查函数见 `src/discover.mjs` 的 DOM_PROBE_FN（可复制进 eval）
- 跨站 iframe 读不到 contentDocument：先 `cdpa frames` 拿 frameId，连它的 target（/json/list 里有）再操作

## 验证纪律

每个动作之后：

```bash
cdpa eval 'document.querySelector("<预期出现的选择器>") !== null'   # DOM 断言
cdpa screenshot -o /tmp/verify.png                                   # 视觉核对
```

「没报错」不是成功标准。
