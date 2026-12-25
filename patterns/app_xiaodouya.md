---
app: xiaodouya
binary:
  darwin: [/Applications/小豆芽.app/Contents/MacOS/小豆芽]
  win: [%LOCALAPPDATA%/Programs/xiaodouya/小豆芽.exe]
port: 9223
attach_only: true
default_target: 小豆芽
data_dir:
  darwin: ~/Library/Application Support/小豆芽
  win: %APPDATA%/小豆芽
verified_app_version: 4.2.49
updated: 2026-12-25
targets_topology: |
  主窗口 = page，title「小豆芽」，url 路径以 /render/index.html 结尾（带 query，如 ?theme=light；default_target 指它，省略 --target 的命令都落在这里）
  粘贴板 = page，title「粘贴板」，url 路径以 /render/clipboard.html 结尾；实测 380×200 的小窗，target id 会变（两次 attach 看到的不一样），按 title 匹配；它何时出现没有验证
  webview = 每个打开的平台后台标签页一个 type=webview 的 target，title 是平台名（如「公众号」）；不在主窗口的 frame 树里，要单独 --target <id>
---

## 平台特征

- UI 技术形态：标准 DOM。组件库 antd（Tree / Popover / Spin）+ Tailwind 工具类。业务组件的类名是 CSS Modules 哈希（形如 `_accountItem_191gp_1`，随构建变）——只用 id、antd 类名和 `[class*="_名字_"]` 片段匹配，不写整串。
- 调试口：app 主进程自己 `appendSwitch("remote-debugging-port", …)`，不依赖 cdpa 注入，所以只能 attach、永不 launch（`attach_only: true`；registry.json 里标 `external: true`）。实测监听 127.0.0.1:9223，userData 目录下有 DevToolsActivePort。
- 内核：/json/version 的 Browser 为 Chrome/138.0.7204.251（Electron 37.10.3）。
- userData 目录：darwin `~/Library/Application Support/小豆芽`（实测；本机还有一个旧目录「新榜小豆芽」，推断是改名前的数据目录，未核实）；windows `%APPDATA%\小豆芽`（2026-12-25 Windows 11 实测 @ 4.1.47，可执行文件在 `%LOCALAPPDATA%\Programs\xiaodouya\小豆芽.exe`）。linux 未验证。
- 布局：左侧导航列 + 账号列 + 主区（Chrome 风格标签页，每个标签页内嵌一个 webview）。主窗口的 document 不滚动（window.scrollY 恒为 0），各内容区自己滚。
- 敏感度：多账号运营工具，内嵌各平台的已登录后台。本 pattern 只收录只读与视图状态类操作；发布、登录、账号增删一律不写。

真机验证记录：2026-12-23，macOS，小豆芽 4.2.47（Electron 37.10.3）—— 小豆芽正常运行中 attach 9223 → targets 4 个（2 个 webview + 2 个 page）→ doctor 3/3 passed。

真机验证记录：2026-12-25，macOS，小豆芽 4.2.49（内核仍是 Chrome/138.0.7204.251）—— 运行中 attach 9223 → targets 2 个 page（主窗口 + 粘贴板；当时没有打开的平台后台标签页，所以没有 webview）→ doctor 3/3 passed。下面的语义操作除「读取内嵌的平台后台页面（webview）」外都在 4.2.49 上重验通过，行为与 4.2.47 一致，差异（都是补充，不是推翻）逐条写在对应条目里；webview 那条停在 4.2.47 的记录。

Windows 验证记录：2026-12-25，Windows 11，小豆芽 4.1.47（来源：issue #10 的 Windows 真机报告）—— 只验证到安装路径：`apps` 显示 ○（binary 惯例候选命中），`launch xiaodouya` 按 attach_only 拒绝（exit 1）。那台机器上小豆芽没开调试口，CDP 操作与 doctor 没有在 Windows 上验证过；用之前先 doctor。

动词核对（2026-12-23 @ 4.2.47；2026-12-25 @ 4.2.49 用同一组动词复核，结果一致。主窗口上逐步用程序化断言核对）：eval / clickAt（CSS 与 text=）/ click text= / type / key（Backspace / Escape / Enter）/ clickXY / screenshot / frames / ax / targets --target；scroll 核对为对主窗口无效（见「没有对应动词的事」）。验证中动过的视图状态（账号列表折叠、搜索筛选、导航分组）都已还原。

共同前提：先 cdpa.mjs use xiaodouya；之后省略 --target 的命令都作用于主窗口（pattern 的 default_target）。下文 <cdpa> 代指 node scripts/cdpa.mjs。

## 语义操作

