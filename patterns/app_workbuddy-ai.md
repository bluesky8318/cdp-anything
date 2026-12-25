---
app: workbuddy-ai
binary:
  darwin: [/Applications/WorkBuddy AI.app/Contents/MacOS/Electron]
data_dir:
  darwin: ~/Library/Application Support/WorkBuddy AI
port: 9335
default_target: WorkBuddy
verified_app_version: 5.12.5
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「WorkBuddy」，url 路径以 app.asar/renderer/index.html 结尾，query 里带 wbSeedToken（密钥）与 accountSnapshot（账号快照）——每次启动都变且含隐私，不要落日志、不要拿完整 url 做匹配；default_target 指它
  设置窗口 = 打开「设置」后才出现的第 2 个 page，title「WorkBuddy AI」（url 带 windowKind=settings），排在列表第一位；关闭后恢复 1 个
  没有 worker / iframe 类 target；侧栏各标签页（定时任务 / 资料库 / 专家）都是主窗口内的视图切换，targets 数量不变
---

## 平台特征

- 启动方式：带启动参数冷启动——`cdpa.mjs launch workbuddy-ai`（执行前确认；会先退出正在运行的 WorkBuddy AI 再带端口重启）。在 Electron 类 agent 的内嵌终端里手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`，否则 app 会以 Node 模式启动后立刻退出。cdpa 的 WebSocket 不带 Origin，不需要 `--remote-allow-origins`。
- 调试口：注册端口 9335；/json/version 的 Browser 为 Chrome/138.0.7204.251（Electron 37.10.3）。这个版本的 app 代码里没有调试开关黑名单，启动参数直接生效；asar 里另有环境变量开关 WORKBUDDY_REMOTE_DEBUGGING_PORT（这个版本无条件生效），本 pattern 不用它，统一走启动参数。
- 形态：单个主窗口，React + Slate 编辑器，没有 iframe / shadow DOM；URL 不随路由变化（内存路由），页面状态只能靠 DOM 判：首页 `main.wb-home-route`，会话页 `[data-testid="conversation-shell"]`。定位用语义 class（`cr-*` / `wb-*` / `conversation-*`）、`data-testid`、`data-track-id`；`_xxx_hash_n` 形式的 class 是构建产物，不要写。
- WorkBuddy AI 本身是 agent：往输入框发送就是派任务，会消耗账号额度、在用户的会话列表里留下记录；权限默认是「默认权限」，工具调用可能不经确认就执行——派任务前先读当前状态（见下），不确定就问用户。
- 国际版与国内版（app_workbuddy.md）页面结构同源但版本不同步：区分看 `document.body.dataset.productName === 'WorkBuddy AI'`（国内版没有这个值），选择器要各自核对，不要互相套用。
- 多行 JS 一律先写文件再 `eval "$(cat 文件)"`。

真机验证记录：2026-12-23，macOS —— 5.11.7（Electron 37.10.3）上首次验证：带参数冷启动 → 端口 9335 在线 → targets 核对 → 真实派发 1 个测试会话共 5 个回合（提示词要求只回复两个字、不调用工具）：从首页发首条（自动新建会话）、会话页追加、点击发送与 Enter 发送、点击停止、读回复、清空草稿、回首页、还原用户草稿 → doctor 通过。同日 app 自动升级到 5.12.5（Chrome 仍为 138.0.7204.251）：launch 的版本比对提醒后重新验证——doctor 5/5，再真实派发 1 个测试会话 3 个回合（首页点击发送 / 会话页 Enter 追加 / 运行中停止）、清空草稿、切换会话、回首页，全部按预期；唯一的变化是完成状态行多了一种形态（见「读当前状态」的边界）。两个测试会话都留在了账号的会话列表「最近」里。

动词核对（同日，5.11.7 与 5.12.5 各一遍）：targets / eval / click（JS 点击）/ type / key（Enter、a+meta、backspace；Escape 只在 5.11.7 试过）/ clickAt（只在 5.11.7 核对过导航类点击）；screenshot、scroll、ax 没有核对（`cdpa scroll` 在这个页面无效：时间线是自绘虚拟滚动，整条链上没有滚动容器）。

共同前提：先 cdpa.mjs use workbuddy-ai；省略 --target 时命令作用于 default_target「WorkBuddy」（设置窗口开着时它只命中主窗口）。targets / frames 的文本输出会把 url 里的 token 与账号快照打到 stdout——脚本里用 `--json` 并在打印前截掉 query。下文 <cdpa> 代指 node scripts/cdpa.mjs，<状态> 代指「读当前状态」里的表达式，<回复> 代指「读取最新回复」里的表达式。

## 语义操作

### 确认 WorkBuddy AI 在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（1，其中 page 1）：」+「★ [page] WorkBuddy」；离线 → exit 1，stderr「✗ 「workbuddy-ai」离线（注册端口 9335 无响应）。下一步：cdpa.mjs launch workbuddy-ai（执行前会确认）。」。
- 边界：出现第 2 个 page（title「WorkBuddy AI」）说明设置窗口开着，操作主窗口不受影响；要关它：<cdpa> click 'button.mac-close-btn[aria-label="Close settings"]' --target 'WorkBuddy AI'。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 读当前状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const $ = (s) => document.querySelector(s); const send = $('.cr-input-box .cr-send-button'); const frames = [...document.querySelectorAll('.cr-frame--left')]; const last = frames[frames.length - 1]; return { home: !!$('main.wb-home-route'), conversation: !!$('[data-testid="conversation-shell"]'), inputReady: !!$('[data-testid="conversation-input"][data-pane-input-ready]'), draftLen: [...document.querySelectorAll('.cr-input-box [data-slate-editor] [data-slate-string]')].map((e) => e.textContent).join('').length, sendClass: send?.className ?? null, sendLabel: send?.getAttribute('aria-label') ?? null, sendDisabled: send?.disabled ?? null, model: $('.cr-model-selector__trigger-label')?.textContent ?? null, permission: $('.cr-permission-setting')?.textContent.trim() ?? null, processing: document.querySelectorAll('[data-message-processing="true"], .cr-agent--processing').length, assistantFrames: frames.length, completion: (last?.querySelector('.cr-agent__completion-status, .cr-process-row .cr-collapse__title')?.textContent || '').trim() || null, finished: !!last?.querySelector('[data-testid="conversation-finished-footer"]'), cancelled: !!last?.querySelector('.cr-cancelled-indicator'), userMsgs: document.querySelectorAll('.cr-self-message[data-user-message-id]').length, dialogs: document.querySelectorAll('[role="dialog"], [aria-modal="true"]').length } })()
  ```
