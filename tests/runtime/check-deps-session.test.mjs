// check-deps-session.test.mjs — check-deps 的会话显示：没有会话 / 活动会话 / detach 后的留档（带 endedAt，不是活动会话）
// 用子进程跑真实脚本：HOME 指到临时目录并放一个假的 web-access 目录（先过硬依赖检查），CDPA_HOME 指到临时配置目录，不碰真实配置
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CHECK = fileURLToPath(new URL('../../scripts/check-deps.mjs', import.meta.url));

function runCheckDeps(t, session) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-deps-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const waDir = path.join(home, 'skills', 'web-access');
  fs.mkdirSync(path.join(waDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(waDir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  const cfg = path.join(home, 'cfg');
  fs.mkdirSync(cfg, { recursive: true });
  if (session) fs.writeFileSync(path.join(cfg, 'session.json'), JSON.stringify(session));
  const env = { ...process.env, HOME: home, CDPA_HOME: cfg, CDPA_WEB_ACCESS_DIR: waDir };
  const r = spawnSync(process.execPath, [CHECK], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout };
}

test('check-deps：没有会话 → 提示先 use / attach / launch，exit 0', (t) => {
  const r = runCheckDeps(t, null);
  assert.equal(r.code, 0);
  assert.match(r.out, /当前无活动会话——需要时先 cdpa\.mjs use <app>/);
  assert.doesNotMatch(r.out, /活动会话：/);
});

test('check-deps：活动会话 → 模式、端口、app 与后端；旧记录没有 backend 字段时按端口推断为 direct', (t) => {
  const withBackend = runCheckDeps(t, { mode: 'attach', port: 9333, app: 'doubao', backend: 'direct', startedAt: '2026-12-25T10:00:00.000Z' });
  assert.equal(withBackend.code, 0);
  assert.match(withBackend.out, /活动会话：attach @ 端口 9333（app: doubao，后端 direct）/);
  const legacy = runCheckDeps(t, { mode: 'launch', port: 9334, app: 'workbuddy' });
  assert.equal(legacy.code, 0);
  assert.match(legacy.out, /活动会话：launch @ 端口 9334（app: workbuddy，后端 direct）/);
});

test('check-deps：detach 后的留档（endedAt）不是活动会话，也不再打印「后端 undefined」', (t) => {
  const r = runCheckDeps(t, { mode: 'attach', port: 9333, app: 'doubao', startedAt: '2026-12-25T10:00:00.000Z', endedAt: '2026-12-25T10:05:00.000Z' });
  assert.equal(r.code, 0);
  assert.doesNotMatch(r.out, /活动会话：/);
  assert.doesNotMatch(r.out, /后端 undefined/);
  assert.match(r.out, /当前无活动会话（上一轮「doubao」已于 2026-12-25T10:05:00\.000Z 解绑/);
});
