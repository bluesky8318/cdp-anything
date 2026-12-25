---
app: zcode
binary:
  darwin: [/Applications/ZCode.app/Contents/MacOS/ZCode]
data_dir:
  darwin: ~/Library/Application Support/ZCode
port: 9336
default_target: ZCode
verified_app_version: 4.2.1
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「ZCode」，url 路径以 /out/renderer/index.html 结尾、query 里带 zcodeLaunchMarks={…时间戳…}（每次启动都变，不要用完整 url 匹配）；default_target 指它
  另有 4 个 type=worker 的 target（url、title 都是空串），不是 UI，不要当 target
  设置页不是独立 target：同一个 page 内的整页视图切换，targets 数量不变
---

## 平台特征

- 启动方式：带启动参数冷启动——`cdpa.mjs launch zcode`（执行前确认；会先完全退出正在运行的 ZCode）。在 Electron 类 agent 的内嵌终端里手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`，否则 app 会以 Node 模式启动后立刻退出。cdpa 的 WebSocket 不带 Origin，不需要 `--remote-allow-origins`。
- 调试口：注册端口 9336；/json/version 的 Browser 为 Chrome/152.0.7977.130（Electron 44.7.0）。app 代码里没有调试开关黑名单，启动参数直接生效；没有发现专用的环境变量开关。启动后端口约 3 秒才通，窗口 title 再晚一点——`launch` 内部会等 default_target 出现（最多 10 秒）。
- 形态：单个窗口，React + Tailwind + Radix UI + Lexical，没有 iframe / shadow DOM。定位一律用 `data-testid` 与语义化的 `data-*`，其次 `aria-label`；不要用 class。
- ZCode 本身是 agent：往输入框发送就是派任务，会消耗账号额度、在用户的任务列表里留下记录；默认模式是「完全访问」（`data-mode=yolo`），agent 可能不经确认就改文件——派任务前先读当前状态（见下），不确定就问用户。
- 多行 JS 一律先写文件再 `eval "$(cat 文件)"`；含 `?.` `^=` 的表达式内联进命令行会被 shell 吃字符（exit 1 且没有输出）。

真机验证记录：2026-12-23，macOS，ZCode 4.2.1（Electron 44.7.0）—— 带参数冷启动 → 端口 9336 在线 → targets 核对（1 个 page + 4 个 worker）→ 真实派发 5 个最小任务（提示词要求只回复两个字、不调用工具；4 个不带项目，1 个带项目），发送 / 排队 / 停止 / 读回复全部按预期 → doctor 通过。这些测试任务留在了账号的任务列表里（不带项目的进「任务」分区，带项目的进对应项目）。

动词核对（同日同版本）：targets / eval / click（JS 点击）/ clickAt / type / key（Enter、Escape、方向键）/ session / use；screenshot 没有核对（画面里有用户的项目名与会话标题），scroll、ax 没有核对。

共同前提：先 cdpa.mjs use zcode；只有 1 个 page，省略 --target 即主窗口。下文 <cdpa> 代指 node scripts/cdpa.mjs；<状态> 代指「读当前状态」那条里的表达式，<回复> 代指「读取最新回复」那条里的表达式。

## 语义操作

### 确认 ZCode 在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（5，其中 page 1）：」，第一行是「★ [page] ZCode」，其后 4 行是 `[worker] (无标题)`。离线 → exit 1，stderr 打印「✗ 「zcode」离线（注册端口 9336 无响应）。下一步：cdpa.mjs launch zcode（执行前会确认）。」。
- 边界：page 的 target id 每次启动都变，不要写死；4 个 worker 不是 UI。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 读当前状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const $ = (s) => document.querySelector(s); const pane = $('[data-session-pane-root]'); const input = $('[data-testid=v4-composer-input]'); const chip = $('[data-testid=composer-workspace-trigger]'); return { session: pane?.getAttribute('data-session-id') === 'draft' ? 'draft' : 'session', lifecycle: pane?.getAttribute('data-session-lifecycle'), running: $('[data-testid=side-pane-full-view-host]')?.getAttribute('data-running'), stop: !!$('[data-testid=v4-stop]'), routing: $('[data-testid=v4-composer]')?.getAttribute('data-input-routing'), inputLen: (input?.innerText || '').length, mode: $('[data-testid=chat-mode-select-trigger] [title]')?.getAttribute('title'), dataMode: $('[data-testid=v4-model-config]')?.getAttribute('data-mode'), model: $('[data-testid=v4-model-config]')?.getAttribute('data-model'), project: chip && chip.textContent.trim() !== '选择项目' ? chip.textContent.trim() : null, settingsOpen: !!$('[data-testid=settings-page]'), inert: !!pane?.closest('[inert]'), banner: !!$('[data-testid=v4-session-quota-banner],[data-testid=chat-error-banner]') } })()
  ```
