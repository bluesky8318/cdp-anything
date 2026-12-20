# AGENTS.md — cdp-anything 仓库规约

面向在本仓库工作的 agent（与人）。项目背景与设计决策见 znote 侧项目枢纽，仓库内自足的规则如下。

## 项目一句话

`cdpa` 轻运行时 + pattern 经验文件，让 agent 经 CDP 操作一切 Chromium 内核软件（Electron 桌面 app + 浏览器）。三件套分工：CLI 执行、skill 指挥、pattern 记事。

## 铁律（non-negotiable）

1. **零运行时依赖**：runtime 只用 Node 22+ 标准库（原生 WebSocket / fetch / node:test）。不引入任何 dependencies——需要的能力自己写，写不动再讨论。
2. **真实软件是硬依赖**：涉及真实 app 的验证必须连真机，缺失即失败（fail loudly），不做静默降级、不 mock 结果冒充验证。
3. **不信 exit 0**：每个语义操作必须带可程序化判断的成功标准；doctor 输出 n/n passed。
4. **pattern 只写验证过的事实**：没真机验证的内容不进 patterns/；每条语义操作带发现日期与 app 版本。
5. **launch 从严**：`launch` 会完全退出正在用的 app 再注入调试参数重启——实现上必须在执行前明确输出将受影响的应用并等待确认（`--yes` 跳过仅限 CI/脚本场景）。浏览器（`attach_only: true` 的 pattern）永不 launch。
6. **中文**：文档、注释、提交说明外的交互一律中文；commit message 用英文 conventional commits（`feat:` `fix:` `docs:` `chore:` `test:`）。

## 结构速览

- `src/` —— runtime，刻意扁平：cli / cdp / lifecycle / pattern / doctor / discover，一模块一文件
- `patterns/` —— 全扁平、文件名前缀分型：`app_<app>.md` / `site_<domain>.md`，前缀即型别单一真源；`registry.json` 登记 app、端口、verified 版本（CI 校验端口不重）
- `skills/cdp-anything/` —— agent 入口（SKILL.md + references/ 五文件 + scripts/check-deps.mjs）；pattern 不复制进 skill
- `templates/pattern.template.md` —— 新 pattern 骨架
- `tests/` —— runtime 单测（node:test）+ pattern 格式校验（CI 可跑）；真机 doctor 进不了 CI，靠贡献者附输出
- `docs/` —— pattern-spec、security-notes

## 工作约定

- 开发：`npm link` 后改完即生效；测试 `npm test`；pattern 格式校验在 `tests/patterns/`。
- 提交：英文 conventional commits；发版 tag 驱动（bump version → `chore(release): vX.Y.Z` → tag → Actions publish）。
- pattern PR：必须附本地 `cdpa doctor <app>` 全绿输出 + app 版本号；不出现个人用户名/家目录/账号（binary 路径写平台惯例候选数组，darwin/linux/windows 分列）。
- 闭源商业 app 的 pattern：README 与 SECURITY 声明适用（仅供自动化自己的设备与账号），敏感 app 默认只读操作。
