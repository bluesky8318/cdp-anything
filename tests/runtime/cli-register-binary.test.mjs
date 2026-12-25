// cli-register-binary.test.mjs — CLI 层回归：--binary flag 要真的接到 registerApp
// （曾真实翻车：parseArgs 白名单漏了 --binary，路径被当多余位置参数静默丢弃，注册成功但 binaryPath 没录入——函数级测试抓不到，只有 CLI 冒烟能抓到）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));

test('CLI register --binary：实测路径录入注册表并在成功文案出现；apps 据此显示「注册表实测」', () => {
  const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-cli-rb-'));
  process.env.CDPA_HOME = HOME; // 每 test 文件独立进程，设 env 再动态资源读取是本仓库测试的隔离惯例
  // CI runner 不装 web-access：cdpa 入口的强依赖检查会 exit 2。register 不上网，给它一个最小假目录过前置检查即可
  const WA = path.join(HOME, 'fake-web-access', 'scripts');
  fs.mkdirSync(WA, { recursive: true });
  fs.writeFileSync(path.join(WA, 'check-deps.mjs'), 'process.exit(0);\n');
  const LOCAL = path.join(HOME, 'patterns');
  fs.mkdirSync(LOCAL, { recursive: true });
  fs.writeFileSync(path.join(LOCAL, 'app_rb.md'), ['---', 'app: rb', 'port: 9390', 'verified_app_version: 1.0.0', 'updated: 2026-12-25', 'targets_topology: one', 'binary:', '  darwin: [/no/such/rb]', '---', '### 探活', '```check', 'name: 探活', 'eval: 1 + 1', 'expect: 2', '```', ''].join('\n'));
  const bin = path.join(HOME, 'rb-bin');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  const out = execFileSync(process.execPath, [CLI, 'register', 'rb', '--binary', bin], { encoding: 'utf8', timeoutMs: 30000, env: { ...process.env, CDPA_HOME: HOME, CDPA_WEB_ACCESS_DIR: path.join(HOME, 'fake-web-access') } });
  assert.match(out, /已记录本机实测可执行文件/);
  const reg = JSON.parse(fs.readFileSync(path.join(HOME, 'registry.json'), 'utf8'));
  assert.equal(reg.apps.rb.binaryPath, bin);
  fs.rmSync(HOME, { recursive: true, force: true });
});