- 验证：空闲时 running 为 "false"、stop 为 false、routing 为 "startNow"、inputLen 为 1（空输入框的 innerText 是一个换行，不是 0）；project 是composer 预选的项目名，没有预选时为 null。
- 边界：mode 为「完全访问」时 dataMode 是 "yolo"。project 是用户的项目名，属于个人信息，不要写进日志。settingsOpen 或 inert 为 true 时工作区被屏蔽，先关设置页（见下）再操作。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 新建任务（回到草稿态）
- 步骤：<cdpa> click '[data-testid=task-new-button]'（它是 div，JS 点击即可）。
- 验证：<cdpa> eval "document.querySelector('[data-session-pane-root]').getAttribute('data-session-id') === 'draft' && !!document.querySelector('[data-testid=chat-empty]')" 为 true（实测 1 秒内落定）。
- 边界：从历史会话点「新建任务」不改变那条会话；草稿态会预选上次的项目（见下一条）。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 选择 / 取消项目
- 步骤：取消 <cdpa> click '[data-testid=composer-project-detach]'（有项目 chip 时才有这个按钮）。选择 <cdpa> clickAt '[data-testid=composer-workspace-trigger]'（要真实指针事件，JS `.click()` 打不开 Radix 菜单）→ 菜单 `[data-testid=composer-project-menu][role=menu]` 里最近的项目是 `[role=menuitemcheckbox]`（aria-checked 标当前项）→ 用方向键移到目标项、`<cdpa> key Enter` 选中。
- 验证：<cdpa> eval "document.querySelector('[data-testid=composer-workspace-trigger]').textContent.trim()" 等于项目名，且出现 `button[aria-label="切换 Git 分支"]`；取消后文案变回「选择项目」。
- 边界：不带项目也能派任务（实测通过），任务进「任务」分区。菜单里还有 新建项目 / 远程连接 两项，不要点。菜单项的文本是项目名，按个人信息对待。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 派发一个任务并等它完成
- 步骤：
  1. 确认空闲（<状态> 的 running 为 "false"、没有 settingsOpen / inert / banner）
  2. 聚焦 <cdpa> eval "document.querySelector('[data-testid=v4-composer-input]').focus(); document.activeElement === document.querySelector('[data-testid=v4-composer-input]')" → true
  3. 输入 <cdpa> type '<任务文本>'（文本不要以 / 或 @ 开头——会弹出命令面板 / 上下文菜单）
  4. 发送 <cdpa> key Enter 或 <cdpa> click 'button[data-testid=v4-composer-send]'
  5. 轮询 <状态> 直到 running 为 "false" 且 stop 为 false（每秒一次；实测只回复两个字的任务 3–8 秒完成，长任务更久）
  6. 读结果 <回复>
