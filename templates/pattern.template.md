---
app: <app 名，小写，与文件名 app_ 后段一致>
binary:
  darwin: [/Applications/<App>.app/Contents/MacOS/<App>]
  linux: [/usr/bin/<app>]
  win: ['C:/Program Files/<App>/<App>.exe']
port: 0                  # registry.json 分配后填入；app 自带调试口的填它自己开的端口（段外端口按原样登记，不顺延）
attach_only: false       # 浏览器类与自带调试口的 app 必为 true（cdpa.mjs launch 将拒绝）
default_target: <title>  # 可选：多窗口 app 写明省略 --target 时默认落在哪个窗口（title / url / id，匹配规则同 --target；title 会重名时写 url 片段）
# default_target_filter: !!document.querySelector('<默认视图独有的元素>')  # 可选：同一 url / title 下有多种视图时，只有表达式为 true 的 target 才是默认 target
# target_tiebreak: viewport  # 可选：匹配到多个时取视口面积最大的可见 page
# transport: pipe            # 可选：app 只认 --remote-debugging-pipe 时写（launch 走管道桥接，不能 attach_only）
# launch_env:                 # 可选：app 只在特定环境变量下才保留调试开关时写。值必须是带引号的字符串；launch 时注入（确认文案会点名），随实例常驻：detach 不还原环境（要回平时环境，手动完全退出 app 后自己正常打开）。例：
#   NODE_ENV: development     #   2026-12-24 实测 WorkBuddy 国内版 5.14.0：打包版只在 NODE_ENV=development 下不剥离调试开关（代价：开发态是另一套登录态）
verified_app_version: <doctor 全绿时的 app 版本>
updated: <YYYY-MM-DD>
targets_topology: |
  主窗口 = <识别方式（title/url 特征）>
  其他 target：<类型、识别方式、是否常驻>
---

## 平台特征

- UI 技术形态：<标准 DOM / 自研组件库 / canvas（若是 canvas，如实标注「仅 AX/坐标可用」）>
- 单实例锁：<行为；冷启动注入的注意事项>
- 状态恢复成本：<重启后会不会丢什么；对 launch 确认口径的意义>
- userData 目录：<平台路径；浏览器类=数据目录（DevToolsActivePort 所在）>

## 语义操作

### <动作名，如 note.create>
步骤：
1. <完整可复制的 JS / 选择器序列>
验证：<可程序化判断的成功标准>
发现：<YYYY-MM-DD> @ app <版本>

## 检查点

### main-window-alive
```check
eval: <JS 表达式，如 !!document.querySelector('.workspace')>
expect: true
```

## 已知陷阱

- <什么会失败、为什么>（发现：<YYYY-MM-DD>）
