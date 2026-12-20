---
app: fixture-nochecks
binary:
  darwin: ["/Applications/Nonexistent.app/Contents/MacOS/nonexistent"]
port: 9302
verified_app_version: 0.0.0-test
updated: 2026-12-21
targets_topology: |
  主窗口 = title 含「fixture」
---

## 平台特征

测试样例：字段齐全但没有任何 check 检查点，应被 schema 检出。

## 已知陷阱

- 无
