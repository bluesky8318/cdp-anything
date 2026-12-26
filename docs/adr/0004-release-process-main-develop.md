# ADR-0004 发布流程：main 只收发版，功能走 develop，合并须经用户批准

- 状态：**已采纳**（2026-12-25，用户拍板：三条规则、「用右侧，develop 分支的方式」、四点取舍）
- 日期：2026-12-25
- 影响范围：`.github/workflows/ci.yml`（`release-guard`）、`.github/workflows/release.yml`（自动打 tag + release）、`.github/scripts/`、仓库规则集 protect-main / protect-develop、`AGENTS.md` 铁律 9 与「工作约定」、`CONTRIBUTING.md`
- 前置：无（流程决策，不依赖 ADR-0001 ~ 0003）

## 背景：main 领先了最新 tag 五个提交，而且没人验收过

2026-12-25 一天内，PR #5 ~ #9 在 CI 变绿后由 agent 自行 squash 合进了 main。当时的 `AGENTS.md` 写的是「`gh pr checks --watch` 等绿了再合并」——流程里只有 CI 一道闸。用户的质疑（2026-12-25）：

> pr直接合并了，但是我还没验证，也没允许发版，这时候main已经是合并pr后的没验证的代码里

这不只是操作失误。本仓库的 `main` 还有个特殊之处：`skills add owner/repo` 不带版本时装的是默认分支 HEAD（vercel-labs/skills 文档：钉版本要写 `owner/repo@v1.2.3`），所以 **main 上的每一个提交都等于对外发布**。

## 用户的三条规则（原文，2026-12-25）

> 1、main分支是最终上线分支，要永远与最新版本一致，合并到main，跟发布release tag 要保持原子操作
> 2、main分支要能体现出main现在是跟哪个版本对齐的。（用于main回滚可追溯）
> 3、PR合并没有经过我的允许。PR的目的就是中间要加一层审核

## 对标：为什么是 main + develop

| | GitHub Flow（GitHub 官方） | 主干 + Release PR（release-please） | main + develop（GitFlow 核心，本 ADR） |
|---|---|---|---|
| 长期分支 | 只有 main | 只有 main | develop、main |
| 审过但未发版的代码 | 在未合并的功能分支上 | 在 main 上，领先最新 tag | 在 develop 上 |
| main 与最新 tag | 文档没规定 | main 领先 tag | 始终相等 |
| 合并到 main = 发版 | 否 | 否（合并 Release PR 才打 tag） | 是 |

（引文为中文译文，原文链接见文末来源。）

- 规则 1、2 只有第三列满足。nvie 的原文：每次合并回 master，「按定义就是一次新的生产发版……理论上可以用 Git hook 脚本在每次 master 提交时自动构建并上线」；develop 是「下一版已交付开发的最新状态，有人叫它集成分支」。
- 适用边界是作者自己写的（2020 附注）：「做持续交付的团队，建议改用 GitHub flow 这类更简单的流程；但如果软件是明确版本化的，GitFlow 可能依然合适」。本仓库是明确版本化的：semver、CHANGELOG，以及 `stop` → `detach` 这类破坏性变更。
- 规则 3 三个模型一致，都靠 PR 审查。GitHub flow：「PR 审查非常有价值，所以有些仓库要求合并前必须有批准」「PR 获批后再合并」。
- 反对意见如实记录：trunkbaseddevelopment.com 的定义就是「协作在单一分支 trunk 上，并抵制创建其他长期开发分支的压力」。代价是每次发版后要把 main 合回 develop，否则下一个发版 PR 的 diff 从上次分叉点算起，越滚越大。
- 不选 semantic-release：它「在发版过程里没有人在场」，与「发版由用户批准」冲突。

## 决策

**分支**：`main` = 最新发版，每个提交对应一个 tag；`develop` = 集成分支，功能 PR 的目标，不对外发布；短命分支从 develop 切（`<type>/<简述>`）；`release/vX.Y.Z` 从 develop 切；`hotfix/vX.Y.Z` 从 main 切。仓库默认分支保持 `main`（`skills add` 装默认分支），所以功能 PR 必须显式 `--base develop`。

**合并纪律**（AGENTS.md 铁律 9）：agent 不得自行合并任何 PR；CI 绿后停下交链接；批准必须由用户针对该 PR 明确给出；批准后先问这次由用户手工合还是放权给 agent，只有得到放权才执行合并。

**发版顺序**（用户描述的顺序里，「先打 tag、再合到 main」调整为「先合并、再打 tag」，理由见下）：

