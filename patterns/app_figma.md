---
app: figma
binary:
  darwin: [/Applications/Figma.app/Contents/MacOS/Figma]
data_dir:
  darwin: ~/Library/Application Support/Figma
transport: pipe
default_target: www.figma.com
default_target_filter: |
  !!document.querySelector('[data-testid=file-browser-desktop-header]')
target_tiebreak: viewport
port: 9339
verified_app_version: 126.13.7
updated: 2026-12-25
targets_topology: |
  首页视图（文件浏览器）= page，title「Recents – Figma」等随页面变，url 形如 https://www.figma.com/files/<组织 id>/recents-and-sharing/recently-viewed?fuid=<用户 id>——default_target 指它（靠 default_target_filter 认出来，不靠 title）
  文件标签 = 打开文件时复用一个预加载页：url 变成 https://www.figma.com/design/<key>/<文件名>（设计文件）或 https://www.figma.com/board/<key>/<文件名>（FigJam），title「<文件名> – Figma」；关标签后这个 target 消失
  预加载页 = page，url https://www.figma.com/desktop_new_tab?fuid=…（0×0；刚起时 title 就是它自己的 url，含 fuid / org_id；加载完成后 title 变「New File – Figma」，视口仍是 0×0），每打开一个文件就再新起一个
  壳窗口标签条 = page，title「Figma」，url 以 file:// 开头、路径以 /app.asar/shell.html 结尾（高约 38px；`--target shell.html`）
  弹出窗口 = page，url 形如 …/files/<组织 id>/feed?fuid=…（400×600）；另有若干 worker 和 1 个无标题的 page（不回应 Runtime.evaluate，别碰）
---

## 平台特征

- 调试通道：`--remote-debugging-port` 从 126.1.2 起被静默丢弃（端口永不打开，日志里什么都没有），可用的只有 `--remote-debugging-pipe`。pattern 的 `transport: pipe` → `cdpa.mjs launch figma` 由桥接进程（scripts/pipedaemon.mjs）spawn 可执行文件并持有管道，在 127.0.0.1:9339 上模拟 DevTools 端点；之后的命令与端口型 app 完全一样（都作用于注册端口）。
- 只有 launch 能用：管道必须在进程启动时继承，运行中的 Figma 没有调试通道，`attach` 不适用。`launch` 会先请正在运行的 Figma 退出，再带管道启动。
- 窗口被别的窗口完全挡住时（macOS 的 occlusion），所有页面 `document.visibilityState` 都是 hidden、requestAnimationFrame 不触发：文件编辑器永远停在加载页、首页搜索一直是骨架屏。这类操作先 `cdpa.mjs wake`（见语义操作）；wake 不碰系统窗口、不抢焦点。
- 形态：Electron 壳 + 多个内容视图。首页视图和文件标签都是完整的 www.figma.com 页面，不在彼此的 frame 树里，各自是一个 target。
- 隐私：url 带 fuid / org_id（账号与组织标识），title 与文件名是用户内容——targets 的输出、日志、文档都不要原样保留。
- fuses：RunAsNode / NodeOptions / NodeCliInspect 都是关闭的，没有环境变量旁路。常驻的 FigmaAgent.app 是另一个程序，与此无关，不要动它。
- 敏感度：设计稿是用户资产。本 pattern 只收录「看」的操作（读状态、搜索、打开文件截图）；新建 / 编辑 / 删除 / 分享一律不写。

真机验证记录：2026-12-23–24，macOS，Figma 126.13.7（Electron 45.8.0，Chrome/156.0.8078.149）——launch（管道桥接）→ targets → doctor → 打开设计文件与 FigJam 各一个（都是新手模板 Figma basics / FigJam basics）并截图 → 关标签 → 首页搜索 → stop。（记录里的 `stop` 是当时的命令：结束桥接进程并让 app 退出；现在叫 `detach`，只解绑，桥接进程与 app 都常驻。）只打开过这两个模板文件，没有新建、编辑、删除任何文件。

动词核对（同版本）：launch / stop（现名 detach）/ targets / eval / clickAt（CSS 与 text=）/ type / screenshot / wake / doctor；`click`（JS 点击）对卡片按钮没有核对（打开文件一律 clickAt）；`key Escape` 核对为对搜索弹层无效；scroll / ax / frames 没有核对。验证中动过的视图状态（搜索框、打开的文件标签）都已还原。

