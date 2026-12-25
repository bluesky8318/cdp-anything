# pattern 文件规范 v1

pattern 是「某软件怎么被 CDP 操作」的经验文件，纯 markdown + YAML frontmatter，由 agent 解释执行、cdpa.mjs doctor 校验检查点。**文件名前缀即型别单一真源**：`app_<app>.md` / `site_<domain>.md`。

## app 型：`patterns/app_<app>.md`

````markdown
---
app: obsidian
binary:
  darwin: [/Applications/Obsidian.app/Contents/MacOS/Obsidian]
  linux: [/usr/bin/obsidian]
port: 9301
attach_only: false          # true 则 cdpa.mjs launch 直接拒绝（浏览器必标）
verified_app_version: 1.11.x
updated: 2026-12-21
targets_topology: |
  主窗口 = title 含「Obsidian」；弹出面板是独立 target，操作完自关
---

## 平台特征
UI 技术形态（DOM/自研组件/canvas）、单实例锁行为、状态恢复成本、userData 目录

## 语义操作
### note.create
步骤：
1. eval ...（完整可复制的 JS / 选择器序列）
验证：...（可程序化判断的成功标准）
发现：2026-12-21 @ app 1.11.x

## 检查点
### main-window-alive
​```check
eval: !!document.querySelector('.workspace')
expect: true
​```

## 已知陷阱
- 什么会失败、为什么（标注发现日期）
````

### 浏览器型示例：`backend: web-access`

````markdown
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
verified_app_version: <doctor 全绿当天的浏览器版本>
updated: <日期>
targets_topology: |
  每个 tab 一个 page target；没有默认 tab，操作必须显式 --target
---

## 检查点
### browser-identity
```check
eval: navigator.userAgent.includes('Chrome/')
expect: true
```
````

浏览器型没有端口、没有 `binary`：端口由浏览器每次启动时写进 `<data_dir>/DevToolsActivePort`，连接由本机的浏览器 CDP proxy 持有（provider：web-access skill 或 pp-ai-cli，见 [ADR-0005](adr/0005-browser-backend-provider.md)），cdpa 永不直连（选型与依赖边界见 [ADR-0001](adr/0001-routing-proxy-vs-direct.md)）。doctor 的检查点在 `about:blank` 临时 tab 上执行（不碰用户的 tab），所以只写与站点无关的断言。

