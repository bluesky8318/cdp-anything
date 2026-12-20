# pattern 文件规范 v1

pattern 是「某软件怎么被 CDP 操作」的经验文件，纯 markdown + YAML frontmatter，由 agent 解释执行、cdpa doctor 校验检查点。**文件名前缀即型别单一真源**：`app_<app>.md` / `site_<domain>.md`。

## app 型：`patterns/app_<app>.md`

````markdown
---
app: obsidian
binary:
  darwin: [/Applications/Obsidian.app/Contents/MacOS/Obsidian]
  linux: [/usr/bin/obsidian]
port: 9301
attach_only: false          # true 则 cdpa launch 直接拒绝（浏览器必标）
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

### 字段说明

| 字段 | 必填 | 说明 |
|---|---|---|
| `app` / `domain` | ✅ | 标识；site 型用 domain |
| `binary` | app 型必填 | 平台 → 候选路径数组的映射 |
| `port` | app 型必填 | 内置：registry.json 分配（CI 校验全局唯一）；用户本地：`cdpa register` 自动分配后回填，真源在 `~/.cdpa/registry.json` |
| `attach_only` | — | 浏览器类必为 true |
| `verified_app_version` | ✅ | doctor 全绿时的 app 版本 |
| `updated` | ✅ | 最后验证日期 |
| `targets_topology` | app 型必填 | 主窗口识别方式 + 其他 target 说明 |

### 语义操作与检查点

- **语义操作**：完整可复制的步骤（JS/选择器序列）+ 可程序化判断的验证标准 + 发现日期与版本。只写真机跑通的。
- **检查点**（```check 块）：`eval` 一个 JS 表达式，`expect` 是 JSON 期望值。doctor 连真机逐个执行，输出 n/n passed。检查点是「后续操作的前提」（如主容器存在），不是语义操作的复述。

## site 型：`patterns/site_<domain>.md`

沿用 web-access 站点经验格式：frontmatter `domain / aliases / updated` + 三段式正文（平台特征 / 有效模式 / 已知陷阱），内容标注发现日期。

## 内容纪律

1. 只写验证过的事实；经验是「提示」不是「保证」，按它操作失败时回退通用模式，修好即回写
2. 脱敏：个人用户名、家目录、账号不进内置 pattern（binary 用平台惯例候选数组）
3. 本地覆盖：`~/.cdpa/patterns/` 同名文件优先于内置；doctor 做全局端口冲突校验
