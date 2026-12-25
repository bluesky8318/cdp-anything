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

- 所有改动（**维护者自己也不例外**）都经 PR 合入 `develop`：从 develop 建分支 → 改 → 跑测试 → `gh pr create --base develop`（仓库默认分支是 main，漏写 `--base` 会落到 main，被 `release-guard` 拒绝）→ CI 通过后由维护者批准并 squash 合并。`main` 只收发版 PR：来源必须是 `develop` / `release/*` / `hotfix/*`，并由 CI 的 `release-guard` 核对前置条件；`main` 与 `develop` 都由规则集保护，直接 push 会被拒绝——这是有意的：`main` 上的每个提交都是一个发版，开源用户随时拿到的 `main` 都是过了 CI、经维护者验收的。**CI 绿不等于可以合并**：合并要等维护者针对这个 PR 批准。完整规则见 [ADR-0004](docs/adr/0004-release-process-main-develop.md)
- 零运行时依赖（Node 22+ 标准库 only，仓库没有 package.json）；`node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'` 全绿；涉及真实 app 的验证连真机，缺失即失败；浏览器后端的 HTTP API 以 web-access 的为准，provider（web-access / pp-ai-cli）的发现与拉起只在 `scripts/browser.mjs`，涉及它们的行为改动要有测试
- CI 跑在 ubuntu / macos / windows + Node 22 上，真机验证却大多在 macOS 上做——涉及平台的用例要把平台显式传进去，别默认宿主。想在 macOS 上先复现 CI 那边的平台差异，用预载脚本把 `process.platform` 伪装成 linux 再跑一遍：`echo "Object.defineProperty(process, 'platform', { value: 'linux' });" > /tmp/spoof-linux.cjs && node --require /tmp/spoof-linux.cjs --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'`
- 提交信息：英文 conventional commits；发版与回合的步骤见下文与 [ADR-0004](docs/adr/0004-release-process-main-develop.md)，每一版记在 `CHANGELOG.md`

## 发版与回合（维护者）

发版 = 把 `develop` 上已验收的代码以一个 squash 提交放进 `main`，随即在 main 的新提交上打附注 tag。完整规则见 [ADR-0004](docs/adr/0004-release-process-main-develop.md)。

1. 确认 `develop` 已包含 main 的最新提交（上一次回合做过），且已通过验收
2. 从 develop 切 `release/vX.Y.Z`：改 `scripts/version.mjs` 与 `SKILL.md` 的 `metadata.version`（两处一致），在 `CHANGELOG.md` 顶部补 `## [X.Y.Z] - 日期`，提 PR 到 `main`（标题 `chore(release): vX.Y.Z`）
3. CI 的 `release-guard` 会核对来源分支与前置条件；都绿、且你真机验收过这份代码后再批准合并
4. 合并后 `release.yml` 自动打 tag、建 GitHub release——`git describe --tags main` 精确等于 `vX.Y.Z`
5. 回合（把发版提交带回 develop，下一个发版 PR 的 diff 才不会越滚越大）——用 **merge commit**，不能用 squash：

   ```bash
   git fetch origin
   git checkout -b chore/backmerge-vX.Y.Z origin/develop
   git merge --no-ff origin/main -m "chore: back-merge main into develop after vX.Y.Z"
   git push -u origin chore/backmerge-vX.Y.Z
   gh pr create --base develop --title "chore: back-merge main into develop after vX.Y.Z"
   # CI 绿、维护者同意后：gh pr merge <编号> --merge（不要 --squash）
   ```

   CHANGELOG 若冲突，两边都留：`## [X.Y.Z]` 小节来自 main，它上面新的 `## [Unreleased]` 里是 develop 在发版之后新增的条目。

补丁：从 `main` 切 `hotfix/vX.Y.Z`（修复 + 版本号 + CHANGELOG），PR 到 main，其余同上；不会带上 develop 上未发版的功能。

## 报告问题

- 想要某 app 的 pattern → Issue 模板「app wishlist」
- cdpa/pattern 缺陷 → 附 `cdpa.mjs doctor` 输出与环境信息（OS、app 版本、Node 版本）
- 安全问题 → 走 [SECURITY.md](SECURITY.md) 的私下渠道