1. `release-guard`（PR 到 main 的必需检查）核对：来源分支是 develop / release/* / hotfix/*；main 已是来源分支的祖先（上一轮回合做过）；版本号高于 main；CHANGELOG 有这一版；tag 不存在。
2. 用户在真机验收发版 PR 的代码，批准，决定谁点合并。
3. 合并（squash）。`release.yml` 在 main 的新提交上打附注 tag、建 GitHub release（正文取 CHANGELOG 对应小节；小节里指向仓库内文件的相对链接改写成指向该 tag 的完整网址——release 页面没有「当前目录」，不改就是坏链；2026-12-26 补）。main 与最新 tag 一致，`git describe --tags main` 精确等于版本号。
4. 回合：从 develop 切分支，`git merge --no-ff origin/main`，提 PR 到 develop，用 merge commit 合并。

**为什么先合并后打 tag**：tag 必须指向 main 的 HEAD，二者才是同一个提交。GitHub 的三个合并按钮都会生成新提交——文档对 rebase and merge 的说明是「Always updates the committer information and creates new commit SHAs」，squash 与 merge commit 同理，没有保留 SHA 的 fast-forward。tag 先打在 develop 的提交上，合并后 main 的 HEAD 就不是它。nvie 的顺序也是「merged back into master somehow and then tagged with a release number」。来源记在 tag 说明里（分支、head 提交、PR 编号）。

**为什么回合必须是 merge commit**：squash 之后 develop 与 main 的历史是分叉的；回合 PR 若再用 squash，等于没合，下一个发版 PR 的 diff 仍从旧分叉点算起。所以 develop 的规则集额外允许 merge commit，仅这一类 PR 使用。

**GitHub 上的硬约束**：

- `main`、`develop` 规则集：必须经 PR，禁止 force push 与删除，没有 bypass。
- `main` 要求 `test` + `release-guard` 通过，只允许 squash；`develop` 要求 `test`，允许 squash 与 merge commit。
- GitHub 的规则集没有「限制 PR 来源分支」这条规则（规则全集见来源 3），所以来源限制由 `release-guard` 承担。
- 批准数保持 0：agent 用的是用户的 token，GitHub 分不出是谁，「需要 1 人批准」会让 agent 自己也合不了。硬拦截需要给 agent 独立身份（GitHub App）——用户决定不做，靠 `AGENTS.md` 约定。将来有了独立身份，把两个规则集的批准数改成 1 即可（`dismiss_stale_reviews_on_push` 已开）。

**不做的事**：`release/*`、`hotfix/*` 不单独上规则集（短命，目标分支已受保护）；回合 PR 不由 workflow 自动建——回合要经用户同意，且合并方式必须是 merge commit，由 agent 提 PR，和别的 PR 走同一条路。忘了回合不会静默：下一次发版会被 `release-guard` 的「main 已是来源分支的祖先」拦下。

## 回滚与追溯

- main 的每个提交 = 一个版本：`git log --oneline --decorate main` 直接看出哪个提交是哪一版。
- 某版有缺陷：从 main 切 `hotfix/`，修复、改版本号、补 CHANGELOG，走一次发版；不想修就继续用 `skills add owner/repo@v0.x.y` 钉旧版。
- 规则集禁止 force push，历史不可改写；回滚是向前的一次新发版。

## 迁移记录

- 2026-12-25：`develop` 从 main 的 2f3bc61 建出（main 不动）；规则集 protect-main 加 `release-guard` 并限定 squash；新建 protect-develop；仓库开启 merge commit（仅回合用）。
- 迁移前 main 上有 5 个没有 tag 的提交（285c81f、6f7029e、fc36e30、d2b3b2b、2f3bc61，介于 v0.5.0 与首版之间）。规则集禁止改写，它们留在历史里；第一个发版（v0.6.0）之后 main 的 HEAD 重新精确对齐 tag，在此之前 `release-guard` 只放行 release/* 与 hotfix/*。

## 来源（2026-12-25 查证）

1. [GitHub flow](https://docs.github.com/en/get-started/using-github/github-flow)
2. [About pull request merges](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/incorporating-changes-from-a-pull-request/about-pull-request-merges)
3. [Available rules for rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
4. [Approving a pull request with required reviews](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews)
5. [nvie：A successful Git branching model](https://nvie.com/posts/a-successful-git-branching-model/)
6. [trunkbaseddevelopment.com](https://trunkbaseddevelopment.com/)
7. [googleapis/release-please](https://github.com/googleapis/release-please)
8. [semantic-release](https://github.com/semantic-release/semantic-release)
9. [vercel-labs/skills 的 commands.md](https://github.com/vercel-labs/skills/blob/main/docs/commands.md)
