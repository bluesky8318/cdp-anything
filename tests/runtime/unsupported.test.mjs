// unsupported.test.mjs — 本项目只走 CDP：打不开调试口的软件登记为不支持（patterns/registry.json 的 unsupported），
// 按名字对上就明确报错，不给「去 discover」的指引。HOME / CDPA_HOME 指到临时目录，web-access 用假目录放行（不碰真软件）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findUnsupported, unsupportedApps } from '../../scripts/registry.mjs';
import { resolveApp } from '../../scripts/resolve.mjs';

const ENTRY = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));

function envWithFakeWebAccess(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-unsupported-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'skills', 'web-access');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  return { ...process.env, HOME: home, CDPA_HOME: path.join(home, 'cfg'), CDPA_WEB_ACCESS_DIR: dir, CDPA_WEB_ACCESS_PROXY: 'http://127.0.0.1:9' };
}
function run(env, ...args) {
  const r = spawnSync(process.execPath, [ENTRY, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
}

const FAKE = [{
  name: '演示软件', slug: 'demo-blocked', bundle_id: 'com.example.blocked', tested_app_version: '1.0.0', checked: '2026-12-24', reason: '打包版拒绝调试参数',
}];

test('findUnsupported：slug / 中文名 / bundle id 全等才对上（不分大小写）；对不上返回 null', () => {
  assert.equal(findUnsupported('demo-blocked', { list: FAKE })?.slug, 'demo-blocked');
  assert.equal(findUnsupported('演示软件', { list: FAKE })?.slug, 'demo-blocked');
  assert.equal(findUnsupported('COM.Example.Blocked', { list: FAKE })?.slug, 'demo-blocked');
  assert.equal(findUnsupported('demo', { list: FAKE }), null); // 不做前缀 / 模糊匹配，免得误伤别的软件
  assert.equal(findUnsupported('', { list: FAKE }), null);
});

test('内置 registry 登记了小米互联服务：中文名与 bundle id 都能对上', () => {
  assert.ok(unsupportedApps().some((u) => u.slug === 'xiaomi-hyperconnect'));
  assert.equal(findUnsupported('小米互联服务')?.bundle_id, 'com.xiaomi.hyperConnect');
  assert.equal(findUnsupported('com.xiaomi.hyperconnect')?.slug, 'xiaomi-hyperconnect');
});

test('resolveApp：已登记为不支持的软件 → 报「不支持 CDP」并带原因，不提未注册 / discover；没登记的仍是未注册指引', async () => {
  await assert.rejects(
    resolveApp('demo-blocked', { entries: [], unsupported: FAKE, probe: async () => { throw new Error('不支持软件不该探活'); } }),
    (err) => {
      assert.match(err.message, /「演示软件」不支持 CDP/);
      assert.match(err.message, /实测 1\.0\.0，2026-12-24 核对：打包版拒绝调试参数/);
      assert.match(err.message, /只走 CDP/);
      assert.doesNotMatch(err.message, /未注册|discover/);
      return true;
    },
  );
  await assert.rejects(resolveApp('demo-unknown', { entries: [], unsupported: FAKE }), /未注册/);
});

test('CLI：use <不支持的软件> exit 1 并说明原因；apps 末尾列出已知不支持', (t) => {
  const env = envWithFakeWebAccess(t);
  const r = run(env, 'use', 'xiaomi-hyperconnect');
  assert.equal(r.code, 1);
  assert.match(r.out, /不支持 CDP/);
  assert.match(r.out, /Debugging switches are unavailable/);
  const apps = run(env, 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /已知不支持 CDP/);
  assert.match(apps.out, /小米互联服务（xiaomi-hyperconnect）/);
});
