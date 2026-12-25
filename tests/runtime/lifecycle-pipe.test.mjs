// lifecycle-pipe.test.mjs — transport: pipe 的 launch / detach 分支：依赖全部注入，不碰真实 app
// 真机行为（2026-12-23，Figma 126.13.7）记在 patterns/app_figma.md 与 references/lifecycle.md
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import net from 'node:net';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-lcpipe-'));
process.env.CDPA_HOME = HOME;
const L = await import('../../scripts/lifecycle.mjs');
const { CONFIG_DIR } = await import('../../scripts/paths.mjs');
const { validateAppPattern } = await import('../../scripts/validate.mjs');
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const BIN = path.join(HOME, 'Demo.app', 'Contents', 'MacOS', 'Demo');
fs.mkdirSync(path.dirname(BIN), { recursive: true });
fs.writeFileSync(BIN, '#!/bin/sh\n');
const MAIN = { type: 'page', title: 'Demo', url: 'file:///x/index.html' };
// 端口取一个当下空闲的，别写死（可能撞上内置 registry 或别的进程）
const freePort = async () => {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
};
const PORT = await freePort();
// resolveBinary 按宿主平台取候选（不认 launch 注入的 platform）：三个平台键指向同一个真实文件，用例在哪个宿主上都跑得通
const pattern = (extra = {}) => ({ name: 'demo', source: 'test', meta: { app: 'demo', port: PORT, default_target: 'Demo', binary: { darwin: [BIN], linux: [BIN], win: [BIN] }, transport: 'pipe', ...extra } });
const fakeChild = (pid) => Object.assign(new EventEmitter(), { pid, unref() {} });
const baseDeps = (spawnFn) => ({
  yes: true,
  platform: 'darwin', // pipe 只在 macOS / Linux 可用；win32 由下面的专门用例覆盖
  spawnFn,
  instances: () => [],
  terminate: async () => [],
  // launch 的在线探测带 timeoutMs 1500、waitReady 的不带：让前者失败（走启动分支）、后者成功
  probe: async (port, opts) => { if (opts?.timeoutMs === 1500) throw new Error('offline'); return { Browser: 'Chrome/156.0.0.0' }; },
  list: async () => [MAIN],
  gracefulQuit: () => ({ tried: false, ok: false, reason: 'test' }),
  versionOf: () => null,
});

test('daemonNode：不是 Electron 就用当前 node 可执行文件；是 Electron 就找 PATH 里的 node，找不到报错', () => {
  assert.equal(L.daemonNode({ execPath: '/usr/bin/node', electron: undefined }), '/usr/bin/node');
  assert.equal(L.daemonNode({ execPath: '/Applications/Dsh.app/Contents/MacOS/Dsh', electron: '40.0.0', run: () => ({ status: 0 }) }), 'node');
  assert.throws(() => L.daemonNode({ execPath: '/x', electron: '40.0.0', run: () => ({ status: 127 }) }), /PATH 里有一个 node/);
});

