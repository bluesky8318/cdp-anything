# discover-checklist — DISCOVER.md 的执行清单版

> 根级 DISCOVER.md 讲原理与 why；这里是逐阶段 step-by-step。产物骨架从 `templates/pattern.template.md` 起步。

## 阶段 1 · 识别 ☐

- [ ] binary 路径（macOS：`/Applications/<App>.app/Contents/MacOS/<App>`，`ls` 确认）
- [ ] Electron 确认：`Contents/Frameworks/Electron Framework.framework` 存在
- [ ] app 版本号记录
- [ ] 冲突检查：`pgrep -f <binary 名>`；registry.json 端口占用

## 阶段 2 · 注入 ☐

- [ ] launch：退出实例（经确认）→ `cdpa.mjs launch <app>` → `/json/version` 通
- [ ] 或 attach：`cdpa.mjs attach <端口>`
- [ ] 失败如实记录（参数被过滤 / 单实例锁移交）→ 读主进程代码确认没有可用条件（管道 / 环境变量）→ 登记为不支持（registry.json 的 `unsupported`），停止，不换通道

## 阶段 3 · 拓扑 ☐

- [ ] `cdpa.mjs targets` 认主窗口；每个 target 的 title/url/type 记进 frontmatter `targets_topology`
- [ ] 多窗口 app：把主窗口的 title 写进 frontmatter `default_target`（否则省略 `--target` 的命令会落到第一个 page）
- [ ] `cdpa.mjs screenshot` 逐 target 截图佐证

## 阶段 4 · 探查 ☐

- [ ] `cdpa.mjs discover <app>` 生成草稿（拓扑 + 截图 + DOM 概要到 `~/.cdp-anything/discover/<app>/`）
- [ ] 判定 UI 形态：DOM 可操作 / canvas（→ ax + 坐标，如实标注）
- [ ] 平台特征段：单实例锁、状态恢复成本、userData 目录

## 阶段 5 · 试错 ☐

- [ ] 目标驱动：看（eval 查询）→ 做（click/clickAt/type）→ 读结果（eval 断言/截图）；选择器可以是 CSS 或 `text=可见文本`（哈希类名、无 class 的按钮用后者）
- [ ] 每个验证过的操作写成语义操作条目（完整步骤 + 成功标准 + 日期版本）
- [ ] ≥3 个语义操作端到端走通

## 阶段 6 · 固化 ☐

- [ ] 关键前提写成 ```check 检查点（便宜、一次 eval 出结果）
- [ ] frontmatter 填全（binary/port/verified_app_version/targets_topology/updated，多窗口加 default_target）

## 阶段 7 · 验收 ☐

- [ ] `cdpa.mjs doctor <app>` 全绿（n/n passed）
- [ ] launch 类：`cdpa.mjs detach` 后实例保持运行、调试口仍在线可复用（复用是常驻语义的一半，也要验证）
- [ ] 本机注册：pattern 放 `~/.cdp-anything/patterns/` → `cdpa.mjs register <app>` → 日常 `cdpa.mjs apps` / `cdpa.mjs launch <app>`
- [ ] 💡 贡献回上游：提 issue 或按 CONTRIBUTING 提交 pattern + registry 条目（附 doctor 全绿输出）
