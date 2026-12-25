---
app: doubao
binary:
  darwin: [/Applications/Doubao.app/Contents/MacOS/Doubao]
  win: [%LOCALAPPDATA%/Doubao/Application/Doubao.exe]
data_dir:
  darwin: ~/Library/Application Support/Doubao
  win: %LOCALAPPDATA%/Doubao/User Data
port: 9333
default_target: doubao://doubao-chat/chat
verified_app_version: 2.40.20
updated: 2026-12-25
targets_topology: |
  聊天主窗口 = page，引导页 url 是 doubao://doubao-chat/chat（精确命中 default_target）；进入会话后 url 变 doubao://doubao-chat/chat/<id>、title 变「<会话标题> - 豆包」——靠 url「包含」唯一命中。其它路由（/chat/workbench 工作台、/chat/skills 等）同理，没有逐个验证
  launcher 小窗 = page，url doubao://doubao-launcher/chat?viewId=101，title「豆包」——里面是与主窗口同构的完整聊天 UI（testid 相同），选错窗口会把消息发进小窗
  background = page，url 与 title 都是 doubao://doubao-background，无 UI
  常驻的其它 target：type=iframe（www.doubao.com/drive-iframe/… 云盘，隐藏）；type=other（doubao://doubao-chat/cross-site-support/）；有时多一个 type=webview（www.doubao.com/preheat）。它们都不是操作对象
---

## 平台特征

- 启动方式：带启动参数冷启动——`cdpa.mjs launch doubao`（执行前确认）。在 Electron 类 agent 的内嵌终端里手动 `open` 启动要先 `env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS`。cdpa 的 WebSocket 不带 Origin，不需要 `--remote-allow-origins`。
- 调试口：注册端口 9333；/json/version 的 Browser 为 Chrome/147.0.7727.149。豆包不是 Electron：原生壳 + 自带的 Doubao Browser（定制 Chromium），监听调试端口的是 Doubao Browser 子进程而不是主进程——杀掉监听端口的进程不等于退出 app。
- 形态：单个主窗口，React + TipTap（ProseMirror）编辑器，没有 shadow DOM；消息区与输入框都在主文档里。URL 随路由变（`/chat` ↔ `/chat/<id>`），页面状态靠 `location.pathname` + DOM 判。定位一律用 `data-testid` / data-* / aria-label；CSS Modules 的 class 带 hash，不能用。
- 同名 testid 很多（`create_conversation_button`、`skill_bar_button_more`、`conversation-list-v2-group-menu-trigger` 都有多个节点），点击类选择器要带 tag 或限定容器。
- 豆包本身是 agent：发送就是派任务，消耗额度、在用户的会话列表里留记录；「工作」模式 / 工作任务还能操作本机——本 pattern 只验证了「对话」模式（composer 模式按钮文案「对话」、模型「快速」）里发文字任务。
- 多行 JS 一律先写文件再 `eval "$(cat 文件)"`。

真机验证记录：2026-12-23，macOS，豆包 2.40.20 —— 带参数冷启动 → 端口 9333 在线 → targets 核对 → 真实派发 1 个测试会话共 4 个回合（提示词要求只回复指定字、不调用工具）：从引导页发首条（自动新建会话）、点击发送与 Enter 发送、短回复与 400 行长回复的完成判定、运行中停止、读回复、回引导页，全部按预期 → doctor 通过。测试会话留在了用户的会话列表里。

Windows 验证记录：2026-12-25，Windows 11，豆包 2.41.16（`%LOCALAPPDATA%\Doubao\Application\Doubao.exe`；来源：issue #10 的 Windows 真机报告）—— 那台机器上豆包正带调试口运行（9333 在线）：`doctor doubao` 5/5 passed（带「已安装 2.41.16 / pattern 验证 2.40.20」的版本不一致提醒）、`launch doubao` 在线转复用、`detach doubao` 纯解绑，均按预期。语义操作没有在 Windows 上重验（版本也不一致）——用之前先 doctor、按下面的步骤逐项核对。

动词核对（同日同版本）：targets / eval / click（JS 点击）/ type / key（Enter）/ eval --json；clickAt、screenshot、scroll、ax 没有核对。

共同前提：先 cdpa.mjs use doubao；省略 --target 时命令作用于 default_target（引导页精确命中、会话页包含唯一命中）。targets 的文本输出在会话页会打印「<会话标题> - 豆包」——脚本里用 `--json`，不要把原始输出落日志。下文 <cdpa> 代指 node scripts/cdpa.mjs，<状态> 代指「读当前状态」里的表达式，<回复> 代指「读取最新回复」里的表达式。

## 语义操作

