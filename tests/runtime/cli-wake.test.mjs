import { fileURLToPath } from "node:url";
// cli-wake.test.mjs — CLI 动词 wake（真实子进程 + 假 CDP 服务端，不碰任何真实软件）：
// 先发焦点模拟与 lifecycle active、再轮询 --wait-until；超时 exit 1 并报出最后一次取值；-o 在同一会话截图；
// target 不回应时到上限就退出，不把进程挂死；命令结束进程立刻退出（不被没清的计时器拖住）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fakeCdpServer, NO_REPLY } from './fixtures/fake-cdp-server.mjs';

const execFileP = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));
const PAGE = { id: 'A', type: 'page', title: 'Fake Page', url: 'http://fake.local/' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='; // 1×1 PNG

// 与真实机器隔离：假的 web-access 目录满足强依赖检查（本用例不走 web-access 后端），配置目录指到临时位置
function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-wake-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const waDir = path.join(dir, 'wa');
  fs.mkdirSync(path.join(waDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(waDir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  return { ...process.env, CDPA_HOME: dir, CDPA_WEB_ACCESS_DIR: waDir };
}

async function run(env, ...args) {
  const t0 = Date.now();
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [CLI, ...args], { env, timeout: 20000 });
    return { code: 0, out: stdout + stderr, ms: Date.now() - t0 };
  } catch (e) {
    return { code: e.code ?? 1, out: (e.stdout ?? '') + (e.stderr ?? ''), ms: Date.now() - t0 };
  }
}

test('wake：先发焦点模拟 + lifecycle active，再轮询条件；满足后 exit 0，-o 在同一会话截图', async (t) => {
  const env = home(t);
  let polls = 0;
  const srv = await fakeCdpServer({
    targets: [PAGE],
    evalResult: (expr) => (expr === 'window.ready' ? (polls += 1) >= 3 : false),
    handlers: { 'Page.captureScreenshot': () => ({ data: PNG }) },
  });
  t.after(() => srv.close());
  const shot = path.join(env.CDPA_HOME, 'shot.png');
  const r = await run(env, 'wake', '--wait-until', 'window.ready', '--timeout', '5000', '-o', shot, '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ 页面已按可见、聚焦运行，条件满足（\d+ ms）/);
  assert.match(r.out, /✓ 截图已存：/);
  assert.ok(fs.existsSync(shot) && fs.statSync(shot).size > 0, '截图文件要真写出来');
  assert.deepEqual(srv.calls.slice(0, 2), ['Emulation.setFocusEmulationEnabled', 'Page.setWebLifecycleState']);
  assert.equal(srv.calls.filter((m) => m === 'Runtime.evaluate').length, 3, '每 250ms 轮询一次，第三次才满足');
  assert.equal(srv.calls.at(-1), 'Page.captureScreenshot', '截图在同一会话里（不再建新连接）');
  assert.ok(r.ms < 8000, `命令结束进程就该退出（实测 ${r.ms}ms）——不能被没清的计时器拖住`);
});

test('wake：条件超时 → exit 1，报出超时时间与最后一次取值，进程不挂', async (t) => {
  const env = home(t);
  const srv = await fakeCdpServer({ targets: [PAGE], evalResult: () => false });
  t.after(() => srv.close());
  const r = await run(env, 'wake', '--wait-until', 'never', '--timeout', '600', '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /✗ 页面已按可见、聚焦运行 \d+ ms，但条件在 600 ms 内没有满足：never（最后一次取值 false）/);
  assert.ok(r.ms < 4000, `超时后进程应立刻退出（实测 ${r.ms}ms）`);
});

test('wake：条件表达式抛错 → 记进「最后一次取值」，超时 exit 1', async (t) => {
  const env = home(t);
  const srv = await fakeCdpServer({
    targets: [PAGE],
    handlers: {
      'Runtime.evaluate': (p) => (/boom/.test(p.expression) ? { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: boom is not defined\n    at <anonymous>:1:1' } } } : undefined),
    },
  });
  t.after(() => srv.close());
  const r = await run(env, 'wake', '--wait-until', 'boom.nope', '--timeout', '500', '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /最后一次取值 求值出错：eval 异常：ReferenceError: boom is not defined/);
});

test('wake：不带 --wait-until → 两个开关发完就成功；--hold 决定保持多久', async (t) => {
  const env = home(t);
  const srv = await fakeCdpServer({ targets: [PAGE] });
  t.after(() => srv.close());
  const r = await run(env, 'wake', '--hold', '400', '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /✓ 页面已按可见、聚焦运行（0 ms）/);
  assert.ok(r.ms >= 350 && r.ms < 3000, `应保持约 400ms（实测 ${r.ms}ms）`);
  assert.equal(srv.calls.includes('Runtime.evaluate'), false);
});

test('wake：target 连开关都不回应 → 5 秒上限后 exit 1，不把进程挂死', async (t) => {
  const env = home(t);
  const srv = await fakeCdpServer({ targets: [PAGE], handlers: { 'Emulation.setFocusEmulationEnabled': () => NO_REPLY } });
  t.after(() => srv.close());
  const r = await run(env, 'wake', '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Emulation\.setFocusEmulationEnabled 5 秒没有回包/);
  assert.ok(r.ms < 9000, `应在上限后立刻退出（实测 ${r.ms}ms）`);
});

test('wake：参数不合法 → 报错 exit 1，不连 target', async (t) => {
  const env = home(t);
  const srv = await fakeCdpServer({ targets: [PAGE] });
  t.after(() => srv.close());
  const r = await run(env, 'wake', '--timeout', 'abc', '--target', 'A', '--port', String(srv.port));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /--timeout 必须是非负的毫秒数/);
  assert.equal(srv.calls.length, 0);
});
