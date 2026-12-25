import { fileURLToPath } from "node:url";
// default-target.test.mjs — 回归：pattern 的 default_target 决定省略 --target 时落在哪个窗口（多窗口 app 防落错）
// 用假的 /json/list 模拟小豆芽的两个 page（粘贴板在前、主窗口在后）：没有 default_target 时会落到第一个 page = 粘贴板
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));

const CLIP = { id: 'CLIP', type: 'page', title: '粘贴板', url: 'file:///x/render/clipboard.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/clip' };
const MAIN = { id: 'MAIN', type: 'page', title: '小豆芽', url: 'file:///x/render/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:1/main' };

async function fakeCdp(t, pages) {
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/json/version') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ Browser: 'Chrome/138.0.0.0', 'User-Agent': 'Mozilla/5.0', webSocketDebuggerUrl: 'ws://127.0.0.1:1/v' }));
    }
    if (p === '/json/list') {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify(pages));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return server.address().port;
}

// 每个用例一个独立 CDPA_HOME（会话写在里面，后续命令要读到同一份）
function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-dt-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // 与真实机器隔离：假的 web-access 目录满足强依赖检查（本用例不走 web-access 后端）
  const waDir = path.join(dir, 'wa');
  fs.mkdirSync(path.join(waDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(waDir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  return { ...process.env, CDPA_HOME: dir, CDPA_WEB_ACCESS_DIR: waDir };
}

async function run(env, ...args) {
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [CLI, ...args], { env, timeout: 20000 });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
}

test('targets：会话带 --app xiaodouya → ★ 落在 pattern 的 default_target「小豆芽」，不是第一个 page「粘贴板」', async (t) => {
  const env = home(t);
  const port = await fakeCdp(t, [CLIP, MAIN]);
  const a = await run(env, 'attach', String(port), '--app', 'xiaodouya');
  assert.equal(a.code, 0, a.out);
  const r = await run(env, 'targets');
  assert.equal(r.code, 0, r.out);
  const lines = r.out.split('\n');
  const main = lines.find((l) => l.includes('小豆芽'));
  const clip = lines.find((l) => l.includes('粘贴板'));
  assert.ok(main && main.includes('★'), r.out);
  assert.ok(clip && !clip.includes('★'), r.out);
  assert.match(r.out, /default_target「小豆芽」/);
});

test('eval（省略 --target）：默认窗口不在列表里 → 报「找不到 target：小豆芽」exit 1，不会落到别的窗口', async (t) => {
  const env = home(t);
  const port = await fakeCdp(t, [CLIP]); // 主窗口已关，只剩粘贴板
  const a = await run(env, 'attach', String(port), '--app', 'xiaodouya');
  assert.equal(a.code, 0, a.out);
  const r = await run(env, 'eval', '1');
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /找不到 target：小豆芽/);
  const t2 = await run(env, 'targets');
  assert.equal(t2.code, 0, t2.out);
  assert.doesNotMatch(t2.out, /★/);
  assert.match(t2.out, /可能已关闭/);
});

test('targets：会话不带 app（裸端口 attach）→ 保持旧行为，★ 在第一个 page', async (t) => {
  const env = home(t);
  const port = await fakeCdp(t, [CLIP, MAIN]);
  const a = await run(env, 'attach', String(port));
  assert.equal(a.code, 0, a.out);
  const r = await run(env, 'targets');
  assert.equal(r.code, 0, r.out);
  const lines = r.out.split('\n');
  assert.ok(lines.find((l) => l.includes('粘贴板')).includes('★'), r.out);
  assert.ok(!lines.find((l) => l.includes('小豆芽')).includes('★'), r.out);
});
