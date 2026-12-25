---
app: minimax-design
binary:
  darwin: [/Applications/MiniMax Design.app/Contents/MacOS/MiniMax Design]
data_dir:
  darwin: ~/Library/Application Support/MiniMax
port: 9337
default_target: app://./workspace
verified_app_version: 4.0.24
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「<项目名> - MiniMax Design」（项目名随打开的项目变），url 为 app://./workspace?workspaceId=<URL 编码的项目目录绝对路径>——项目就是本地目录（如 ~/Movies/Hub/Projects/未命名项目）。default_target 指 url 片段 app://./workspace（scheme/path 固定，只有 query 变）。
  其他 target：一个 title 为空的 about:blank page（约 388×96 的常驻辅助小窗，透明窗壳用）和一个无标题 worker——不声明 default_target 时省略 --target 会落到 about:blank。
  多项目窗口同开时，url 片段会匹配到多个 page 而报歧义（未实测多窗口，预期如此）。
---

## 平台特征

- bundle：/Applications/MiniMax Design.app，bundle id com.minimax.hub，版本 4.0.24，Electron 45.2.1（Electron Framework CFBundleVersion）。同机的「MiniMax Code」（com.minimax.agent.cn）是另一个 app，与本 pattern 无关。
- 启动方式：带启动参数冷启动——`cdpa.mjs launch minimax-design`（执行前确认；会先完全退出正在运行的 MiniMax Design）。调试口开得出来没有前置条件：app.asar 里没有调试开关剥离逻辑（'remote-debugging-port' 仅 1 处、无 stripDebug*/debugSwitchName），2026-12-25 在 4.0.24 真机 launch 一次点着（端口 9337）。
- 进程形态：主进程之外有两个 gateway 子进程（`…/Contents/MacOS/MiniMax Design …/Contents/Resources/gateway/dist/main.js`）与一个 `opencode serve --hostname 127.0.0.1 --port 55354`；gateway-url 默认 http://127.0.0.1:8001，画布图片走 http://127.0.0.1:8002/api/v3/canvas/…。userData 在 ~/Library/Application Support/@hilo/desktop。
- 退出行为：CDP Browser.close 会让调试口立刻关闭，但进程退出时间不稳定——实测多数约 4 秒退完，一次拖了几分钟（窗口还在；期间 Apple Event quit 被取消（osascript 报「用户已取消」-128）、SIGTERM 也无效），最终自己退完。`cdpa.mjs detach` 只解绑、不退进程，也不会代为退出——要彻底退出调试实例就手动 ⌘Q。若还在拖延窗口里（Apple Event quit 会被取消），不要再手动强杀，等它自己退完。（2026-12-25 补注：这句原先写的是旧版 `stop` 的行为——隔一拍重试 Apple quit，仍在拖延窗口里就报错并列出残留 pid；`stop` 改名 `detach` 后不再有这套代退逻辑。）
- 形态：主窗口是三栏本地页——左侧项目库（home-sidebar-*）、中央 React Flow 画布、右侧聊天面板；没有 iframe/webview。DOM 带 data-testid 体系（rf__node-<id>、canvas-v3-viewport-controls、canvas-v3-tool-dock、message-turn-virtualizer、chat-message-assistant-content）与完整的中文 aria-label（新建项目、新建创作页、发送、停止、更多操作…）。
- 输入框是 TipTap ProseMirror（.message-input-prosemirror），发送按钮 `footer button[aria-label="发送"]` 是唯一的（页面里还有一个隐藏的同名模板按钮，必须用 footer 限定）；输入为空时发送 disabled。
- 聊天线程是自研虚拟列表：turn 挂在 [data-index] 下，旧 turn 会被回收——历史消息只能读到当前挂载的最近几个 turn。
- 敏感度：项目名、画布内容、生成产物是用户创作数据。本 pattern 只收录画布与聊天的结构化读写；「整理」（自动排布节点）会移动用户节点、删除节点、切换/新建项目一律不写。

真机验证记录：2026-12-25，macOS，MiniMax Design 4.0.24（Electron 45.2.1）—— 带参数冷启动 → 端口 9337 在线 → targets 核对（2 page + 1 worker，★=主窗口）→ 完整走通 输入 → 发送 → 生成一张图（约 2 分钟）→ 读最终答复与画布新节点 → doctor 3/3 → stop 还原 → 再 launch 复跑 doctor。（记录里的 `stop` 是当时的命令：退出调试实例并恢复正常启动；现在叫 `detach`，只解绑、不退进程。）

