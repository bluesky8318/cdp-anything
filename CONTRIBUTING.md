# 贡献指南

## 贡献 pattern（最常见）

1. 先读 [DISCOVER.md](DISCOVER.md)（方法论）与 [docs/pattern-spec.md](docs/pattern-spec.md)（文件规范），用 `templates/pattern.template.md` 起步
2. 按 app 型命名：`patterns/app_<app>.md`；站点经验：`patterns/site_<domain>.md`
3. 在 `patterns/registry.json` 登记（app 名、端口、verified 版本、维护者）——端口不得与已有条目冲突
4. **PR 必须附**：本地 `cdpa doctor <app>` 全绿输出 + app 版本号。真机验证进不了 CI，你的真机证据就是质量锚点
5. 脱敏清单：不出现个人用户名/家目录/账号；binary 路径写平台惯例候选数组（darwin/linux/windows 分列）；语义操作里的选择器是 UI 结构事实，可写

## 收录边界

- 闭源商业 app 的 pattern 可以收录，但内容默认只读操作；一切 pattern 仅供自动化**你自己的**设备与账号
- 只写验证过的事实——按 web-access 的经验纪律：「经验是提示不是保证」，失败回退通用模式并更新文件

## 贡献 runtime / skill / 文档

- 零运行时依赖（Node 22+ 标准库 only）；`npm test` 全绿；涉及真实 app 的验证连真机，缺失即失败
- 提交信息：英文 conventional commits

## 报告问题

- 想要某 app 的 pattern → Issue 模板「app wishlist」
- cdpa/pattern 缺陷 → 附 `cdpa doctor` 输出与环境信息（OS、app 版本、Node 版本）
- 安全问题 → 走 [SECURITY.md](SECURITY.md) 的私下渠道