- 验证：发送后 1–2 秒内 session 从 draft 变成 session、running 为 "true"、stop 为 true、routing 为 "enqueue"、inputLen 回到 1；完成后 running 为 "false"、stop 为 false、routing 回到 "startNow"，<回复> 的 reply 非空。
- 边界：发送后输入框不是立刻清空——**等 inputLen 回到 1 再输入下一条**，否则新文本会拼在上一条后面被当成一条发出（实测踩过）。运行刚开始的 1 秒里 running 已是 "true" 但停止按钮还没出现，判运行看 running。带项目且 worktree 开关为 on（默认）时，任务在 `~/.zcode/workspace/<id>` 的独立副本里跑（实测工作区路径如此），不在所选项目的目录里；要不要带项目由用户定。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 运行中追加一条（排队）
- 步骤：任务还在跑时（running 为 "true"）：聚焦 → <cdpa> type '<文本>' → <cdpa> key Enter。
- 验证：Enter 后输入框清空，出现 `[data-testid=v4-queue]`，里面是 `li[data-testid^=v4-queue-item-queue_]`（带 立即发送 / 编辑 / 删除 三个按钮：`v4-queue-item-send-now-*` / `-edit-*` / `-delete-*`）；当前回合结束后它自动作为下一回合发出，队列清空，时间线多一个回合。
- 边界：运行中的 Enter 是「加入队列」而不是立即发送（routing 为 "enqueue"）。没验证「立即发送」按钮与停止时队列里还有内容的情形。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 停止当前任务
- 步骤：<cdpa> click '[data-testid=v4-stop]'（aria-label「停止生成」，运行中才存在，顶替了发送按钮的位置）。
- 验证：点完立刻 running 为 "false"、stop 为 false、发送按钮回来、routing 回到 "startNow"；被停掉的回合里 `chat-assistant-history-trigger` 的文案是「已停止」，回答区为空（实测在模型开始输出前停止，没有验证输出到一半时停止会留下什么）。
- 边界：Esc 是界面标注的停止快捷键，没有核对。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 读取最新回复（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const tl = document.querySelector('[data-testid=v4-timeline]'); const units = tl ? [...tl.querySelectorAll('[data-v4-turn-unit]')] : []; const last = units[units.length - 1]; const rows = last ? [...last.querySelectorAll('[data-row-id]')] : []; const ask = (f) => f().pop(); const user = ask(() => rows.filter((r) => r.querySelector('[data-v4-user-input-bubble]'))); const asst = ask(() => rows.filter((r) => !r.querySelector('[data-v4-user-input-bubble]'))); return { turns: units.length, running: !!last?.getAttribute('data-v4-running-live-tail'), user: user?.querySelector('[data-v4-user-input-collapsible-content]')?.innerText, reply: asst?.querySelector('[data-conversation-selectable]')?.innerText } })()
  ```
- 验证：reply 是最后一个回合里最后一条助手消息的渲染文本（Markdown 已渲染成 p / ul / code）；running 为 false 表示这一回合已结束。
- 边界：时间线是虚拟滚动，DOM 里只有最近几个回合，最新一回合固定带 `data-v4-live-tail`——只读最后一个 `[data-v4-turn-unit]`，不要数全部。代码块里「复制」按钮的文案会混进 innerText。回复内容是用户的业务数据，按需取用。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 切换到某条历史会话
- 步骤：<cdpa> eval '(()=>{const t=<标题>;const li=[...document.querySelectorAll("li[data-testid^=task-item-]")].find((l)=>l.querySelector("[data-task-title-copy]")?.textContent.trim()===t);if(!li)throw new Error("找不到会话");li.click();return 1})()'（JS 点击卡片即可）。
- 验证：约 2 秒后 <状态> 的 session 为 "session"，`[data-testid=workspace-header]` 的 `data-workspace-header-variant` 为 "task"，<回复> 能读到那条会话的最后一条回复。
- 边界：列表按项目分组，每组默认只显示前 5 条（有 `button[data-task-list-show-more]`「显示更多」），目标会话可能不在 DOM 里——先展开所在分组。会话标题是用户数据。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 打开 / 关闭设置页（只读）
- 步骤：打开 <cdpa> click '[data-testid=task-settings-button]'；关闭 <cdpa> click '[data-testid=settings-back-button]'（「返回工作区」）。
- 验证：打开后出现 `[data-testid=settings-page]`（`data-active-section` 是当前分节，共 22 个分节），`<状态>` 的 settingsOpen 为 true、inert 为 true；关闭后两者都为 false。
- 边界：设置页打开期间整个工作区是 inert 的，eval 能读、点击落不下去。只读：模型设置页里的 `credits-buy` 是购买按钮，永远不要点。
- 发现：2026-12-23 @ ZCode 4.2.1。

### 没有对应动词的事
- ax：输出是浅层树（约 190 个节点）且没有 textbox 节点，不要基于 ax 定位输入框；用 data-testid。
- 截图：画面里有用户的项目名与会话标题，没有核对，也不要随手截。
- 附件（隐藏的 `input[type=file]`）、语音、建议提示词按钮（`button[data-draft-suggested-prompt]`，可能直接填充并发送）、额度弹层（`chat-context-usage-trigger`）：没有验证。

## 检查点

### startup-ready
```check
eval: document.body.classList.contains('zcode-startup-ready') && !!document.querySelector('[data-workspace-shell=true]')
expect: true
```

### composer-ready
```check
eval: !!document.querySelector('[data-testid=v4-composer-input][data-lexical-editor=true][contenteditable=true]')
expect: true
```

### send-or-stop-present
```check
eval: !!document.querySelector('button[data-testid=v4-composer-send],[data-testid=v4-stop]')
expect: true
```

### session-pane-ready
```check
eval: document.querySelector('[data-session-pane-root]')?.getAttribute('data-session-lifecycle') === 'ready' && !document.querySelector('[data-session-pane-root]').closest('[inert]')
expect: true
```

检查点都在主窗口（default_target）上执行，草稿态、会话态、运行中都成立（运行中发送按钮被停止按钮顶替，所以第三个检查点两个都认）。session-pane-ready 失败 = 设置页开着或会话面板没就绪——先关设置页（见语义操作）再重试；composer-ready 失败 = 停在了启动页或登录页，先看 targets 与 <状态> 的输出。

## 已知陷阱

- page 的 url 带每次启动都变的时间戳 query（zcodeLaunchMarks），按完整 url 匹配 target 会找不到；用 title「ZCode」。（发现：2026-12-23 @ ZCode 4.2.1）
- 发送后输入框要 1–2 秒才清空：紧接着输入会拼到上一条后面。等 inputLen 回到 1 再输下一条。（发现：2026-12-23 @ ZCode 4.2.1）
- 运行中按 Enter 是加入队列，不是立即发送；要立刻打断用停止按钮。（发现：2026-12-23 @ ZCode 4.2.1）
- 空输入框的 innerText 长度是 1（一个换行），判空用 `length <= 1`。（发现：2026-12-23 @ ZCode 4.2.1）
- 项目菜单要用 clickAt（真实指针）才打得开，JS `.click()` 没反应。（发现：2026-12-23 @ ZCode 4.2.1）
- 默认模式「完全访问」+ 预选的项目：派任务前读一遍 <状态>，不带项目的测试任务才进「任务」分区。（发现：2026-12-23 @ ZCode 4.2.1）
- 设置页打开时工作区是 inert 的：eval 读得到，click 落不下去，doctor 的 session-pane-ready 会红。（发现：2026-12-23 @ ZCode 4.2.1）