动词核对（同日同版本）：targets / eval（主窗口；about:blank 与 worker 没有核对）/ click（CSS，ProseMirror 除外——JS click 不聚焦它）/ clickAt（CSS，真实点击）/ clickXY（空白坐标）/ type / key（meta+a、backspace）/ screenshot / doctor / use / apps。scroll 没有核对（画布平移用拖拽，聊天区自动滚）。

共同前提：先 cdpa.mjs use minimax-design；之后省略 --target 的命令都作用于主窗口（pattern 的 default_target）。下文 <cdpa> 代指 node scripts/cdpa.mjs。

## 语义操作

### 确认在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（3，其中 page 2）：」，主窗口那一行以 ★ 开头（title 形如「<项目名> - MiniMax Design」）。离线 → exit 1，stderr 打印「✗ 「minimax-design」离线（注册端口 9337 无响应）。下一步：cdpa.mjs launch minimax-design（执行前会确认）。」。
- 边界：about:blank 与 worker 的 target id 每次启动都变，不要写死 id。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 读取画布节点清单（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  [...document.querySelectorAll('.react-flow__node')].map((n) => ({ id: n.getAttribute('data-id'), w: n.offsetWidth, h: n.offsetHeight, hasImg: !!n.querySelector('img'), selected: n.classList.contains('selected') }))
  ```
- 验证：每项 id 形如三种——`subject-type:[null,"cty_<hex>"]`（组父节点）、`<uuid>`（subject-frame 帧）、`subject-resource:["<uuid>","res_<hex>"]`（图片资源节点）；一次生成会新建一套三件套（实测 3 → 6）。图片节点的 img.src 指向本地网关 http://127.0.0.1:8002/api/v3/canvas/…。
- 边界：节点是否重叠只能从坐标推（表达式没含坐标时要补 getBoundingClientRect）；data-id 里带引号与方括号，拼 CSS 选择器时只有 uuid 型帧可以直接写 `[data-id="<uuid>"]`。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 读取最新回复与生成状态（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
  (() => { const last = [...document.querySelectorAll('[data-index]')].pop(); const busy = !!document.querySelector('footer button[aria-label="停止"]'); return { busy, text: last ? last.textContent.replace(/[\u2800-\u28ff]/g, '') : null }; })()
  ```
- 验证：busy=false 时 text 是最新 turn 的完整文本；生成完成的标志是文本里出现「生成 N 张图片（已完成）」或最终答复「已生成并保存到「…」」与「本轮产物」。busy=true 期间 text 尾部是轮换提示语（「提示：…」），不代表新内容。
- 边界：盲文旋转符（\u2800-\u28ff）要先滤掉再读；旧 turn 已被虚拟化回收，text 只覆盖最近挂载的 turn（实测生成中的 turn 约 441px 高，全部挂载）。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 输入创作指令（不发送）
- 步骤：先 <cdpa> clickAt '.message-input-prosemirror'（真实点击聚焦；JS click 的 click 命令不会让它聚焦），再 <cdpa> type '<指令>'。
- 验证：<cdpa> eval 'document.querySelector(".message-input-prosemirror").textContent' 等于指令全文；此时 `footer button[aria-label="发送"]` 的 disabled 变 false。
- 清空重来：<cdpa> key a --modifiers meta → <cdpa> key backspace，textContent 回到空串。
- 边界：没聚焦就 type 会打印「✓ 已输入 N 字符」但文本不落（Input.insertText 落在焦点元素）——先验证 textContent 再发送。重复执行 type 会把文本打两遍。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 发送并等待生成完成
- 步骤：输入后 <cdpa> click 'footer button[aria-label="发送"]'；轮询「读取最新回复与生成状态」，直到 busy 从 true 变回 false 且文本出现「（已完成）」。实测 1 张 4K 图：发送后几秒内 发送→停止（aria 变「停止」，「模型」按钮变 disabled），约 60 秒后 turn 文本出现「生成 1 张图片（已完成）」，约 90 秒后停止变回发送并出现最终答复——整体按 2 分钟量级等待，轮询间隔 15–30 秒。
- 验证：busy=false 且最新 turn 文本含「本轮产物」（或对纯文本任务含最终答复句式「已生成并保存到…」）；画布节点数比发送前多（图片生成 +3：subject-type/subject-frame/subject-resource 三件套）。
- 边界：生成消耗用户配额，发送前先确认指令值得执行。中途取消 = <cdpa> click 'footer button[aria-label="停止"]'（取消后的 turn 不含「本轮产物」）。完成判据不要只看 busy：完成后的片刻 busy=false 但最终答复可能还没出——以「（已完成）」/「本轮产物」为准。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 选中 / 取消选中一个画布节点
- 步骤：选中 <cdpa> clickAt '[data-id="<uuid>"]'（uuid 型帧节点；真实点击）；取消选中用 <cdpa> clickXY <x> <y> 点一个没有节点的空白坐标（坐标可用「读取画布节点清单」的表达式加 getBoundingClientRect 推算）。
- 验证：选中后 <cdpa> eval '[...document.querySelectorAll(".react-flow__node.selected")].map((n) => n.getAttribute("data-id"))' 恰好含目标 id；取消后长度为 0。
- 边界：节点重叠时点击中心点命中的可能是盖在上面的节点（实测点 uuid 帧的中心选中的是相邻资源节点）——选完必须核对 selected 列表，不一致就换目标或坐标重试。Escape 取消不了选中（实测无效）。
- 发现：2026-12-25 @ MiniMax Design 4.0.24。