### 确认小豆芽在线并列出窗口
- 步骤：<cdpa> targets。
- 验证：在线 → 打印「targets（N，其中 page M）：」，主窗口那一行以 ★ 开头，并有一行说明 ★ 来自 pattern 的 default_target「小豆芽」。离线 → exit 1，stderr 打印「✗ 「xiaodouya」离线（注册端口 9223 无响应）。下一步：请手动启动 xiaodouya，确认调试端口 9223 已打开（attach_only：这个端口不是 cdpa 开的，cdpa 永不 launch 它），然后重试。」——这条文案是在临时配置目录里把注册端口指向死端口跑出来的（没有为此退出小豆芽）；这时只能请用户手动启动小豆芽（永不 launch）。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 读取账号清单（只读）
- 步骤：<cdpa> eval '<表达式>'，表达式：
  ```js
[...document.querySelectorAll('#dashboard-account-list [class*="_accountItem_"]')].map((item) => ({ name: item.querySelector('.truncate.text-sm')?.textContent.trim() ?? '', platform: item.querySelector('.truncate.text-sm')?.nextElementSibling?.textContent.trim() ?? '', active: [...item.classList].some((c) => /^_active_/.test(c)), gray: item.classList.contains('nr-grayscale') }))
  ```
- 验证：每一项的 name / platform 非空，条数与账号列一致。默认列表（antd Tree）和筛选结果（平铺列表）是两套 DOM，这个表达式两处都适用（实测同一批账号在两种视图下都读全）。
- 边界：默认列表折叠时叶子节点会从 DOM 移除，读到 0 条——先按「展开 / 折叠账号列表」把 aria-expanded 读成 true。active 推测是当前打开的标签页所属账号（4.2.47 上开着 2 个标签页时恰 1 个；4.2.49 上没有打开的标签页时是 0 个——仍未核实），nr-grayscale 的含义没核实、条数还会变（同一天内 1 ↔ 2）——两者都别当结论用。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 展开 / 折叠账号列表
- 步骤：<cdpa> clickAt '#dashboard-account-list .ant-tree [role="treeitem"][aria-expanded] .ant-tree-switcher'。
- 验证：轮询 document.querySelector('#dashboard-account-list .ant-tree [role="treeitem"][aria-expanded]').getAttribute('aria-expanded')，直到等于期望值（实测 1 秒内落定）。
- 边界：点击后立刻读可能还是旧值（展开动画期间 aria-expanded 仍是 false、叶子数仍是 0）；动画没结束就点第二下不生效。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 按账号名筛选
- 步骤：
  1. <cdpa> clickAt '#dashboard-account-list [class*="_searchTrigger_"]'（约 1 秒后弹出筛选浮层；浮层渲染在 body 层，不在账号列里）
  2. <cdpa> clickAt '.ant-popover:not(.ant-popover-hidden) input[placeholder="请输入账号名称"]'
  3. <cdpa> type '<关键词>'
  4. <cdpa> clickAt text=确定（或 <cdpa> key Escape）——这一步才应用筛选
- 验证：document.querySelector('#dashboard-account-list .ant-tree') 为 null（列表换成了平铺的筛选结果），账号条数等于匹配数；触发器（[class*="_searchTrigger_"]）的文本以「已筛选」开头。
- 匹配规则：包含匹配（实测用账号名里的第 5 个字也能筛出来）。没有匹配时列表区显示「没有符合条件的账号～」。
- 退掉筛选：clickAt 触发器重开浮层 → clickAt text=清空（实测浮层关闭、回到默认列表）。还没点过「确定」时点 text=取消 即丢弃。筛选生效后重开浮层，输入框预填的就是当前关键词：这时点「取消」只关浮层、筛选保留（实测条数不变），要点「清空」才解除。「清空」对「输入了但没应用」的关键字同样有效（含无匹配的关键字）。
- 边界：输入过程中列表不会变（不是实时筛选），但触发器文案会立刻变成「已筛选」——判断筛选是否生效看 .ant-tree 还在不在，不看触发器。Enter 和失焦都不应用筛选；Escape 是「应用并关闭」，不是取消（失焦后再按也一样）。浮层开着时再点一次触发器只是关掉浮层，筛选不变。浮层开 / 关动画期间别连点——两次都踩到了：浮层刚打开就输入并按 Escape，Escape 没生效（浮层仍开、列表未变）；关浮层的动画没结束时点「清空」，结果等同点了「确定」（无匹配的关键字被应用，列表变空）。之后每次都等浮层开稳（约 0.7 秒）、输入后停 0.3 秒再点，7 次都正常。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 展开 / 折叠导航分组
- 步骤：<cdpa> click text=<分组名>（JS 点击即可；分组名如「创作助手」「一键发布」「数据中心」「评论私信」）。
- 验证：该分组的子容器 [class*="_nrNenuItemChildren_"] 高度从 0 变成非 0（实测「一键发布」204、「创作助手」238；约 1.5 秒内落定），或反之。
- 边界：手风琴——展开一个分组会收起其它分组（实测展开「创作助手」时「一键发布」自动收起；4.2.49 上反向也复现——「创作助手」开着时展开「一键发布」，前者回到 0）。改完记得还原。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 读取内嵌的平台后台页面（webview）
- 步骤：<cdpa> targets 找到 [webview] 行的 id → <cdpa> eval --target <id> '<表达式>'。
- 验证：实测读到 document.title（平台名）、location.host、location.pathname、document.readyState。
- 边界：同一平台开多个标签页时 title 相同，--target 只能用 id。webview 的 url 带登录凭证（query 里有 token 参数），不要写进日志或回复。
- 未验证：对 webview 的 clickAt / type 等输入类操作。
- 发现：2026-12-23 @ 小豆芽 4.2.47。2026-12-25 @ 4.2.49 没有重验：当时没有打开的平台后台标签页，而打开一个就要进用户的平台后台，没有代做——用到这条前先在 4.2.49 上确认一次。