- 验证：空闲时 sendClass 只有 `cr-send-button`、sendLabel 为「发送」、processing 为 0；首页 home 为 true、conversation 为 false；会话页反过来。运行中 sendClass 含 `cr-send-button--sending` 与 `cr-send-button--stop`、sendLabel 为「停止」、processing ≥ 1。
- 边界：判空只看 draftLen（`[data-slate-string]` 的个数），不要看 placeholder、也不要看发送键是否可用。完成状态行有两种形态（5.12.5 实测）：从首页新建会话的首个回合是可折叠的过程行 `section.cr-process-row` 里的 `span.cr-collapse__title`，会话页里追加的回合是 `.cr-agent__completion-status`——表达式里两个都查，不要只认一个。model / permission 只是读数，不要写死。长回复之后 DOM 里只留最近几帧，assistantFrames / userMsgs 会变小——它们不是「一共几条」。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 清空输入框草稿
- 步骤：先读 draftLen；不为 0 就先把文本存起来（见下一条的读法），再：聚焦 <cdpa> eval "document.querySelector('<输入框>').focus(); document.activeElement === document.querySelector('<输入框>')" → true → <cdpa> key a --modifiers meta → <cdpa> key backspace。<输入框> 在首页是 `main.wb-home-route .cr-input-box [data-slate-editor="true"][contenteditable="true"]`，在会话页是 `[data-testid="conversation-input"] .cr-input-box [data-slate-editor="true"][contenteditable="true"]`。
- 验证：<状态> 的 draftLen 为 0、sendDisabled 为 true。
- 边界：首页的输入框在空闲时就可能有用户留下的草稿（实测 7 个字，发送键因此可用）——不先读、清，就会把它拼进任务里发出去。用户草稿属于个人信息：存到 0600 的临时文件、不打印，用完回首页原样输回去。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 回首页（新任务的入口）
- 步骤：<cdpa> click 'button[data-track-id="agent_new_task_button_clicked"]'。
- 验证：<cdpa> eval "!!document.querySelector('main.wb-home-route') && !document.querySelector('[data-testid=\"conversation-shell\"]')" 为 true（实测 1 秒内）。
- 边界：点它不清空首页输入框。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 派发一个任务并等它完成
- 步骤：
  1. 确认空闲（<状态> 的 sendClass 不含 stop / sending、processing 为 0、dialogs 为 0）；首页发 = 新建会话，会话页发 = 追加回合，先站到对应页面
  2. 清空草稿（见上）
  3. 聚焦 <cdpa> eval "document.querySelector('<输入框>').focus(); document.activeElement === document.querySelector('<输入框>')" → true
  4. 输入 <cdpa> type '<任务文本>'，再用 <状态> 核对 draftLen 等于文本字数、sendDisabled 为 false
  5. 发送 <cdpa> click '.cr-input-box .cr-send-button'，或聚焦状态下 <cdpa> key Enter（两种都实测可用）
  6. 轮询 <状态>（每秒一次，从外部轮询）直到 sendClass 回到只有 `cr-send-button`、processing 为 0，且 finished 为 true、completion 以「已完成」开头
  7. 读结果 <回复>
