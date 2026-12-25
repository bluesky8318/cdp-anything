---
app: chrome
kind: browser
backend: web-access
attach_only: true
inspect_url: chrome://inspect/#remote-debugging
data_dir:
  darwin: ~/Library/Application Support/Google/Chrome
  linux: ~/.config/google-chrome
  win: %LOCALAPPDATA%/Google/Chrome/User Data
verified_app_version: 159.0.8154.113
updated: 2026-12-23
targets_topology: |
  每个 tab 一个 page target；没有「主窗口」，也没有默认 tab
  操作必须显式 --target <id|url|title>；cdpa.mjs targets --app chrome 列出现有 tab
---

## 平台特征

- UI 技术形态：标准 DOM，每个 tab 一棵文档树。连接由本机的浏览器 CDP proxy 持有（默认 `http://127.0.0.1:3456`；下文的验证都是在 provider = web-access skill 的机器上做的），cdpa.mjs 不直连浏览器。
- 启动方式：只能 attach，永不 launch。Chrome 136 起 `--remote-debugging-port` 对默认数据目录无效；Chrome 144 起在浏览器里打开 `chrome://inspect/#remote-debugging`，勾选「Allow remote debugging for this browser instance」。
- 授权：按「连接」弹窗，每条新的浏览器级 WebSocket 弹一次；proxy 持有的那条长连接授权一次后，所有命令复用。`cdpa.mjs register chrome` 触发的就是这唯一一次弹窗。
- 调试端口：每次启动都可能变，写在 `<data_dir>/DevToolsActivePort` 第 1 行。该模式下不提供 `/json/version`、`/json/list`，所以按端口 `attach` 对它无效，只能按名字走浏览器后端（`backend: web-access`）。
- userData 目录：即 `data_dir`（浏览器身份 = 这个目录，web-access 以它 pin 连接）。

真机验证记录：2026-12-23，macOS，Chrome 159.0.8154.113 —— `cdpa.mjs register chrome` → proxy「reconnecting... [复用已有实例]」→「ready (Chrome)」→ `/health` `connected: true`（chromePort 9222）→ doctor 在临时 about:blank tab 上 2/2 passed。

动词核对（同日同版本，全部在自开的 about:blank tab 上做，不碰用户的 tab）：`eval` / `clickAt` / `type` / `scroll` / `screenshot` / `targets --target` 每一步都用程序化断言核对结果；`key` 明确报不支持（exit 1）。

共同前提：下文所有命令都带 `--app chrome --target <id|url|title>`，`<ref>` 的匹配规则（见 `scripts/cdp.mjs` 的 `pickTarget`）：id / 完整 url / 完整 title 精确匹配恰好 1 个才用，匹配到多个会报「有歧义」并列出候选；没有精确匹配时按 url 或 title 的包含匹配，同样必须唯一。

## 语义操作

均只写真机跑通的。命令形式：`node scripts/cdpa.mjs <动词> … --app chrome --target <ref>`。

### 确认目标 tab 存在
- 步骤：`targets --app chrome --target <ref>`（不带 `--target` 列出全部 tab）。
- 验证：存在 → 打印「targets（--target <ref> 命中 1 个）」、exit 0；不存在 → 「✗ 找不到 target：<ref>」、exit 1。加 `--json` 输出 `{ id, type: 'page', title, url }` 数组。
- 说明：操作命令自己也用同一套匹配，所以先跑这一条就能避免把操作落到别的 tab 上。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 执行 JS
- 步骤：`eval --app chrome --target <ref> '<表达式>'`；表达式抛异常时命令报错（exit 1），不吞。
- 验证：字符串原样打印，其它类型按 JSON 打印。实测读取 `window.scrollY`、输入框 `.value`、`document.activeElement.id` 均与页面实际状态一致。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 真实手势点击（选择器）
- 步骤：`clickAt --app chrome --target <ref> '<CSS 选择器>'`。
- 验证：成功打印「✓ 已真实点击 <选择器>」；实测给按钮挂 `onclick` 计数后点击，计数从 0 变 1——是真实的鼠标事件，不是 `el.click()`。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 向输入框写值
- 步骤：先聚焦 `eval --app chrome --target <ref> 'document.querySelector("<选择器>").focus()'`，再 `type --app chrome --target <ref> '<文本>'`。
- 验证：打印「✓ 已输入 N 字符」；实测 `input.value` 等于输入的文本。
- 边界：这是往已聚焦的可输入元素里插入文本，不是逐键按键（没有 keydown / keyup）；是否触发具体前端框架的输入监听，未验证，用到时先自己 `eval` 核对。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 滚动到指定位置
- 步骤：`scroll --app chrome --target <ref> <像素>`。
- 验证：打印「✓ 已滚动 N」；实测页面高 3000px 时滚 500，`window.scrollY` 为 500。
- 未验证：`top` / `bottom` 方向参数没有实测，不在这里下结论。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 截图
- 步骤：`screenshot --app chrome --target <ref> -o <路径.png>`。
- 验证：打印「✓ 截图已存：<路径>」；实测产物 27619 字节、文件头为 PNG 签名（`89 50 4E 47 0D 0A 1A 0A`）。
- 发现：2026-12-23 @ Chrome 159.0.8154.113。

### 按键（不支持）
- `key` 在浏览器后端直接报错 exit 1：「浏览器后端（web-access）不支持 key——浏览器后端的 HTTP API（以 web-access 的为准）不提供」。需要按键时走提供 proxy 的那个工具（web-access skill / pp-ai-cli）自己的流程。
- 发现：2026-12-23 @ Chrome 159.0.8154.113；报错文案 2026-12-25 复核（同版本，provider = web-access skill）。

### 没有对应动词的事
- 新开 / 关闭 tab：`cdpa.mjs` 目前没有开新 tab 的动词；`doctor` 内部会自开一个 about:blank 临时 tab 并在结束时关掉。agent 自己要空白工作区，走 web-access skill。
- 没实测、不作承诺的动词：`click`（JS 点击）、`clickXY`（坐标点击）、`frames`。

## 检查点

### browser-identity
```check
eval: navigator.userAgent.includes('Chrome/')
expect: true
```

### blank-scratch-tab
```check
eval: location.href
expect: about:blank
```

检查点由 doctor 在 `about:blank` 临时 tab 上执行，不碰用户的 tab。

## 已知陷阱

- 按端口连接（`cdpa.mjs attach 9222` 之类）对日常 Chrome 无效：`/json/*` 返回 404。按名字用：`--app chrome`。（发现：2026-12-23 @ Chrome 159.0.8154.113）
- 没有「默认 tab」：操作命令不传 `--target` 会直接报错，这是有意的——不替用户挑 tab。（发现：2026-12-23 @ Chrome 159.0.8154.113）
- `navigator.userAgent` 里的版本是 `Chrome/159.0.0.0`（主版本真实、其余归零）；精确版本以应用包 Info.plist 的 `CFBundleShortVersionString` 为准。（发现：2026-12-23 @ Chrome 159.0.8154.113）
