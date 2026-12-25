<!--
功能改动请把目标分支设为 develop：gh pr create --base develop（仓库默认分支是 main，漏写会落到 main，被 release-guard 拒绝）。
PR 标题请写成英文 conventional commit（feat: / fix: / docs: / chore: / test: / ci:）。合并用 squash，标题就是目标分支上的提交说明。
main 与 develop 都由规则集保护：必须经 PR 且 CI 通过；CI 绿不等于可以合并——要等维护者批准。发版流程见 docs/adr/0004-release-process-main-develop.md。
-->

## 改了什么

<!-- 一两句话说清；关联的 issue 写 Fixes #123 -->

## 为什么

<!-- 动机与取舍；有设计决策的链到 docs/adr/ -->

## 怎么验证的

- [ ] `node --test 'tests/runtime/*.test.mjs' 'tests/patterns/*.test.mjs'` 全绿（填数字：N / N）
- [ ] 涉及 runtime 的改动带了测试（`tests/runtime/fixtures/` 有假 CDP 服务端，不需要真 app）

<!-- 新增或修改 pattern 的 PR 必填（AGENTS.md 铁律 2、4）；不涉及 pattern 的删掉这一段 -->

- [ ] 本地 `cdpa.mjs doctor <app>` 全绿输出与 app 版本号贴在下面
- [ ] pattern 只写真机验证过的事实，每条语义操作带发现日期与 app 版本
- [ ] 已脱敏：没有个人用户名 / 家目录 / 账号；binary 路径是平台惯例候选数组

<details><summary>doctor 输出</summary>

```
（贴在这里）
```

</details>
