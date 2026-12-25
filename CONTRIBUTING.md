# 贡献指南

## 典型路径：本地探索 → 注册 → 贡献

1. 按 DISCOVER.md 在本机探索某软件 → pattern 放 `~/.cdp-anything/patterns/app_<app>.md`
2. `cdpa.mjs register <app>`（自动分配固定端口）→ 日常 `cdpa.mjs apps` / `cdpa.mjs launch <app>` 使用
3. 用得顺、或修复了选择器漂移 → 把 pattern（含 registry 条目）PR 上来，让所有人受益

## 贡献 pattern（最常见）

1. 先读 [DISCOVER.md](DISCOVER.md)（方法论）与 [docs/pattern-spec.md](docs/pattern-spec.md)（文件规范），用 `templates/pattern.template.md` 起步
2. 按 app 型命名：`patterns/app_<app>.md`；站点经验：`patterns/site_<domain>.md`
3. 在 `patterns/registry.json` 登记（app 名、端口、verified 版本、维护者）——端口不得与已有条目冲突
4. **PR 必须附**：本地 `cdpa.mjs doctor <app>` 全绿输出 + app 版本号。真机验证进不了 CI，你的真机证据就是质量锚点；agent 类 app（豆包、ZCode、WorkBuddy 等）的派发类语义操作必须是真实发送过的，发送前取得账号所有者同意
5. 脱敏清单：不出现个人用户名/家目录/账号；binary 路径写平台惯例候选数组（darwin/linux/windows 分列）；语义操作里的选择器是 UI 结构事实，可写

## 收录边界

- 闭源商业 app 的 pattern 可以收录，但内容默认只读操作；一切 pattern 仅供自动化**你自己的**设备与账号
- 只写验证过的事实——按 web-access 的经验纪律：「经验是提示不是保证」，失败回退通用模式并更新文件

## 贡献 runtime / skill / 文档

- 所有改动（**维护者自己也不例外**）都经 PR 合入 `main`：建分支 → 改 → 跑测试 → 开 PR（标题写成英文 conventional commit，正文按模板）→ CI 通过后 squash 合并（仓库只允许 squash；已开启合并后自动删除 head 分支，找回用 PR 页的 Restore branch）。`main` 由规则集保护，直接 push 会被拒绝——这是有意的：开源用户随时拿到的 `main` 都是过了 CI 的
- 零运行时依赖（Node 22+ 标准库 only，仓库没有 package.json）；`node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'` 全绿；涉及真实 app 的验证连真机，缺失即失败；web-access 是强依赖，涉及它的行为改动要有测试
- CI 跑在 ubuntu + Node 22 上，真机验证却大多在 macOS 上做——涉及平台的用例要把平台显式传进去，别默认宿主。想在 macOS 上先复现 CI 那边的平台差异，用预载脚本把 `process.platform` 伪装成 linux 再跑一遍：`echo "Object.defineProperty(process, 'platform', { value: 'linux' });" > /tmp/spoof-linux.cjs && node --require /tmp/spoof-linux.cjs --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'`
- 提交信息：英文 conventional commits；发版流程见 `AGENTS.md` 的「工作约定」与 `CHANGELOG.md`

## 报告问题

- 想要某 app 的 pattern → Issue 模板「app wishlist」
- cdpa/pattern 缺陷 → 附 `cdpa.mjs doctor` 输出与环境信息（OS、app 版本、Node 版本）
- 安全问题 → 走 [SECURITY.md](SECURITY.md) 的私下渠道
