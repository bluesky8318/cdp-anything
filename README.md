# CDP-Anything

> 让 agent 经 CDP 操作一切 Chromium 内核软件：Electron 桌面 app + 浏览器。

大部分桌面端 app 底层是 Electron（即 Chromium），启动参数加上 `--remote-debugging-port` 就能经 CDP（Chrome DevTools Protocol）操作它的 UI——零编译、零逆向。浏览器本身就是 Chromium，attach 已开的调试端口即可。**CDP 通达一切 Chromium 应用。**

## 它是什么

三件套分工：**CLI 执行、skill 指挥、pattern 记事**。

| 组成 | 装什么 | 给谁用 |
|---|---|---|
| `cdpa`（CLI，本仓库 src/） | 生命周期（launch/attach/stop）+ CDP 原子操作 + doctor | 人与 agent 共用，`npm i -g cdp-anything` |
| skill（skills/cdp-anything/） | 何时用、纪律（launch 须确认、失败回退、验证后回写） | agent 入口，`npx skills add bluesky8318/cdp-anything` |
| pattern（patterns/） | 每软件的经验：拓扑、语义操作、检查点、坑 | 数据文件，agent 读、doctor 校验 |

原则：**CLI-first**——skill 没装功能不缺（人可裸用 cdpa），CLI 没装 skill 空谈。

## 30 秒上手

```bash
# 安装
npm i -g cdp-anything

# 连一个已开调试端口的实例（浏览器 / 已注入参数启动的 app）
cdpa attach 9223
cdpa targets                      # 列出窗口/页面，标注主窗口
cdpa eval --target <id> 'document.title'
cdpa screenshot -o /tmp/shot.png

# 注册与查看（注册表 = 内置 pattern + 用户注册；一软件一固定端口，9300-9399 段）
cdpa apps                         # 哪些软件已注册、哪个现在可连（●在线/○离线）
cdpa register <app>               # 本地探索好的 pattern 注册进注册表（自动分配端口）

# 会话制操作桌面 app（智能启动，用完还原）
cdpa launch obsidian              # 端口在线→直接连；未运行→帮你带端口启动；
                                  # 在跑无端口→退出重启注入（从严确认）
cdpa pattern show obsidian        # 读它的经验文件：拓扑、语义操作
cdpa doctor obsidian              # 跑 pattern 检查点，输出 n/n passed
cdpa stop obsidian                # 关掉带调试参数的实例，恢复正常启动
```

## 与既有路线的关系

| 路线 | 盲区 | 本项目 |
|---|---|---|
| 截图 + 坐标点击（GUI agent） | 像素交互脆弱、无结构化反馈 | 结构化命令 + JSON 反馈 + 程序化验证 |
| 源码分析生成 CLI（[CLI-Anything](https://github.com/HKUDS/CLI-Anything)） | 依赖源码，闭源 app 进不去 | 零源码依赖，接入成本 = 写一份 markdown |
| 官方 API/CLI | 大多数桌面 app 没有 | 直接操作现有 UI，等官方不如自己通 |

pattern 双层：仓库内置（脱敏、可 PR）+ 本地 `~/.cdpa/patterns/`（个人路径、私有 app），同名本地优先。文件名前缀区分型别：`app_<app>.md`（应用）、`site_<domain>.md`（站点经验）。

## 安全须知

开调试端口 = 本机任意进程可完全控制该 app（读数据、执行 JS）。CDP 只绑 127.0.0.1，风险限于本机，但仍请：launch 用完即 `stop` 还原；敏感 app 只做只读操作。详见 [SECURITY.md](SECURITY.md) 与 [docs/security-notes.md](docs/security-notes.md)。**仅供自动化你自己的设备与账号。**

## 文档

- [DISCOVER.md](DISCOVER.md) —— 为新软件接入 pattern 的方法论（七阶段 SOP）
- [docs/pattern-spec.md](docs/pattern-spec.md) —— pattern 文件规范
- [CONTRIBUTING.md](CONTRIBUTING.md) —— 贡献指南（pattern PR 须附真机 doctor 全绿输出）
- [skills/cdp-anything/SKILL.md](skills/cdp-anything/SKILL.md) —— agent 使用入口

## 致谢

- [eze-is/web-access](https://github.com/eze-is/web-access) —— CDP 操作语义与站点经验形态的来源，本项目浏览器通道吸收其能力
- [HKUDS/CLI-Anything](https://github.com/HKUDS/CLI-Anything)（Apache-2.0）—— 方法论与质量铁律的参照

## 许可

[MIT](LICENSE)
