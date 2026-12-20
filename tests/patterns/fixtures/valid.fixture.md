---
app: fixture-valid
binary:
  darwin: ["/Applications/Nonexistent.app/Contents/MacOS/nonexistent"]
port: 9301
attach_only: false
verified_app_version: 0.0.0-test
updated: 2026-12-21
targets_topology: |
  主窗口 = title 含「fixture」
---

## 平台特征

测试样例：格式合法的最小 app 型 pattern。

## 语义操作

### noop
步骤：
1. eval `1`
验证：返回 1
发现：2026-12-21 @ app 0.0.0-test

## 检查点

### always-true
```check
eval: true
expect: true
```

## 已知陷阱

- 无（这是 fixtures，不是真 pattern）