### 截图
- 步骤：<cdpa> screenshot -o <路径.png>。
- 验证：打印「✓ 截图已存：<路径>」；实测 1440×1050 的窗口产出 2880×2100 的 PNG（2 倍像素）。截图里有账号头像和昵称，按个人信息对待。
- 发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 重验。

### 没有对应动词的事
- scroll：对主窗口无效——打印「✓ 已滚动 N」但 window.scrollY 仍是 0（布局 h-full，文档不滚）。要滚动某个容器，用 eval 执行 el.scrollTo(0, y)；clickAt 定位时自带 scrollIntoView。
- frames：只看到根 frame（4.2.47 上另有 1 个 about:blank 子 iframe，4.2.49 上没有），webview 不在其中。
- 切换到单页菜单（创作灵感、公众号编辑器等）没有验证：多开面板里嵌着平台后台的 webview，切走可能让正在编辑的后台页面重载，验证前先确认没有未保存的内容。
- 地址栏（placeholder「在此搜索，或输入网址」）4.2.47 上是 readonly + disabled 的 input；4.2.49 上读到的是可编辑（readOnly=false、disabled=false，当时没有打开的标签页）。两种情况下借它导航会怎样都没验证，不要用。

## 检查点

### main-window-alive
```check
eval: !!document.querySelector('#dashboard-account-list') && !!document.querySelector('[class*="_menuBox_"]')
expect: true
```

### nav-menu-alive
```check
eval: document.querySelectorAll('[class*="_menuBox_"] [class*="_nrNenuItemTitleLabel_"]').length >= 10
expect: true
```

### account-list-present
```check
eval: document.querySelectorAll('#dashboard-account-list [class*="_accountItem_"]').length > 0
expect: true
```

检查点都在主窗口（default_target）上执行。account-list-present 失败 = 账号清单读不到条目：筛选没有匹配结果、默认列表被折叠，或这个环境还没有添加账号——先退掉筛选 / 展开列表再重跑。

## 已知陷阱

- 小豆芽有两个 page target：主窗口和「粘贴板」小窗。省略 --target 时靠 pattern 的 default_target 落到主窗口；要操作粘贴板必须显式 --target 粘贴板。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 复核）
- antd 过渡动画期间读状态会读到旧值：clickAt 之后轮询期望值，不要连点。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 复核）
- 搜索浮层的「清空」「取消」「确定」没有语义 class（span / div；4.2.49 上「确定」只带一个间距类 ml-[16px]），CSS 选择器够不着——用 text=（clickAt text=清空）。浮层没打开时这三个文本不可见，text= 会报「找不到文本为「清空」的可见元素」。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 复核）
- Escape 会应用筛选，而不是取消它。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 复核）
- 导航分组是手风琴，展开一个会收起别的。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49 复核）
- 主窗口 document 里有一个铺在顶部的 textarea，疑为全局粘贴监听（4.2.47 上 1440×30，4.2.49 上 500×8）；页面上还有业务搜索框也是 textarea（placeholder 以「搜品牌词」开头，590×52）——textarea 这类宽泛选择器会误中它们。（发现：2026-12-23 @ 小豆芽 4.2.47；2026-12-25 @ 4.2.49）
- active 的条数与有没有打开的标签页有关（没有时是 0 个），nr-grayscale 的条数会变（同一天内 1 ↔ 2）——都不是稳定状态，别拿来断言。（发现：2026-12-25 @ 小豆芽 4.2.49）
