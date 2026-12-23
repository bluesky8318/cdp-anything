---
app: fixture-browser
backend: web-access
kind: browser
attach_only: true            # 浏览器必标：cdpa 永不 launch
inspect_url: chrome://inspect/#remote-debugging
data_dir:
  darwin: ~/Library/Application Support/FixtureBrowser
  linux: ~/.config/fixture-browser
  win: %LOCALAPPDATA%/FixtureBrowser/User Data
proxy: http://127.0.0.1:3456
verified_app_version: 0.0.0-test
updated: 2026-12-22
targets_topology: |
  每个 tab 一个 page target；没有默认 tab，操作必须显式 --target
---

## 平台特征

测试样例：浏览器型 pattern 的最小合法格式（无端口、无可执行文件）。

## 检查点

### always-true
```check
eval: true
expect: true
```

## 已知陷阱

- 无（这是 fixtures，不是真 pattern）