### 没有对应动词的事
- 整理（画布工具条 aria=整理）：会自动排布、移动用户节点，没有验证，也不要在用户项目里执行。
- 删除节点：hover 才出现的控件，且重叠下容易删错节点，不提供。
- 切换 / 新建项目（左侧栏 aria=新建项目、新建创作页、打开本地项目）：没有验证——切换可能让正在编辑的项目视图重载。
- 画布连线、缩放（aria=画布缩放控制的标签不带稳定百分号）、小地图：没有核对。

## 检查点

### main-window-alive
```check
eval: document.title.endsWith('- MiniMax Design')
expect: true
```

### composer-present
```check
eval: !!document.querySelector('.message-input-prosemirror')
expect: true
```

### canvas-mounted
```check
eval: !!document.querySelector('.react-flow')
expect: true
```

检查点都在主窗口（default_target）上执行。main-window-alive 失败 = 停在了别的页面（如独立设置窗）或启动失败——先 cdpa.mjs targets 看窗口再重试。

## 已知陷阱

- JS click（cdpa.mjs click）不聚焦 ProseMirror：type 报「✓ 已输入 N 字符」但文本不落、发送保持 disabled——输入前一律先 clickAt 真实点击，type 后核对 textContent。（发现：2026-12-25）
- 页面里有隐藏的同名「发送」按钮模板：选择器必须写 footer button[aria-label="发送"]，裸 button[aria-label="发送"] 会歧义。（发现：2026-12-25）
- title 与 url 都随项目变（项目名 / workspaceId 是本地路径）：default_target 用 url 片段 app://./workspace，不要写完整 url；多项目窗口同开预期会歧义。（发现：2026-12-25）
- 不声明 default_target 时省略 --target 落到 about:blank 辅助小窗（388×96）——所有写操作看起来成功但页面不对。（发现：2026-12-25）
- 生成中的 turn 文本尾部是盲文旋转符 + 轮换提示语，不是回复内容；完成判据用「（已完成）」/「本轮产物」+ busy 变 false。（发现：2026-12-25）
- 画布节点重叠时 clickAt 帧中心可能选中别的节点：选中后核对 .selected 列表；Escape 取消不了选中，要点空白坐标。（发现：2026-12-25）
- 旧聊天 turn 会被虚拟列表回收，历史消息读不全——要完整记录就在生成过程中轮询留存。（发现：2026-12-25）
- 退出调试实例时 Apple Event quit 报「…用户已取消。 (-128)」不是「自动化」授权问题——是 app 还在拖延退出流程里取消了 quit 事件。调试口此刻已经关了，进程稍后自己退完（实测 4–5 分钟内，之后可以正常启动）；不要再强杀。（发现：2026-12-25；同日按 `detach` 语义改写：这条原先写的是旧版 `cdpa.mjs stop` 的报错「调试实例没有完全退出…（Apple Event 退出没有成功：…）」，现在 `detach` 不退进程，不会再走到这一步）