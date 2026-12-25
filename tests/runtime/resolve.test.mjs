// resolve.test.mjs — 名称路由：名字 → 可用连接目标（注入探活/健康检查，不碰真机）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backendOf, resolveApp } from '../../scripts/resolve.mjs';
import { NO_BROWSER_BACKEND, platformKey } from '../../scripts/browser.mjs';

const ok = { Browser: 'Chrome/159.0.0.0' };
const down = async () => { throw new Error('ECONNREFUSED'); };

test('backendOf：没写 backend 就是 direct', () => {
  assert.equal(backendOf({ name: 'x' }), 'direct');
  assert.equal(backendOf({ backend: 'web-access' }), 'web-access');
});

test('resolveApp：未注册 → 报错并给出两条注册路径', async () => {
  await assert.rejects(() => resolveApp('nope', { entries: [] }), /「nope」未注册[\s\S]*cdpa\.mjs register nope[\s\S]*浏览器：cdpa\.mjs register chrome（需要浏览器 CDP proxy：web-access 或 pp-ai-cli）/);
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

test('resolveApp（direct）：彻底离线 → 指向 launch；安装信号定口径——binary/data_dir 全不命中报「未安装」，只有 data_dir 命中注明推断，无可判断或 binary 命中报「离线」', async (t) => {
  const entries = [{ name: 'obs', port: 9301, source: 'user' }];
  // 没有 pattern（或 pattern 没声明 binary/data_dir）：无从判断装没装 → 只说离线，不冤枉
  await assert.rejects(
    () => resolveApp('obs', { entries, pattern: null, probe: down }),
    /「obs」离线（注册端口 9301 无响应）[\s\S]*cdpa\.mjs launch obs/,
  );
  // binary 候选全不存在、也没有数据目录 → 未安装（方案四的 ⑤）
  await assert.rejects(
    () => resolveApp('obs', { entries, pattern: { meta: { app: 'obs', binary: { [platformKey()]: ['/no/such/Obsidian'] } } }, probe: down }),
    /「obs」未安装（本机既没有 binary 候选路径里的可执行文件，也没有 data_dir 数据目录）[\s\S]*cdpa\.mjs launch obs/,
  );
  // 只有 data_dir 命中（binary 候选缺失）：可能只是卸载残留 → 离线为主 + 推断标注
  const dd = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-resolve-dd-'));
  t.after(() => fs.rmSync(dd, { recursive: true, force: true }));
  await assert.rejects(
    () => resolveApp('obs', { entries, pattern: { meta: { app: 'obs', data_dir: { [platformKey()]: dd } } }, probe: down }),
    (e) => /「obs」离线（注册端口 9301 无响应）/.test(e.message) && /只找到它的数据目录（推断装过，可能已卸载）/.test(e.message) && /cdpa\.mjs launch obs/.test(e.message),
  );
  // binary 候选真实存在：装了，只是没开调试口 → 还是「离线」的说法（原回归保留）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-resolve2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'Obsidian');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  await assert.rejects(
    () => resolveApp('obs', { entries, pattern: { meta: { app: 'obs', binary: { [platformKey()]: [bin] } } }, probe: down }),
    /「obs」离线（注册端口 9301 无响应）[\s\S]*cdpa\.mjs launch obs/,
  );
});

test('resolveApp（web-access）：已连接 → 返回 proxy 与浏览器显示名', async () => {
  const r = await resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: async () => ({ status: 'ok', connected: true, browser: { label: 'Chrome' } }) });
  assert.deepEqual(r, { app: 'chrome', backend: 'web-access', proxy: 'http://127.0.0.1:3456', browser: 'Chrome', source: 'user' });
});

test('resolveApp（web-access）：proxy 未运行、本机有 web-access → 报错写明依赖本机 CDP proxy，下一步是它的 check-deps（exit 1 的普通失败）', async () => {
  await assert.rejects(
    () => resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: down, waDir: '/wa', ppCli: null }),
    (e) => e.code === undefined && /这一路依赖本机 CDP proxy[\s\S]*下一步：运行 node \/wa\/scripts\/check-deps\.mjs/.test(e.message),
  );
});

test('resolveApp（web-access）：proxy 未运行、本机有 pp-ai-cli → 下一步指向 pp-ai-cli web ensure', async () => {
  await assert.rejects(
    () => resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: down, waDir: null, ppCli: '/bin/pp-ai-cli' }),
    /下一步：运行 pp-ai-cli web ensure（\/bin\/pp-ai-cli）/,
  );
});

test('resolveApp（web-access）：proxy 未运行、一个 provider 都没有 → 缺依赖错误（code → cdpa 入口 exit 2）并附安装指引', async () => {
  await assert.rejects(
    () => resolveApp('chrome', { entries: [{ name: 'chrome', backend: 'web-access', source: 'user' }], pattern: null, health: down, waDir: null, ppCli: null }),
    (e) => e.code === NO_BROWSER_BACKEND && /ECONNREFUSED[\s\S]*这一路依赖本机 CDP proxy[\s\S]*未检测到浏览器 CDP proxy[\s\S]*npx skills add eze-is\/web-access -g/.test(e.message),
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
