// resolve.test.mjs — 名称路由：名字 → 可用连接目标（注入探活/健康检查，不碰真机）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backendOf, resolveApp } from '../../scripts/resolve.mjs';
import { platformKey } from '../../scripts/browser.mjs';

const ok = { Browser: 'Chrome/159.0.0.0' };
const down = async () => { throw new Error('ECONNREFUSED'); };

test('backendOf：没写 backend 就是 direct', () => {
  assert.equal(backendOf({ name: 'x' }), 'direct');
  assert.equal(backendOf({ backend: 'web-access' }), 'web-access');
});

test('resolveApp：未注册 → 报错并给出两条注册路径', async () => {
  await assert.rejects(() => resolveApp('nope', { entries: [] }), /「nope」未注册[\s\S]*cdpa\.mjs register nope[\s\S]*浏览器：cdpa\.mjs register chrome（需要 web-access）/);
});

test('resolveApp（direct）：注册端口在线 → 直接返回端口与内核版本', async () => {
  const r = await resolveApp('obs', { entries: [{ name: 'obs', port: 9301, source: 'user' }], pattern: null, probe: async () => ok });
  assert.deepEqual(r, { app: 'obs', backend: 'direct', port: 9301, browser: 'Chrome/159.0.0.0', source: 'user', drifted: false, external: false });
});

test('resolveApp（direct）：注册端口离线 → 按 pattern 的数据目录读 DevToolsActivePort 兜底一次（drifted）', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-resolve-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'Local State'), '{}');
  fs.writeFileSync(path.join(dir, 'DevToolsActivePort'), '9333\n/devtools/browser/abc\n');
  const probe = async (port) => { if (port !== 9333) throw new Error('ECONNREFUSED'); return { Browser: 'Obsidian/1.0' }; };
  const r = await resolveApp('obs', { entries: [{ name: 'obs', port: 9301, source: 'user' }], pattern: { meta: { app: 'obs', data_dir: { [platformKey()]: dir } } }, probe });
  assert.equal(r.port, 9333);
  assert.equal(r.drifted, true);
  assert.equal(r.browser, 'Obsidian/1.0');
});

test('resolveApp（direct）：彻底离线 → 指向 launch；pattern 的 binary 候选一个都不存在时报「未安装」，有候选时报「离线」', async (t) => {
  await assert.rejects(
    () => resolveApp('obs', { entries: [{ name: 'obs', port: 9301, source: 'user' }], pattern: null, probe: down }),
    /「obs」未安装（本机没有 pattern 候选路径里的可执行文件）[\s\S]*cdpa\.mjs launch obs/,
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-resolve2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'Obsidian');
  fs.writeFileSync(bin, '#!/bin/sh\n'); // 候选真实存在：装了，只是没开调试口 → 还是「离线」的说法
  await assert.rejects(
    () => resolveApp('obs', { entries: [{ name: 'obs', port: 9301, source: 'user' }], pattern: { meta: { app: 'obs', binary: { [platformKey()]: [bin] } } }, probe: down }),
    /「obs」离线（注册端口 9301 无响应）[\s\S]*cdpa\.mjs launch obs/,
  );
});

test('resolveApp（web-access）：已连接 → 返回 proxy 与浏览器显示名', async () => {
  const r = await resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: async () => ({ status: 'ok', connected: true, browser: { label: 'Chrome' } }) });
  assert.deepEqual(r, { app: 'chrome', backend: 'web-access', proxy: 'http://127.0.0.1:3456', browser: 'Chrome', source: 'user' });
});

test('resolveApp（web-access）：proxy 未运行 → 报错写明「强依赖」与下一步', async () => {
  await assert.rejects(
    () => resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: down, waDir: '/wa' }),
    /这一路依赖 web-access（强依赖）[\s\S]*下一步：node \/wa\/scripts\/check-deps\.mjs/,
  );
});

test('resolveApp（web-access）：服务在跑但未连接 → 不自己发起，指向 register', async () => {
  await assert.rejects(
    () => resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: async () => ({ status: 'ok', connected: false, connectionState: 'disconnected' }), waDir: '/wa' }),
    /web-access proxy 在运行，但未连接浏览器[\s\S]*cdpa 不会自己发起[\s\S]*cdpa\.mjs register chrome/,
  );
});

test('resolveApp：pattern 标了 backend: web-access 时，即使注册表条目没写也走浏览器后端', async () => {
  const r = await resolveApp('edge', { entries: [{ name: 'edge', source: 'builtin' }], pattern: { meta: { backend: 'web-access' } }, health: async () => ({ status: 'ok', connected: true, browser: { label: 'Edge' } }) });
  assert.equal(r.backend, 'web-access');
  assert.equal(r.browser, 'Edge');
});
