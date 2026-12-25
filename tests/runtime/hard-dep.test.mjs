// browser-dep.test.mjs — 浏览器后端不再是全局强依赖：桌面 app 直连无需任何 proxy；浏览器后端由 pp-ai-cli 或 web-access 提供
// 用子进程跑真实脚本，HOME 指到临时目录，与真实机器上装没装 pp-ai-cli / web-access 无关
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
// 干净环境：HOME 指到空目录、显式变量清空、PATH 清空（避免找到本机真实 pp-ai-cli）
function envClean(home, extra = {}) {
  return { ...process.env, HOME: home, USERPROFILE: home, PATH: '', CDPA_HOME: path.join(home, 'cfg'), CDPA_WEB_ACCESS_DIR: '', CDPA_PP_AI_CLI: '', CDPA_WEB_ACCESS_PROXY: 'http://127.0.0.1:9', ...extra };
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
function installFakePpCli(home) {
  const bin = path.join(home, 'pp-ai-cli');
  fs.writeFileSync(bin, '// fake pp-ai-cli\n');
  return bin;
}

test('后端缺失指引：写明 pp-ai-cli 与 web-access 两条出路和环境变量', () => {
  const m = missingWebAccessMessage();
  assert.match(m, /pp-ai-cli/);
  assert.ok(m.includes(WEB_ACCESS_INSTALL));
  assert.match(m, /CDPA_WEB_ACCESS_DIR/);
  assert.match(m, /CDPA_PP_AI_CLI/);
});

test('无后端不阻断：apps 与 check-deps 正常 exit 0，桌面 app 直连可用', (t) => {
  const home = tmpHome(t);
  const env = envClean(home);
  const apps = run(ENTRY, env, 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /chrome[\s\S]*后端 web-access[\s\S]*proxy 未运行/);
  assert.doesNotMatch(apps.out, /注册表为空/);
  const check = run(CHECK, env);
  assert.equal(check.code, 0);
  assert.match(check.out, /浏览器后端：未检测到/);
});

test('浏览器后端缺 proxy 时才报错并给出安装指引（fail loudly 收敛到浏览器后端）', (t) => {
  const home = tmpHome(t);
  const r = run(ENTRY, envClean(home), 'use', 'chrome');
  assert.equal(r.code, 1);
  assert.match(r.out, /pp-ai-cli[\s\S]*web-access/);
});

test('help / version 仍可用', (t) => {
  const home = tmpHome(t);
  assert.equal(run(ENTRY, envClean(home), 'help').code, 0);
  assert.equal(run(ENTRY, envClean(home), 'version').code, 0);
});

test('pp-ai-cli 或 web-access 任一存在即识别为浏览器后端', (t) => {
  const home = tmpHome(t);
  const pp = installFakePpCli(home);
  const ppRes = run(CHECK, envClean(home, { CDPA_PP_AI_CLI: pp }));
  assert.equal(ppRes.code, 0);
  assert.match(ppRes.out, /浏览器后端：pp-ai-cli/);

  const wa = installFake(home);
  const waRes = run(CHECK, envClean(home, { CDPA_WEB_ACCESS_DIR: wa }));
  assert.equal(waRes.code, 0);
  assert.match(waRes.out, /浏览器后端：web-access/);

  const apps = run(ENTRY, envClean(home, { CDPA_WEB_ACCESS_DIR: wa }), 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /chrome[\s\S]*后端 web-access[\s\S]*proxy 未运行/);
});
