// cli-doctor-guard.test.mjs — 回归（真软件冒烟发现）：doctor <A> 不得回退到属于 <B> 的会话（检查点语义不通用）；
// 没有会话时提示先 register / 连接；内置的 chrome 走 web-access 后端，既不碰别人的会话、也不碰本机真 proxy。
// 用子进程跑真实 CLI，配置目录与 proxy 地址都指到临时位置，不碰任何真实软件
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));
const execFileP = promisify(execFile);
// 非内置的名字：走「未注册 → 退回会话」那条分支，会话守卫才被覆盖到
const PATTERN = [
  '---',
  'app: testbrowser',
  'kind: browser',
  'backend: web-access',
  'attach_only: true',
  'inspect_url: about:blank',
  'data_dir:',
  '  darwin: ~/Library/Application Support/TestBrowser',
  'verified_app_version: 0.0.0-test',
  'updated: 2026-12-23',
  'targets_topology: |',
  '  测试用',
  '---',
  '',
  '```check',
  "eval: navigator.userAgent.length > 0",
  'expect: true',
  '```',
].join('\n');

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'patterns'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'patterns', 'app_testbrowser.md'), PATTERN);
  return dir;
}
// 假 proxy：health 可配；连接态下只服务 doctor 需要的 /targets、/new、/eval、/close
async function fakeProxy(t, health, evalValue = null) {
  const server = http.createServer((req, res) => {
    const send = (obj) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)); };
    const p = req.url.split('?')[0];
    if (p === '/health') return send(health);
    if (p === '/targets') return send([]);
    if (p === '/new') return send({ targetId: 'T1' });
    if (p === '/close') return send({ success: true });
    if (p === '/eval') {
      let body = '';
      req.on('data', (d) => { body += d; });
      return req.on('end', () => send({ value: evalValue !== null ? evalValue : (body.includes('Chrome/') ? true : 'about:blank') }));
    }
    return send({ error: '未知端点' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}
async function run(dir, proxy, ...args) {
  // 与真实机器隔离：假的 web-access 目录充当浏览器后端 provider（proxy 不在时的「下一步」才用得上）；proxy 地址指到假服务（或一个没人监听的端口）
  const waDir = path.join(dir, 'wa');
  fs.mkdirSync(path.join(waDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(waDir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  const env = { ...process.env, CDPA_HOME: dir, CDPA_WEB_ACCESS_DIR: waDir, CDPA_WEB_ACCESS_PROXY: proxy };
  // 必须异步：spawnSync 会卡住本进程的事件循环，同进程里的假 proxy 就永远应答不了
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [CLI, ...args], { env, timeout: 20000 });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
}
const DEAD = 'http://127.0.0.1:9'; // discard 端口，没人监听 → ECONNREFUSED

test('doctor testbrowser：当前会话属于别的 app → 拒绝，不把它的检查点跑到别人身上', async (t) => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ mode: 'attach', app: 'xiaodouya', backend: 'direct', port: 9223, pid: null, startedAt: 'x' }));
  const r = await run(dir, DEAD, 'doctor', 'testbrowser');
  assert.equal(r.code, 1);
  assert.match(r.out, /当前会话是「xiaodouya」，不是「testbrowser」/);
  assert.doesNotMatch(r.out, /passed/);
});

test('doctor testbrowser：没有会话、未注册 → 指向 cdpa register，不建任何连接', async (t) => {
  const r = await run(home(t), DEAD, 'doctor', 'testbrowser');
  assert.equal(r.code, 1);
  assert.match(r.out, /没有「testbrowser」的连接可检查/);
  assert.match(r.out, /cdpa\.mjs register testbrowser/);
});

test('内置 chrome：当前会话属于别的 app → 不回退到会话，改走 web-access 后端；proxy 没连上就明确失败', async (t) => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ mode: 'attach', app: 'xiaodouya', backend: 'direct', port: 9223, pid: null, startedAt: 'x' }));
  const proxy = await fakeProxy(t, { status: 'ok', connected: false, connectionState: 'disconnected' });
  const r = await run(dir, proxy, 'doctor', 'chrome');
  assert.equal(r.code, 1);
  assert.match(r.out, /未连接浏览器[\s\S]*cdpa\.mjs register chrome/);
  assert.doesNotMatch(r.out, /后端 direct/);
  assert.doesNotMatch(r.out, /passed/);
});

test('内置 chrome：proxy 已连接 → 检查点经 web-access 在临时 tab 上执行，全绿', async (t) => {
  const dir = home(t);
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ mode: 'attach', app: 'xiaodouya', backend: 'direct', port: 9223, pid: null, startedAt: 'x' }));
  const proxy = await fakeProxy(t, { status: 'ok', connected: true, connectionState: 'connected', browser: { label: 'Chrome' } });
  const r = await run(dir, proxy, 'doctor', 'chrome');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /后端 web-access[\s\S]*临时 about:blank tab/);
  assert.match(r.out, /2\/2 passed/);
  assert.doesNotMatch(r.out, /后端 direct/);
});

test('doctor chrome --json：报告整份以 JSON 打到 stdout（回归：曾经什么都不打印），检查点带 pattern 里的名字', async (t) => {
  const proxy = await fakeProxy(t, { status: 'ok', connected: true, connectionState: 'connected', browser: { label: 'Chrome' } });
  const r = await run(home(t), proxy, 'doctor', 'chrome', '--json');
  assert.equal(r.code, 0, r.out);
  const report = JSON.parse(r.out);
  assert.equal(report.app, 'chrome');
  assert.equal(report.backend, 'web-access');
  assert.equal(report.allGreen, true);
  assert.ok(report.total >= 2);
  assert.equal(report.passed, report.total);
  for (const c of report.results) assert.ok(!/^check-\d+$/.test(c.name), `检查点不该叫 check-N：${c.name}`);
  assert.doesNotMatch(r.out, /passed ✅/);
});

test('doctor chrome --json：有检查点不过 → allGreen false 且退出码 1（--json 不稀释失败）', async (t) => {
  const proxy = await fakeProxy(t, { status: 'ok', connected: true, connectionState: 'connected', browser: { label: 'Chrome' } }, false);
  const r = await run(home(t), proxy, 'doctor', 'chrome', '--json');
  assert.equal(r.code, 1, r.out);
  const report = JSON.parse(r.out);
  assert.equal(report.allGreen, false);
  assert.equal(report.passed, 0);
  assert.ok(report.results.every((c) => c.pass === false && c.actual === false));
});
