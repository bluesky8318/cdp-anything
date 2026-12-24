# pattern-discipline — pattern 的读取、信任与回写纪律

## 读取顺序

`~/.cdp-anything/patterns/`（本地）> 仓库 `patterns/`（内置），同名本地覆盖。型别看文件名前缀：`app_*` / `site_*`（前缀即型别单一真源，frontmatter 无 type 字段）。

## 信任模型：经验是「提示」不是「保证」

- pattern 内容标注了发现日期与 app 版本，**只代表当时验证过**
- 按 pattern 操作失败时：不要反复重试同一姿势——回退通用模式（eval 探查 DOM → 找新选择器），成功后把修正回写 pattern
- app 升级后选择器可能漂移：`cdpa.mjs doctor <app>` 跑检查点，全绿才继续信任该 pattern 的语义操作；有红 → 语义操作需重新验证
- doctor 与 launch 都会打印「app 版本：已安装 X / pattern 验证 Y」：不一致时检查点全绿也不代表语义操作仍成立（2026-12-23 实测 WorkBuddy 5.13.2 → 5.14.0：调试开关被剥，只有 `NODE_ENV=development` 下保留——靠 `launch_env` 重新打开，开发态换了登录态，语义操作要重验）——重验后更新 `verified_app_version` 与 `updated`；验证不了就保留旧版本号，在「平台特征」里写明新版本的限制

## 回写纪律（继承 web-access 三原则 + 一条）

1. **只写验证过的事实**——没真机跑通的内容不进 pattern
2. **失败回退通用模式**——pattern 不是唯一路径，探查在先
3. **修好即回写**——发现新选择器/新坑，当场更新对应 pattern 文件并标注日期版本
4. **型别与真源**——型别看文件名前缀；本地与内置同名冲突时本地赢，修复要改对文件（先确认你读的是哪个来源：`cdpa.mjs pattern show <app>` 第一行）

## 检查点 vs 语义操作

- 语义操作：完整动作序列（怎么做成一件事）
- 检查点：**做之前的前提**（主窗口存活、核心容器存在），doctor 的执行对象
- 不要把语义操作复述成检查点；检查点要便宜（一次 eval 出结果）
