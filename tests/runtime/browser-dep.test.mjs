// browser-dep.test.mjs — 浏览器后端的依赖边界：桌面 app 直连不需要任何 proxy；浏览器型命令在「一个 provider 都没有」（web-access / pp-ai-cli 都不在）时
// exit 2 并给出安装指引（help / version 除外）。用子进程跑真实脚本：两个家目录变量都指到临时目录、PATH 清空，与真实机器上装没装无关
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CDPA_PP_AI_CLI_DIRS, CDPA_WEB_ACCESS_DIRS, WEB_ACCESS_INSTALL, missingBrowserBackendMessage } from '../../scripts/browser.mjs';

const ENTRY = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));
const CHECK = fileURLToPath(new URL('../../scripts/check-deps.mjs', import.meta.url));

function tmpHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-dep-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// 干净环境：HOME 与 USERPROFILE（Windows 的 os.homedir() 看它）都指到空目录、PATH 清空、显式变量清空、proxy 指到没人监听的端口
function envClean(home, extra = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  return { ...base, HOME: home, USERPROFILE: home, PATH: '', CDPA_HOME: path.join(home, 'cfg'), CDPA_WEB_ACCESS_DIR: '', CDPA_PP_AI_CLI: '', CDPA_WEB_ACCESS_PROXY: 'http://127.0.0.1:9', ...extra };
}
function run(script, env, ...args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
  return { code: r.status, out: r.stdout + r.stderr };
}
function installFakeWebAccess(home) {
  const dir = path.join(home, 'skills', 'web-access');
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  return dir;
}
function installFakePpAiCli(home) {
  const file = path.join(home, 'bin', 'pp-ai-cli');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '// fake pp-ai-cli\n');
  return file;
}

test('指引文案：写明只影响浏览器型、两种 provider 各自的安装办法、两个环境变量', () => {
  const m = missingBrowserBackendMessage();
  assert.match(m, /未检测到浏览器 CDP proxy/);
  assert.match(m, /桌面 app[\s\S]*不受影响/);
  assert.ok(m.includes(WEB_ACCESS_INSTALL));
  assert.match(m, /CDPA_WEB_ACCESS_DIR/);
  assert.match(m, /CDPA_PP_AI_CLI/);
  assert.match(m, /pp-ai-cli/);
  assert.doesNotMatch(m, /强依赖/);
  assert.match(CDPA_WEB_ACCESS_DIRS, /CDPA_WEB_ACCESS_DIR/);
  assert.match(CDPA_PP_AI_CLI_DIRS, /CDPA_PP_AI_CLI/);
});

test('没有 provider：桌面 app 的命令照常，exit 0 / 1 都有，绝不是 2', (t) => {
  const home = tmpHome(t);
  const list = run(ENTRY, envClean(home), 'pattern', 'list');
  assert.equal(list.code, 0);
  assert.match(list.out, /doubao/);
  // 直连后端离线 = 普通失败（exit 1）。开发机上这个 app 若恰好在线会 exit 0，也只要求「不是 2、不是缺依赖的文案」
  const probe = run(ENTRY, envClean(home), 'targets', '--app', 'doubao');
  assert.notEqual(probe.code, 2);
  assert.doesNotMatch(probe.out, /未检测到浏览器 CDP proxy/);
  if (probe.code !== 0) assert.match(probe.out, /「doubao」(离线|未安装)/);
});

test('没有 provider：apps 照常列出（exit 0），浏览器型一行直说本机一个 provider 都没有', (t) => {
  const home = tmpHome(t);
  const apps = run(ENTRY, envClean(home), 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /chrome[\s\S]*后端 web-access[\s\S]*proxy 未运行[\s\S]*本机一个都没有（web-access 或 pp-ai-cli）[\s\S]*桌面 app 的命令不受影响/);
  assert.match(apps.out, /doubao/);
});

test('没有 provider：浏览器型的命令 exit 2 并打印安装指引，命令本身不执行', (t) => {
  const home = tmpHome(t);
  for (const args of [['use', 'chrome'], ['targets', '--app', 'chrome'], ['eval', '1+1', '--app', 'chrome']]) {
    const r = run(ENTRY, envClean(home), ...args);
    assert.equal(r.code, 2, args.join(' ') + '\n' + r.out);
    assert.match(r.out, /未检测到浏览器 CDP proxy[\s\S]*pp-ai-cli[\s\S]*npx skills add eze-is\/web-access -g[\s\S]*CDPA_WEB_ACCESS_DIR[\s\S]*CDPA_PP_AI_CLI/);
  }
});

test('没有 provider：help / version 照常；check-deps exit 0 并写明「未检测到」（附同一段指引）', (t) => {
  const home = tmpHome(t);
  assert.equal(run(ENTRY, envClean(home), 'help').code, 0);
  assert.equal(run(ENTRY, envClean(home), 'version').code, 0);
  const c = run(CHECK, envClean(home));
  assert.equal(c.code, 0);
  assert.match(c.out, /浏览器后端：未检测到[\s\S]*桌面 app[\s\S]*npx skills add eze-is\/web-access -g/);
  assert.doesNotMatch(c.out, /强依赖/);
});

test('有 web-access（CDPA_WEB_ACCESS_DIR 指向含 scripts/check-deps.mjs 的目录）：provider = web-access，下一步指向它的 check-deps', (t) => {
  const home = tmpHome(t);
  const dir = installFakeWebAccess(home);
  const c = run(CHECK, envClean(home, { CDPA_WEB_ACCESS_DIR: dir }));
  assert.equal(c.code, 0);
  assert.match(c.out, /浏览器后端：web-access（[\s\S]*拉起：node .*check-deps\.mjs/);
  const apps = run(ENTRY, envClean(home, { CDPA_WEB_ACCESS_DIR: dir }), 'apps');
  assert.equal(apps.code, 0);
  assert.match(apps.out, /chrome[\s\S]*后端 web-access[\s\S]*proxy 未运行[\s\S]*本机 provider：web-access[\s\S]*先运行 node .*check-deps\.mjs/);
  // 有 provider：proxy 不在是普通的 exit 1（下一步是拉起命令），不再是缺依赖的 exit 2
  const use = run(ENTRY, envClean(home, { CDPA_WEB_ACCESS_DIR: dir }), 'use', 'chrome');
  assert.equal(use.code, 1);
  assert.match(use.out, /下一步：运行 node .*check-deps\.mjs/);
});

test('有 pp-ai-cli（CDPA_PP_AI_CLI 指向可执行文件）：优先于 web-access，下一步指向 pp-ai-cli web ensure', (t) => {
  const home = tmpHome(t);
  const wa = installFakeWebAccess(home);
  const cli = installFakePpAiCli(home);
  const c = run(CHECK, envClean(home, { CDPA_WEB_ACCESS_DIR: wa, CDPA_PP_AI_CLI: cli }));
  assert.equal(c.code, 0);
  assert.match(c.out, /浏览器后端：pp-ai-cli（[\s\S]*拉起：pp-ai-cli web ensure/);
  const apps = run(ENTRY, envClean(home, { CDPA_WEB_ACCESS_DIR: wa, CDPA_PP_AI_CLI: cli }), 'apps');
  assert.match(apps.out, /本机 provider：pp-ai-cli[\s\S]*先运行 pp-ai-cli web ensure/);
  const use = run(ENTRY, envClean(home, { CDPA_WEB_ACCESS_DIR: wa, CDPA_PP_AI_CLI: cli }), 'use', 'chrome');
  assert.equal(use.code, 1);
  assert.match(use.out, /下一步：运行 pp-ai-cli web ensure/);
});