### 确认豆包在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 「targets（N，其中 page 3）：」+「★ [page] 豆包 … doubao://doubao-chat/chat」（N 为 5 或 6）；离线 → exit 1，stderr「✗ 「doubao」离线（注册端口 9333 无响应）。下一步：cdpa.mjs launch doubao（执行前会确认）。」。
- 边界：会话页上主窗口那行不是「豆包」而是「<会话标题> - 豆包」，url 带 /chat/<id>——★ 仍然落在它身上。多出一个 url 含 doubao://doubao-chat/chat 的 page（比如新开的标签页）会让 default_target 报歧义，这种情况没有验证过。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 读当前状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const $ = (s) => document.querySelector(s); const ed = $('.tiptap.ProseMirror'); const send = $('[data-testid=chat_input_send_button]'); const rec = [...document.querySelectorAll('[data-testid=receive_message]')]; const last = rec[rec.length - 1]; return { host: location.host, path: location.pathname, guidance: !!$('[data-testid=flow_chat_guidance_page]'), list: !!$('[data-testid=message-list]'), draftLen: ed?.editor?.getText().length ?? null, focused: document.activeElement === ed, send: !!send, sendDisabled: send?.getAttribute('aria-disabled') ?? null, stop: !!$('[data-testid=chat_input_local_break_button]'), streaming: document.querySelectorAll('[data-testid=message_text_content][data-streaming=true]').length, users: document.querySelectorAll('[data-testid=send_message][data-message-role=user]').length, replies: rec.length, queue: document.querySelector('[data-queue-panel-height]')?.getAttribute('data-queue-panel-height') ?? null, mode: $('[data-testid=chat_input_action_mode]')?.textContent.trim() ?? null, model: $('[data-testid=chat_input_action_model]')?.textContent.trim() ?? null, dialogs: document.querySelectorAll('[role=dialog]').length, replyLen: (last?.querySelector('[data-testid=message_text_content]')?.innerText || '').length } })()
  ```
- 验证：空闲时 stop 为 false、streaming 为 0；输入框为空时 send 为 false（发送按钮根本不在 DOM 里，槽位被语音按钮占着）；引导页 guidance 为 true、path 为 /chat；会话页 list 为 true、path 为 /chat/<id>。
- 边界：`aria-busy` 在这个页面上与忙闲无关（空闲时也有 aria-busy 的节点），不要拿它判态。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 回到新对话引导页
- 步骤：在会话页 <cdpa> click "button[data-testid=create_conversation_button]"（会话页顶栏那个图标按钮）。
- 验证：<状态> 的 path 为 /chat、guidance 为 true、list 为 false（实测 1 秒内）；<cdpa> eval "document.querySelectorAll('[data-testid=conversation-list-v2-item][data-conversation-active=true]').length" 为 0。
- 边界：引导页上只有侧栏那个 `div[data-testid=create_conversation_button]`（文案「新对话」），它的 onClick 在内层 `[role=button]` 上——点外层 div 不导航，这条没有验证出可用的点法；要回引导页就在会话页点顶栏按钮。侧栏底部的 `button[data-testid=new_chat_button]` 现在是「完成更新」升级按钮，不是新建对话，不要点。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 派发一个任务并等它完成
- 步骤：
  1. 确认空闲（<状态> 的 stop 为 false、streaming 为 0、dialogs 为 0），站在引导页（新建会话）或某个会话页（追加回合）
  2. 确认输入框是空的（draftLen 为 0）；不为 0 就先停下来——那是用户的草稿
  3. 聚焦 <cdpa> eval "(() => { const ed = document.querySelector('[data-testid=chat_input] .tiptap.ProseMirror[contenteditable=true]'); if (!ed) return 'no editor'; ed.editor.commands.focus('end'); return document.activeElement === ed; })()" → true
  4. 输入 <cdpa> type '<任务文本>'，再用 <状态> 核对 draftLen 等于文本字数、send 为 true、sendDisabled 为 "false"
  5. 发送 <cdpa> click '[data-testid=chat_input_send_button]'，或聚焦状态下 <cdpa> key Enter（两种都实测可用）
  6. 从外部轮询 <状态>（每 400ms 一次）直到 stop 为 false、streaming 为 0，且回复长度连续两次不变
  7. 读结果 <回复>
- 验证：发送后立即 draftLen 为 0、users 加 1；从引导页发出时 path 先变成 /chat/local_<13 位时间戳>，约 1 秒后变成 /chat/<19 位数字>、guidance 变 false、list 变 true。运行中 stop 为 true、send 仍为 true 但 sendDisabled 为 "true"；正文开始流出后 streaming 为 1（首个字出现前有约 2 秒 stop 为 true 而 streaming 为 0 的空档）。完成后 stop 先消失，发送按钮还会以 disabled 状态多留约 2 秒才消失。只回复两个字的回合 3–5 秒，400 行的长回复约 25 秒。
- 边界：不要长按空格（引导页占位符写明「按住空格说话」，那是语音输入）。忙时再发可能排队或打断（`data-queue-panel-height`、busySubmitDefaultAction）——发送前一定先判空闲。排队面板的值在空闲时也可能是字符串 "0"。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 读取最新回复（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const rec = [...document.querySelectorAll('[data-testid=receive_message]')]; const last = rec[rec.length - 1]; const t = last?.querySelector('[data-testid=message_text_content]'); return { frame: !!last, streaming: t?.getAttribute('data-streaming') ?? null, text: t?.innerText ?? null } })()
  ```