- 验证：发送后半秒内 conversation 为 true、draftLen 为 0、userMsgs 加 1；从首页发出时 home 变 false、会话卡片数加 1（新会话）。只回复两个字的任务实测 7–11 秒完成。
- 边界：运行中 `[data-message-processing="true"]` 与发送键的 stop 类是可靠的运行信号；消息列表的 aria-busy 一直是 "false"、帧的 data-status 一直是 "complete"，这两个不是。窗口不在前台时页内定时器被节流，不要用页内 setTimeout 长等。任务可能因为权限确认停在半路（dialogs 不为 0）——那种情况没有验证过，出现就停下来问用户。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 读取最新回复（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const f = [...document.querySelectorAll('.cr-frame--left')].pop(); if (!f) return { frame: false }; return { frame: true, status: f.getAttribute('data-status'), finished: !!f.querySelector('[data-testid="conversation-finished-footer"]'), completion: (f.querySelector('.cr-agent__completion-status, .cr-process-row .cr-collapse__title')?.textContent || '').trim() || null, cancelled: !!f.querySelector('.cr-cancelled-indicator'), markdown: (f.querySelector('.cr-markdown[data-markdown-content="true"]')?.innerText ?? null), copyRoot: (f.querySelector('[data-assistant-content="true"]')?.innerText ?? null) } })()
  ```
- 验证：完成的回合 status 为 "complete"、finished 为 true、completion 形如「已完成 10s」，markdown 非空。
- 边界：永远取最后一个 `.cr-frame--left`——长回复（实测 400 行）之后虚拟列表只保留最近几帧（`data-index` 4–9），更早的回合不在 DOM 里；要用 `.pop()`，不要按 index 取，也不要数帧。markdown 是正文；copyRoot 是 app 自己「复制」用的根，开头会多出状态行。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 运行中停止
- 步骤：运行中（sendClass 含 `cr-send-button--stop`）<cdpa> click '.cr-input-box .cr-send-button'。
- 验证：半秒内 sendClass 回到只有 `cr-send-button`、processing 为 0；被停的回合 completion 形如「已取消 3s」、cancelled 为 true（`div.cr-cancelled-indicator`，文案「用户已取消」）、finished 为 true、markdown 为 null。
- 边界：点一次就停（实测）。不要用 `key Escape`：一次实测里长回答在按键前已经流式输出完，回合结束时没有「已完成」状态行，无法证明 Esc 起了作用。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 切换到某条历史会话
- 步骤：<cdpa> click 'div.conversation-agent-card[data-conversation-id="<id>"]'（JS 点击即可）。id 从 <cdpa> eval "JSON.stringify([...document.querySelectorAll('[data-flat-section=\"tasks\"] .conversation-agent-card[data-conversation-id]')].map((c) => c.dataset.conversationId))" 取，顺序即列表顺序。
- 验证：<cdpa> eval "document.querySelector('.cr-document')?.dataset.rootId === '<id>' && !!document.querySelector('[data-testid=\"conversation-shell\"]')" 为 true。
- 边界：卡片标题是用户的会话标题，属于个人信息，不要打印。卡片上的「更多」按钮（重命名 / 删除）不要点。
- 发现：2026-12-23 @ WorkBuddy AI 5.12.5。

### 没有对应动词的事
- 换模型、换权限模式、选分组、选场景（办公 / 开发）：入口都在输入框下方（`.cr-model-selector__trigger`、`.cr-permission-setting`、`.cr-workspace-picker`、`.wb-scene-tabs__pill`），没有验证过怎么改。
- 改设置：设置窗口是独立 target（见 targets 拓扑），没有验证过改任何一项。
- 读历史消息：长会话只渲染底部几帧，向上加载没有验证。

## 检查点

### main-window
```check
eval: document.title === 'WorkBuddy' && document.body.dataset.productName === 'WorkBuddy AI' && !document.body.classList.contains('settings-window')
expect: true
```

### layout-ready
```check
eval: !!document.querySelector('div#root div.layout-window-frame')
expect: true
```

### composer-ready
```check
eval: !!document.querySelector('.cr-input-box [data-slate-editor="true"][contenteditable="true"]') && !!document.querySelector('.cr-input-box .cr-send-button')
expect: true
```

### idle
```check
eval: document.querySelectorAll('[data-message-processing="true"], .cr-agent--processing, .cr-send-button--stop, .cr-send-button--sending').length
expect: 0
```

### sidebar-cards
```check
eval: document.querySelectorAll('.conversation-agent-card[data-conversation-id]').length > 0
expect: true
```

检查点在首页与会话页都成立；idle 在任务运行中会是红的（那说明有任务在跑，不是故障）；sidebar-cards 在没有任何历史会话的全新安装上是 false。

## 已知陷阱

- 设置窗口与主窗口不是同一个 title（「WorkBuddy AI」vs「WorkBuddy」），而且它排在 target 列表第一位：省略 --target 时靠 default_target 落到主窗口；不要省略 default_target，也不要用完整 url 匹配。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 页面上有多个 Slate 编辑器：会话页里用户消息气泡是只读的 Slate（contenteditable="false"）——`[data-slate-editor="true"]` 不加 `.cr-input-box` 前缀会先命中它们。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 空输入时发送键 disabled 且 aria-label 是「发送」；有草稿时可用。运行中它变成停止键（同一个节点，class 多了 sending / stop，aria-label「停止」）——用 class 判态，不要只看 aria-label。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 侧栏底部有升级卡片（「重启更新」，`button.wb-button--primary`）：不要点侧栏里的 primary 按钮。这个 app 会自动升级（5.11.7 → 5.12.5 就发生在验证途中）：升级后 launch 会打印版本比对提醒，要重新 doctor 并重验语义操作；国内版 5.14.0 剥掉了命令行调试参数、只在 `NODE_ENV=development` 下保留（见 app_workbuddy.md），国际版哪天跟上不清楚。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 用户菜单入口 `button.user-menu-trigger[data-track-id="user_avatar_menu"]` 的文本是账号邮箱，不要读；菜单里的「退出登录」（`div.user-menu-item--logout`）、「检查更新」、「升级套餐」、「购买积分」不要点。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 同一个 target 里常驻一批首页不可见的元素（`[aria-label="关闭"]`、「新标签页」、「进入全屏」、右侧面板等），切过标签页后还会留下 aria-hidden 的隐藏副本：选择器限定在当前可见子树（`main.wb-home-route` / `[data-testid="conversation-shell"]` / `.cr-input-box`），不要用裸 aria-label。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- 会话卡片上的 `cb-agent-card--has-status-icon` 在空闲卡片上也有，不是运行态标志；时间只有人类可读文案，没有时间戳属性。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
- targets / frames 的文本输出、target 报错信息会把完整 url（含 wbSeedToken、accountSnapshot）打出来——用 --json 并截掉 query 再打印。（发现：2026-12-23 @ WorkBuddy AI 5.12.5）
