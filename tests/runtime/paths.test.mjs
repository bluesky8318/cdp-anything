// paths.mjs — 配置目录单一真源的回归：默认目录名与 CDPA_HOME 覆盖。用子进程加载，避免模块级常量被进程内缓存
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const MODULE = new URL('../../scripts/paths.mjs', import.meta.url).href;

function load(extra = {}) {
  const env = { ...process.env };
  delete env.CDPA_HOME;
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, ['-e', `import(${JSON.stringify(MODULE)}).then(m => console.log(JSON.stringify(m)))`], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('未设置 CDPA_HOME 时，配置目录是 ~/.cdp-anything，派生路径都在其下', () => {
  const p = load();
  const dir = path.join(os.homedir(), '.cdp-anything');
  assert.equal(p.CONFIG_DIR, dir);
  assert.equal(p.PATTERNS_DIR, path.join(dir, 'patterns'));
  assert.equal(p.REGISTRY_FILE, path.join(dir, 'registry.json'));
  assert.equal(p.SESSION_FILE, path.join(dir, 'session.json'));
  assert.equal(p.DISCOVER_DIR, path.join(dir, 'discover'));
});

test('CDPA_HOME 整体覆盖配置目录（空串视为未设置）', () => {
  const p = load({ CDPA_HOME: '/tmp/cdpa-home-x' });
  assert.equal(p.CONFIG_DIR, '/tmp/cdpa-home-x');
  assert.equal(p.SESSION_FILE, path.join('/tmp/cdpa-home-x', 'session.json'));
  assert.equal(p.PATTERNS_DIR, path.join('/tmp/cdpa-home-x', 'patterns'));
  assert.equal(load({ CDPA_HOME: '' }).CONFIG_DIR, path.join(os.homedir(), '.cdp-anything'));
});