- 验证：完成的回合 streaming 为 "false"、text 非空（实测「收到。」「第二」「1\n2\n…\n400」）。
- 边界：永远取最后一个 `[data-testid=receive_message]`；不要用 `:last-of-type`（每条消息的 receive_message 在各自父节点里都是唯一 div，会命中第一条）。消息列表是虚拟滚动，长会话只渲染视口附近的消息，最新回复在底部始终可读；读历史要先滚动，没有验证。代码块的复制按钮文案会混进 innerText。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 运行中停止
- 步骤：运行中（stop 为 true）<cdpa> click '[data-testid=chat_input_local_break_button]'。
- 验证：半秒内 stop 为 false、streaming 为 0；被停的那一轮只剩用户消息，没有助手气泡（replies 不增加）——用 <回复> 读到的仍是上一轮的回复。对话模式下点停止不弹确认（dialogs 为 0）。
- 边界：某些任务类型（比如深度研究）点停止会先弹「停止当前任务吗？」——那种情况没有验证过；`queue` 不为 "0" 时先不要停。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 切换到某条历史会话
- 步骤：<cdpa> click "a[href='/chat/<id>']"。id 从 <cdpa> eval "JSON.stringify([...document.querySelectorAll('[data-testid=conversation-list-v2-item][data-conversation-id]')].map((i) => ({ id: i.dataset.conversationId, group: i.closest('section')?.getAttribute('data-testid') || 'project', active: i.getAttribute('data-conversation-active') })))" 取（顺序即列表顺序：置顶 / 项目 / 最近）。
- 验证：<状态> 的 path 为 /chat/<id>、list 为 true；<cdpa> eval "document.querySelector('[data-testid=conversation-list-v2-item][data-conversation-active=true]')?.dataset.conversationId === '<id>'" 为 true。
- 边界：条目标题是用户的会话标题，属于个人信息，不要打印；悬停出现的「归档对话」（`conversation-list-v2-item-hide`）与「更多」（`chat_list_item_more_button`）不要点。
- 发现：2026-12-23 @ 豆包 2.40.20。

### 没有对应动词的事
- 「工作」模式、新工作任务（`create_office_task_button`）、composer 的「云电脑」模式：composer 形态不同（模式按钮 / 模型文案不同），没有验证过。
- 新建标签页、设置、读历史消息：没有验证。

## 检查点

### main-window
```check
eval: location.host === 'doubao-chat' && location.pathname.startsWith('/chat')
expect: true
```

### layout-ready
```check
eval: !!document.querySelector('[data-testid=chat-route-layout]') && !!document.querySelector('[data-testid=flow_chat_sidebar]')
expect: true
```

### composer-ready
```check
eval: !!document.querySelector('[data-testid=chat_input] .tiptap.ProseMirror[contenteditable=true]')
expect: true
```

### idle
```check
eval: document.querySelector('[data-testid=message_text_content][data-streaming=true]') === null && document.querySelector('[data-testid=chat_input_local_break_button]') === null
expect: true
```

### session-list
```check
eval: document.querySelectorAll('[data-testid=conversation-list-v2-item]').length > 0
expect: true
```

检查点在引导页与会话页都成立；idle 在任务运行中是 false（那说明有任务在跑，不是故障）；session-list 在没有任何历史会话的全新安装上是 false。main-window 同时确认了命令落在主窗口而不是 launcher 小窗（小窗的 host 是 doubao-launcher）。

## 已知陷阱

- 主窗口与 launcher 小窗的 title 都是「豆包」，testid 也相同；会话页上主窗口 title 又变成「<会话标题> - 豆包」——所以 default_target 只能写 url `doubao://doubao-chat/chat`，不能写 title，也不能写 target id（重启会变）。（发现：2026-12-23 @ 豆包 2.40.20）
- 只带 --port 不带 --app 时 pattern 的 default_target 不生效，省略 --target 会落到列表里第一个 page（launcher 排在前面时就会发错窗口）——一律用 `use doubao` 或 `--app doubao`。（发现：2026-12-23 @ 豆包 2.40.20）
- 输入框为空时发送按钮不在 DOM 里（不是 disabled，是没有）：必须先输入再等 `[data-testid=chat_input_send_button]` 出现。运行中它以 disabled 状态和停止按钮并存。（发现：2026-12-23 @ 豆包 2.40.20）
- 首个字流出前有约 2 秒只有停止按钮、没有 data-streaming 的空档——判「运行中」以停止按钮为准，判「完成」要同时看停止按钮消失、streaming 归零、文本稳定。（发现：2026-12-23 @ 豆包 2.40.20）
- 停止后那一轮没有助手气泡：用「最后一个 receive_message」读到的是上一轮的回复，不要把它当成这一轮的结果。（发现：2026-12-23 @ 豆包 2.40.20）
- 侧栏底部的 `button[data-testid=new_chat_button]` 是「完成更新」升级按钮，「立即签到」是推广按钮——都不要点；升级后本 pattern 要重新验证。（发现：2026-12-23 @ 豆包 2.40.20）
- targets 的文本输出在会话页含会话标题（个人信息）；用 --json 并按需截断。（发现：2026-12-23 @ 豆包 2.40.20）
