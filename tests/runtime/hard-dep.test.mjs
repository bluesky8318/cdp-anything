// hard-dep.test.mjs — web-access 是强依赖：未安装时命令入口停下并给出安装指引（help / version 除外）
// 用子进程跑真实脚本，HOME 指到临时目录，与真实机器上装没装 web-access 无关
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { missingWebAccessMessage, WEB_ACCESS_INSTALL } from '../../scripts/browser.mjs';

const ENTRY = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));
const CHECK = fileURLToPath(new URL('../../scripts/check-deps.mjs', import.meta.url));

function tmpHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-dep-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// 没有 web-access 的干净环境：HOME 指到空目录、显式变量清空
function envWithout(home, extra = {}) {
  return { ...process.env, HOME: home, CDPA_HOME: path.join(home, 'cfg'), CDPA_WEB_ACCESS_DIR: '', ...extra };
}
function run(script, env, ...args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
}
function installFake(home) {
  const dir = path.join(home, 'skills', 'web-access');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  return dir;
}

test('强依赖：安装指引写明强依赖、安装命令与 CDPA_WEB_ACCESS_DIR', () => {
  const m = missingWebAccessMessage();
  assert.match(m, /强依赖/);
  assert.ok(m.includes(WEB_ACCESS_INSTALL));
  assert.match(m, /CDPA_WEB_ACCESS_DIR/);
});

test('强依赖：未安装时业务命令 exit 2 并提示安装，命令本身不执行', (t) => {
  const home = tmpHome(t);
  const r = run(ENTRY, envWithout(home), 'apps');
  assert.equal(r.code, 2);
  assert.match(r.out, /未检测到 web-access/);
  assert.match(r.out, /npx skills add eze-is\/web-access -g/);
  assert.doesNotMatch(r.out, /注册表为空/);
});

test('强依赖：未安装时 help / version 仍可用', (t) => {
  const home = tmpHome(t);
  assert.equal(run(ENTRY, envWithout(home), 'help').code, 0);
  assert.equal(run(ENTRY, envWithout(home), 'version').code, 0);
});

test('强依赖：未安装时 check-deps exit 2 并给出同一段指引', (t) => {
  const home = tmpHome(t);
  const r = run(CHECK, envWithout(home));
  assert.equal(r.code, 2);
  assert.match(r.out, /未检测到 web-access/);
});

test('强依赖：已安装（CDPA_WEB_ACCESS_DIR 指向含 scripts/check-deps.mjs 的目录）时 check-deps 与命令都放行', (t) => {
  const home = tmpHome(t);
  const dir = installFake(home);
  const ok = run(CHECK, envWithout(home, { CDPA_WEB_ACCESS_DIR: dir }));
  assert.equal(ok.code, 0);
  assert.match(ok.out, /强依赖/);
  // chrome 已内置，注册表不再为空；proxy 指到没人监听的端口 → 状态列显示「proxy 未运行」，不碰本机真 proxy
  const apps = run(ENTRY, envWithout(home, { CDPA_WEB_ACCESS_DIR: dir, CDPA_WEB_ACCESS_PROXY: 'http://127.0.0.1:9' }), 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /chrome[\s\S]*后端 web-access[\s\S]*proxy 未运行/);
  assert.doesNotMatch(apps.out, /注册表为空/);
});