### 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `app` / `domain` | ✅ | 标识；site 型用 domain |
| `binary` | 桌面 app 必填（浏览器型不填） | 平台 → 候选路径数组的映射。这里写的是**惯例候选**（声明式，非本机实测）；launch 需要真实可执行文件，装在非默认位置时用 `cdpa.mjs register <app> --binary <路径>` 把实测路径录入注册表（实测优先于惯例候选）。路径可写 `~` 与 `%LOCALAPPDATA%` / `%APPDATA%` / `%PROGRAMFILES%` 等 `%VAR%` 占位（大小写不敏感；未定义的变量保留原样 → 不命中），不写个人路径；平台键下两种写法都认：内联数组 `win: [a, b]` 与列表项 `win:` + `  - a` |
| `port` | 桌面 app 必填（浏览器型不填） | 注册表里的固定端口，9300-9399 段。例外：app 主进程自己写死了调试口（如 `appendSwitch('remote-debugging-port', …)`），按实际端口登记并在 registry.json 标 `external: true`、pattern 标 `attach_only: true` |
| `attach_only` | 浏览器型必为 true | true 则 cdpa.mjs launch 直接拒绝 |
| `backend` | 浏览器型必填 | `web-access`：走本机浏览器 CDP proxy 的 HTTP API（以 web-access 的为准；proxy 由哪个 provider 提供由本机决定，字段值不变），cdpa 永不直连浏览器；缺省即 `direct`（桌面 app） |
| `data_dir` | 浏览器型必填；桌面型可选 | 浏览器型：各平台用户数据目录（含 `Local State` 的那一层，即浏览器身份）。桌面型：数据目录候选，存在即推断「装过 / 用过」（卸载可能残留；桌面 app 的数据目录多数不含 `Local State`，推断不要求它）；launch 不认它——只找到数据目录时会拒绝并指引 `--binary`。统一写 `~` / `%LOCALAPPDATA%` / `%APPDATA%` 等 `%VAR%` 占位（大小写不敏感），不写个人路径 |
| `inspect_url` | 浏览器型必填 | 开启远程调试的设置页（Chrome `chrome://inspect/#remote-debugging`，Edge `edge://inspect/#remote-debugging`） |
| `proxy` | 浏览器型可选 | 覆盖浏览器 CDP proxy 地址，缺省 `http://127.0.0.1:3456` |
| `verified_app_version` | ✅ | doctor 全绿时的 app 版本 |
| `updated` | ✅ | 最后验证日期 |
| `targets_topology` | app 型必填 | 主窗口识别方式 + 其他 target 说明 |
| `default_target` | 多窗口 app 建议写 | 省略 `--target` 时默认作用的 target：title / url / id 之一（匹配规则同 `--target`：精确匹配优先、匹配到多个报「有歧义」、没有精确匹配时按包含匹配且须唯一；title 可能重名的 app 写 url 片段更稳）。不写则取第一个 page；声明了但该 target 不在列表里，操作命令报错而不是落到别的窗口 |
| `default_target_filter` | 可选（须与 `default_target` 一起写） | JS 表达式，在匹配 `default_target` 的每个 target 里求值，只有严格为 true 的才能成为默认 target——同一个 url / title 下有多种视图的 app 用它指明默认视图（如 Figma 首页视图的 `!!document.querySelector('[data-testid=file-browser-desktop-header]')`）。只对 `default_target` 生效，显式 `--target` 不过滤；一个都不满足时报「默认 target 选不出来」（默认视图还没加载出来或已关），不落到别的 target。launch 也用它判就绪：默认视图真加载出来才算 launch 成功 |
| `target_tiebreak` | 可选 | 目前只认 `viewport`：匹配到多个（过滤之后仍是多个）时逐个量视口面积（各约 1.5 秒上限），取最大的可见 page；都不可见或一样大仍然报歧义。不写则歧义照旧报错 |
| `transport` | 可选 | `pipe`：app 不认 `--remote-debugging-port`、只认 `--remote-debugging-pipe` 时写（如 Figma 126.13.7）。launch 由桥接进程（`scripts/pipedaemon.mjs`）spawn app 并持有管道，在注册端口（只听 127.0.0.1）上模拟 DevTools 端点，其余命令照常。管道只能在进程启动时继承 → 只能 launch，不能与 `attach_only` 同写。**只支持 macOS / Linux**：Windows 的管道句柄继承方式不同，`launch` 在动手前直接拒绝 |
| `launch_env` | 可选（不能与 `attach_only` 同写） | 环境变量名 → 非空字符串的映射（值要加引号），launch 时注入到 app 的启动环境，覆盖在净化过的环境之上；`ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` 不允许。用于厂商只在特定环境下才保留调试开关的 app（2026-12-24 实测 WorkBuddy 国内版 5.14.0：打包版只在 `NODE_ENV=development` 下不剥离）。确认文案点名注入了什么；这套环境随实例常驻，`detach` 不还原环境（要回平时环境，手动完全退出 app 后自己正常打开），会话里记为 `launch_env` |

### 语义操作与检查点

- **语义操作**：完整可复制的步骤（JS/选择器序列）+ 可程序化判断的验证标准 + 发现日期与版本。只写真机跑通的。
- **检查点**（```check 块）：`eval` 一个 JS 表达式，`expect` 是 JSON 期望值。doctor 连真机逐个执行，输出 n/n passed。检查点是「后续操作的前提」（如主容器存在），不是语义操作的复述。
- **检查点名**：doctor 的输出直接用它。一个检查点配一个小标题（`### main-window-alive`），名字取自围栏上方最近的标题；围栏里也可以写 `name:` 覆盖。两者都没有（或同一个标题下挂了多个检查点）才显示 `check-N`。

## site 型：`patterns/site_<domain>.md`

沿用 web-access 站点经验格式：frontmatter `domain / aliases / updated` + 三段式正文（平台特征 / 有效模式 / 已知陷阱），内容标注发现日期。

## 内容纪律

1. 只写验证过的事实；经验是「提示」不是「保证」，按它操作失败时回退通用模式，修好即回写
2. 脱敏：个人用户名、家目录、账号不进内置 pattern（binary 用平台惯例候选数组）
3. 本地覆盖：`~/.cdp-anything/patterns/` 同名文件优先于内置；doctor 做全局端口冲突校验