共同前提：先 cdpa.mjs use figma。省略 --target 的命令作用于首页视图（default_target + default_target_filter）。操作标签条加 `--target shell.html`，操作文件标签用 `--target <id>`。窗口不在最前时，依赖页面推进的操作先在后台挂一个 `cdpa.mjs wake --hold <毫秒>`（作用于默认 target），文件标签用带 --wait-until 的 wake。下文 <cdpa> 代指 node scripts/cdpa.mjs。

## 语义操作

### 确认 Figma 在线并列出视图
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（N，其中 page M）：」，首页视图那行以 ★ 开头（url 路径在 /files/ 下）；开着文件时多一行 /design/<key>/ 或 /board/<key>/ 的 page。离线 → exit 1，stderr 打印「✗ 「figma」离线（注册端口 9339 无响应）。下一步：…」。
- 边界：target id 每次启动都变，不要写死 id；无标题的 page 永不回应 eval；预加载页的 title 是含 fuid 的 url，原样打印会泄露标识。
- 发现：2026-12-23 @ Figma 126.13.7。

### 读取首页视图状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  JSON.stringify({ home: !!document.querySelector('[data-testid=file-browser-desktop-header]'), path: location.pathname.replace(/\/(files|design|board)\/[A-Za-z0-9]+/, '/$1/<id>'), tabs: [...document.querySelectorAll('[role="tablist"] [role="tab"]')].map((t) => t.getAttribute('aria-selected') === 'true'), cards: document.querySelectorAll('[role="listitem"]').length, viewport: [innerWidth, innerHeight], visible: document.visibilityState })
  ```
- 验证：首页视图 → home 为 true、tabs 里恰有一个 true（当前标签页）、cards 是文件卡片数（实测 4）、viewport 实测 1400×862；visible 为 hidden 说明窗口被挡住，需要页面推进的操作先 wake。
- 边界：标签页文案与卡片名随账号 / 语言变，不要拿来判断状态；卡片顺序按最近访问变化，不要用 nth-child 定位文件。
- 发现：2026-12-24 @ Figma 126.13.7。

### 首页搜索（只读）
- 步骤（窗口被挡住时第 1 步不能省）：
  1. 后台 <cdpa> wake --hold 20000（让首页视图按可见运行 20 秒）
  2. <cdpa> clickAt '[data-testid=facetedSearchEntrypoint]'
  3. <cdpa> clickAt '[data-testid=facetedSearchInput]'
  4. <cdpa> type '<关键词>'
  5. 每秒 <cdpa> eval 'JSON.stringify({ loading: !!document.querySelector("[data-testid=facetedSearchLoadingState]"), results: document.querySelectorAll("[role=option]").length })'，直到 loading 为 false
  6. 还原：<cdpa> clickAt '[data-testid=facetedSearchClear]'（清空关键词），再 <cdpa> clickAt '[data-testid=file-browser-desktop-header]'（收起弹层）
- 验证：输入后 `input[data-testid=facetedSearchInput]` 的 value 等于关键词；约 2 秒内 loading 为 false、results > 0（实测关键词 shape → 3 条）。还原后 value 为空、弹层高度回到 32。
- 边界：`click`（JS 点击）不会聚焦输入框，随后 `type` 的字会丢——用 clickAt。不出 wake 时结果列表 30 秒以上还是骨架屏。`key Escape` 不关闭弹层，`document.activeElement.blur()` 也不收起，要点页面别处。弹层元素常驻 DOM（收起 240×32、展开约 380×400），不能用「有没有它」判断开关。AI 提示词框 `input[aria-label="Prompt input field"]`（FigJam 里是「Create brainstorm」）会生成内容，绝不往里打字。
- 发现：2026-12-24 @ Figma 126.13.7。

### 打开一个最近文件并截图（只读查看）
- 步骤：
  1. <cdpa> clickAt 'text=<文件名>'（首页卡片里的文件名；卡片是 `button[aria-label="<文件名>, <类型>"]`，text= 按元素自身文本精确匹配）
  2. 每 0.5 秒 <cdpa> targets --json，找 url 含 `/design/<key>/`（设计文件）或 `/board/<key>/`（FigJam）的 page——实测约 2.6 秒内出现，它复用了预加载页
  3. <cdpa> wake --wait-until "!document.querySelector('[data-testid=progress-bar-overlay]') && document.querySelectorAll('canvas').length > 0" --timeout 30000 -o <截图路径> --target <id>
  4. 看完关标签：<cdpa> clickAt '[aria-label="Close tab"]' --target shell.html
- 验证：第 3 步打印「✓ 页面已按可见、聚焦运行，条件满足（N ms）」和「✓ 截图已存」——截图就是渲染好的文件（设计文件约 2600×1600：左侧图层面板、中间画布、右侧属性面板；FigJam 是整块白板）。第 4 步后 0.5 秒内那个 target 消失，再 <cdpa> targets 确认没有 /design/、/board/ 的 page。
- 边界：条件满足的耗时从 1 秒到 19 秒不等（取决于文件大小和是否加载过）；超时 exit 1 = 文件没加载出来，看 -o 的截图定位卡在哪。「可见」只在 wake 会话期间有效：已加载的文件页断开后保持已加载，但之后要让页面继续推进得另挂 `wake --hold`（文件页内的操作没有核对）。打开 = 在线打开，协作者看得到你进了文件——只打开要看的。「Close tab」的 aria-label 是英文，界面语言变了要换选择器（标签条上有 `button[data-testid=fileTabCloseIcon]`，未验证）。
- 发现：2026-12-24 @ Figma 126.13.7（设计文件 Figma basics、FigJam basics 各打开并截图）。

### 截图首页视图
- 步骤：窗口被挡住时先在后台挂 <cdpa> wake --hold 5000，再 <cdpa> screenshot -o <路径>。
- 验证：「✓ 截图已存：<路径>」，实测 405KB 的 PNG。
- 边界：截图里有账号头像、团队名、文件名，按用户内容对待。
- 发现：2026-12-24 @ Figma 126.13.7。

### 没有对应动词的事
- 新建文件（`[data-testid=new-design-file-button]` 等）、重命名、移动、删除、收藏、分享、下载：会写账号或写盘，没有验证，也不建议自动化。
- 编辑器 / 白板里的操作（选图层、缩放、改属性、导出）、插件、Dev Mode：没有核对。要读设计稿的结构，走 Figma REST API 更合适；这条 CDP 通道只保证「打开并看到」。
- 登录、切换账号、团队 / 设置页、弹出窗口（/files/…/feed）：没有核对。
- `key Escape` 对搜索弹层无效；scroll / ax / frames 没有核对。

## 检查点

### home-view
```check
eval: !!document.querySelector('[data-testid=file-browser-desktop-header]')
expect: true
```

### home-tabs
```check
eval: document.querySelectorAll('[role="tablist"] [role="tab"]').length > 0
expect: true
```

### home-viewport
```check
eval: innerWidth > 0 && innerHeight > 0
expect: true
```

检查点都在默认 target（首页视图）上执行，不带任何文案（testid 与结构选择器，不随界面语言变）。doctor 直接报「默认 target 选不出来」= 首页视图还没加载出来或已被关掉：窗口被挡住时等几秒、先挂 wake，再看 targets。

## 已知陷阱

- `--remote-debugging-port` 被静默丢弃：端口永远不在线，app 日志里没有任何提示，launch 也会等到超时——只能走管道（transport: pipe）。（发现：2026-12-23 @ Figma 126.13.7）
- 窗口被挡住时页面是 hidden：文件编辑器停在「Loading」，首页搜索一直是骨架屏。`Page.setWebLifecycleState` 单独发不够，要 `Emulation.setFocusEmulationEnabled`（wake 两个都发）；且只在会话期间有效。（发现：2026-12-24 @ Figma 126.13.7）
- 打开文件后首页视图与文件标签的视口一样大（都是 1400×862）：光靠视口决胜分不出默认 target，靠 default_target_filter。（发现：2026-12-23 @ Figma 126.13.7）
- 预加载页的 title 就是自己的 url（含 fuid / org_id）：`targets`、日志、文档要脱敏。（发现：2026-12-23 @ Figma 126.13.7）
- 无标题的 page 不回应 Runtime.evaluate：对它求值会一直挂着，勘察脚本每一步都要带超时。（发现：2026-12-23 @ Figma 126.13.7）
- 文件标签复用预加载页，id 不固定：用 url 里的 /design/、/board/ 认，不要记 id。（发现：2026-12-23 @ Figma 126.13.7）
- 首页卡片按最近访问排序：上一次打开的文件会排到最前，不要用 nth-child 定位。（发现：2026-12-24 @ Figma 126.13.7）
- Figma 会自动升级：launch / doctor 提示版本与 126.13.7 不一致时，选择器和调试通道都要重验。（发现：2026-12-23）