test('launch（pipe）：不传调试端口，而是 detached 拉起 pipedaemon.mjs --port … --app … --log <配置目录>/pipe-<app>.log -- <可执行文件>；会话带 transport=pipe、pid 是桥接进程', async () => {
  const calls = [];
  const daemon = fakeChild(4242);
  const s = await L.launch(pattern(), { ...baseDeps((cmd, args, opts) => { calls.push({ cmd, args, opts }); return daemon; }), env: { PATH: '/x', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x' } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, L.daemonNode());
  assert.equal(path.basename(calls[0].args[0]), 'pipedaemon.mjs');
  assert.deepEqual(calls[0].args.slice(1, 6), ['--port', String(PORT), '--app', 'demo', '--log']);
  assert.equal(calls[0].args[6], L.pipeLogPath('demo'));
  assert.equal(L.pipeLogPath('demo'), path.join(CONFIG_DIR, 'pipe-demo.log'));
  assert.deepEqual(calls[0].args.slice(7), ['--', BIN]);
  assert.equal(calls[0].opts.detached, true, '桥接自成进程组');
  assert.equal(calls[0].opts.env.ELECTRON_RUN_AS_NODE, undefined, '环境已净化');
  assert.equal(calls[0].opts.env.NODE_OPTIONS, undefined);
  assert.equal(calls[0].args.some((a) => a.startsWith('--remote-debugging-port')), false, '管道方式根本不开 TCP 调试端口');
  assert.equal(s.transport, 'pipe');
  assert.equal(s.via, 'pipe');
  assert.equal(s.pid, 4242);
  const saved = JSON.parse(fs.readFileSync(L.SESSION_FILE, 'utf8'));
  assert.equal(saved.transport, 'pipe');
});

test('launch（pipe）：桥接进程先退出 → waitReady 立即失败，错误里带管道专有的排查线索（⑤⑥）', async () => {
  const daemon = fakeChild(4243);
  fs.rmSync(L.SESSION_FILE, { force: true }); // 上一个用例留下的会话不算数
  const p = L.launch(pattern(), { ...baseDeps(() => daemon), probe: async () => { throw new Error('offline'); }, readyTimeoutMs: 5000 });
  await new Promise((r) => setTimeout(r, 50));
  daemon.emit('exit', 1, null);
  await assert.rejects(p, (e) => /没有就绪/.test(e.message) && /退出码 1/.test(e.message) && /pipedaemon\.mjs/.test(e.message) && /⑤/.test(e.message) && /⑥/.test(e.message) && /不要手杀桥接进程/.test(e.message));
  assert.equal(fs.existsSync(L.SESSION_FILE), false, '失败不写会话');
});

test('launch（pipe）：Windows 上动手前直接拒绝（不拉起桥接进程、不写会话）', async () => {
  const calls = [];
  fs.rmSync(L.SESSION_FILE, { force: true });
  await assert.rejects(
    () => L.launch(pattern(), { ...baseDeps((...a) => { calls.push(a); return fakeChild(1); }), platform: 'win32' }),
    /Windows 上不支持管道桥接[\s\S]*目前只支持 macOS \/ Linux/,
  );
  assert.equal(calls.length, 0);
  assert.equal(fs.existsSync(L.SESSION_FILE), false);
});

test('launch：pattern 没声明 transport 时照旧走 --remote-debugging-port（spawn 路径），会话没有 transport 字段', async () => {
  const calls = [];
  const child = fakeChild(777);
  const s = await L.launch(pattern({ transport: undefined }), { ...baseDeps((cmd, args, opts) => { calls.push({ cmd, args, opts }); return child; }), platform: 'linux' });
  assert.equal(calls[0].cmd, BIN);
  assert.deepEqual(calls[0].args, [`--remote-debugging-port=${PORT}`]);
  assert.equal(s.transport, undefined);
});

test('detach（pipe 会话）：纯解绑——桥接进程与 app 一概不动，会话补 endedAt 保留，事件留痕', async () => {
  const session = { mode: 'launch', port: 9361, app: 'demo', pid: 4242, binary: BIN, transport: 'pipe', via: 'pipe' };
  fs.writeFileSync(L.SESSION_FILE, JSON.stringify(session));
  const r = await L.detach(session);
  assert.deepEqual(r, { detached: true, app: 'demo', port: 9361, pid: 4242, endedAt: r.endedAt });
  const kept = JSON.parse(fs.readFileSync(L.SESSION_FILE, 'utf8'));
  assert.equal(kept.transport, 'pipe'); // 会话记录整体保留（含 transport）
  assert.equal(kept.endedAt != null, true);
  const row = L.readJournal({}).at(-1); // 同上，journal 里可能已有其它事件
  assert.equal(row.event, 'detach');
  assert.equal(row.app, 'demo');
});

test('validateAppPattern：transport 只认 pipe；attach_only / 浏览器型不该声明它', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-val-'));
  const file = path.join(dir, 'app_x.md');
  const text = (fm) => ['---', ...fm, '---', '', '## 检查点', '', '### 活着', '', '```check', 'name: alive', 'eval: 1', 'expect: 1', '```'].join('\n');
  const ok = ['app: x', 'port: 9361', 'verified_app_version: 1.0.0', 'updated: 2026-12-23', 'targets_topology: one', 'binary:', '  darwin:', '    - /Applications/X.app/Contents/MacOS/X', 'transport: pipe'];
  fs.writeFileSync(file, text(ok));
  assert.equal(validateAppPattern(file, { enforceName: false }).ok, true);
  fs.writeFileSync(file, text(ok.map((l) => (l === 'transport: pipe' ? 'transport: socket' : l))));
  assert.match(validateAppPattern(file, { enforceName: false }).errors.join('\n'), /transport 若声明必须是 pipe/);
  fs.writeFileSync(file, text([...ok, 'attach_only: true']));
  assert.match(validateAppPattern(file, { enforceName: false }).errors.join('\n'), /不该声明 transport: pipe/);
  fs.rmSync(dir, { recursive: true, force: true });
});
