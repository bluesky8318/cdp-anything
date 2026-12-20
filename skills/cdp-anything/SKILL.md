---
name: cdp-anything
description: >
  操作 Chromium 内核软件（Electron 桌面 app 与浏览器）时使用：经 CDP 直接读写 UI、执行 JS、
  真实手势点击、截图验证。触发场景：要求操作桌面应用界面（如 Obsidian、豆包、企业微信等无
  官方 CLI 的 app）、自动化浏览器上的登录态操作、为无 API 的软件做流程自动化、或提到 cdpa /
  CDP / remote-debugging。联网搜索请用浏览通道（cdpa attach Chrome 的 tab），纯抓取优先静态方式。
---

# cdp-anything skill

agent 使用入口。原则：**CLI-first**（cdpa 是执行者，你是指挥者）、**launch 从严**、**fail loudly**、**验证输出**。

## 前置检查

```bash
node "<skill 目录>/scripts/check-deps.mjs"
```

退出码：`0` 可用直接用；`1` 环境问题（按 stdout 提示处理，如目标 app 正在运行需先退出）；`2` cdpa 未安装（指向仓库 README 安装节，**不要自动安装**）。

## 生命周期纪律

- **attach 优先**：目标已开调试端口（如浏览器、已注入的 app）一律 `cdpa attach <端口>`，零侵入
- **launch 须确认**：`launch` 会完全退出正在用的 app 再注入重启，未保存状态可能丢失——每次都向用户确认后才执行；pattern 标 `attach_only: true`（浏览器）的，launch 会被拒绝，不要尝试
- **stop 必收尾**：launch 起的会话结束前 `cdpa stop <app>` 还原正常启动；attach 的只需断开

## 工作流

1. **确定对象**：桌面 app → 读 `patterns/app_<app>.md`（本地 `~/.cdpa/patterns/` 优先于内置，同名覆盖）；网页 → `patterns/chrome 相关 pattern` + `patterns/site_<domain>.md`
2. **进入会话**：attach / launch（按纪律）
3. **看再动**：`cdpa targets` 认主窗口 → `eval` 查 DOM/状态 → 再决定动作；先探查后变更
4. **组合原子操作**：eval / click / clickAt（真实手势）/ type / key / scroll / screenshot / ax / frames——语义对照见 `references/cdp-ops.md`
5. **验证结果**：每个动作后用 eval 断言或截图确认，「命令没报错」不是成功标准
6. **回写经验**：发现新的可用模式或踩坑 → 更新对应 pattern（只写验证过的事实，标注日期与版本）；pattern 操作失败时回退通用模式，修好后回写

## References 索引（按需加载）

| 文件 | 何时加载 |
|---|---|
| `references/cdp-ops.md` | 需要命令详细用法、web-access 语义对照时 |
| `references/lifecycle.md` | launch/attach/stop 的行为细节与确认口径时 |
| `references/pattern-discipline.md` | 读取/更新 pattern、处理经验漂移时 |
| `references/discover-checklist.md` | 为新软件产出 pattern（跑 DISCOVER 流程）时 |
| `references/troubleshooting.md` | 连接失败、targets 空、端口占用等故障时 |

## 最小示例

```bash
cdpa attach 9223 && cdpa targets
cdpa eval --target <id> 'document.title'
cdpa eval 'document.querySelector("button.submit").click()'
cdpa screenshot -o /tmp/verify.png   # 用截图/eval 断言验证结果，不是"没报错就算成"
```

安全：开调试端口期间本机任意进程可控制该 app——会话用完即收尾；敏感 app 只读操作。仅供自动化自己的设备与账号。
