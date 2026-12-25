// lifecycle.test.mjs — launch / detach / 进程探测的回归：依赖全部注入（假 lsof、假 spawn、假 CDP），不碰真实 app
// 真机行为（2026-12-23，小米云服务 3.0.2 / WorkBuddy 5.13.2 / 豆包 2.40.20 等）记在 patterns/ 与 references/lifecycle.md；
// 这里锁的是分支与副作用：环境净化、按可执行文件找进程、不强杀、确认之前不动进程、open 与 spawn 两条启动路径、端口顺延回写、页面就绪等待
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { EventEmitter } from 'node:events';

// paths.mjs 在 import 时读 CDPA_HOME：先设好再动态 import，会话与注册表都落在临时目录里
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-lc-'));
process.env.CDPA_HOME = HOME;
const L = await import('../../scripts/lifecycle.mjs');
const { probeVersion } = await import('../../scripts/cdp.mjs');
const { isPortTaken, reservedPorts } = await import('../../scripts/registry.mjs');
const { SESSION_FILE, REGISTRY_FILE } = await import('../../scripts/paths.mjs');
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

// 假的 app：可执行文件必须真实存在（resolveBinary 只认「存在且是文件」）；两个平台都放进 .app 里，才能测 darwin 的 open 路径
const BUNDLE = path.join(HOME, 'Demo.app');
const BIN_MAC = path.join(BUNDLE, 'Contents', 'MacOS', 'Demo');
const BIN_LINUX = path.join(BUNDLE, 'Contents', 'MacOS', 'demo');
const BIN_WIN = path.join(BUNDLE, 'Contents', 'MacOS', 'demo.exe'); // 也要在 .app 里：注入 darwin 平台的用例要走 open 路径（bundleOf 按 .app 段找）
for (const f of [BIN_MAC, BIN_LINUX, BIN_WIN]) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '#!/bin/sh\n');
}
const BIN = process.platform === 'darwin' ? BIN_MAC : process.platform === 'win32' ? BIN_WIN : BIN_LINUX;
const MAIN = { type: 'page', title: 'Demo', url: 'file:///x/renderer/index.html' };
const makePattern = (port, extra = {}) => ({ name: 'demo', source: 'test', meta: { app: 'demo', port, default_target: 'Demo', binary: { darwin: [BIN_MAC], linux: [BIN_LINUX], win: [BIN_WIN] }, ...extra } });
const fakeChild = (pid) => Object.assign(new EventEmitter(), { pid, unref() {} });
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// 端口段里一个当前没人用、也没被任何注册条目预留的端口
async function freeRangePort() {
  const reserved = reservedPorts();
  for (let p = 9370; p <= 9399; p++) {
    if (reserved.has(p)) continue;
    if (!(await isPortTaken(p))) return p; // eslint-disable-line no-await-in-loop
  }
  throw new Error('9370-9399 没有空闲端口');
}

async function listenOn(port, t) {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(port, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
}

// 假的 /json/version：让「注册端口已在线」的分支走真实的 probeVersion
async function fakeCdp(t) {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ Browser: 'Chrome/138.0.0.0', webSocketDebuggerUrl: 'ws://127.0.0.1:1/v' }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  return server.address().port;
}

// launch 的依赖全走假件；calls 记录每一次副作用，log 记录先后顺序（detach 没有进程副作用，用例会断言 log 为空）
function harness(overrides = {}) {
  L.clearSession();
  const state = { running: [111, 222] };
  const calls = { spawn: [], terminate: [], confirm: 0, log: [] };
  const deps = {
    env: { PATH: '/usr/bin:/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x' },
    confirmFn: async () => { calls.confirm++; calls.log.push('confirm'); return true; },
    spawnFn: (cmd, args, opts) => { calls.spawn.push({ cmd, args, opts }); calls.log.push('spawn'); return fakeChild(4242); },
    instances: () => state.running.slice(),
    terminate: async (name, pids) => { calls.terminate.push({ name, pids }); calls.log.push('terminate'); state.running = []; return []; },
    // 端口在「启动之后」才通：启动前一律不通（与真机一致——单实例锁的 app 端口不会提前开）
    probe: async () => { if (!calls.log.includes('spawn')) throw new Error('端口不通'); return { Browser: 'Chrome/1.0.0.0' }; },
    list: async () => [MAIN],
    readyTimeoutMs: 300,
    targetTimeoutMs: 300,
    cdpClose: async () => false,
    gracefulQuit: () => ({ tried: false, ok: false }), // 假件里不去读 Info.plist、不发 Apple Event
    relaunchWaitMs: 0, // 假件里不等真实进程出现（按一次 instances() 的结果定）
    versionOf: () => null, // 假件里不去读 Info.plist
    ...overrides,
  };
  return { state, calls, deps };
}

test('launchEnv 去掉 ELECTRON_RUN_AS_NODE / NODE_OPTIONS，其余保留，不改原对象', () => {
  const base = { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--require x', HOME: '/Users/t' };
  assert.deepEqual(L.launchEnv(base), { PATH: '/usr/bin', HOME: '/Users/t' });
  assert.equal(base.ELECTRON_RUN_AS_NODE, '1');
});

test('findRunningInstances 只认可执行文件路径完全相等的进程（lsof txt 项）并升序；lsof 失败返回 []', () => {
  const out = [
    'p61533', 'ftxt', `n${BIN_MAC}`,
    'p70001', 'ftxt', 'n/Applications/Demo.app/Contents/Frameworks/Demo Helper.app/Contents/MacOS/Demo Helper',
    'p61532', 'fcwd', 'n/', 'ftxt', `n${BIN_MAC}`,
  ].join('\n');
  const seen = [];
  const run = (cmd, args) => { seen.push([cmd, args]); return { status: 0, stdout: out }; };
  assert.deepEqual(L.findRunningInstances(BIN_MAC, { platform: 'darwin', run }), [61532, 61533]);
  assert.deepEqual(seen, [['lsof', ['-a', '-d', 'txt', '-c', 'Demo', '-Fpn']]]);
  assert.deepEqual(L.findRunningInstances(BIN_MAC, { platform: 'linux', run: () => ({ status: 1, stdout: '' }) }), []);
});

test('findRunningInstances（win32）：tasklist 按 IMAGENAME 找——同一套「找出在跑的实例」逻辑的平台命令；查不到或失败返回 []', () => {
  const csv = ['"Demo.exe","61533","Console","1"', '"Demo.exe","61532","Console","1"', '"Demo Helper.exe","70001","Console","1"'].join('\n');
  const seen = [];
  const run = (cmd, args) => { seen.push([cmd, args]); return { status: 0, stdout: csv }; };
  assert.deepEqual(L.findRunningInstances('C:\\Apps\\Demo.exe', { platform: 'win32', run }), [61532, 61533]); // 去重、升序、不分 Helper
  assert.deepEqual(seen, [['tasklist', ['/FI', 'IMAGENAME eq Demo.exe', '/FO', 'CSV', '/NH']]]);
  assert.deepEqual(L.findRunningInstances('C:\\Apps\\Demo.exe', { platform: 'win32', run: () => ({ status: 1, stdout: '信息: 没有运行的任务匹配指定的标准。\n' }) }), []);
  assert.deepEqual(L.findRunningInstances('C:\\Apps\\Demo.exe', { platform: 'win32', run: () => ({ status: 0, stdout: 'INFO: No tasks are running which match the specified criteria.\n' }) }), []);
  assert.deepEqual(L.findRunningInstances('C:\\Apps\\Demo.exe', { platform: 'win32', run: () => { throw new Error('boom'); } }), []);
});

test('findRunningInstances（win32）：中文 Windows 的 tasklist 输出是 GBK（CP936）——按 GBK 兜底解码，中文 exe 名能匹配', () => {
  // tasklist /FI "IMAGENAME eq 测试应用.exe" /FO CSV /NH 在中文 Windows 上的原始字节（"测试应用.exe","4200","Console","1",...）
  const gbk = Buffer.from('22b2e2cad4d3a6d3c32e657865222c2234323030222c22436f6e736f6c65222c2231220d0a', 'hex');
  const run = (cmd, args) => {
    assert.deepEqual(args, ['/FI', 'IMAGENAME eq 测试应用.exe', '/FO', 'CSV', '/NH']);
    return { status: 0, stdout: gbk };
  };
  assert.deepEqual(L.findRunningInstances('C:\\Apps\\测试应用.exe', { platform: 'win32', run }), [4200]);
});

test('pidListeningOn 取监听端口的进程；没有或 win32 返回 null', () => {
  const run = () => ({ status: 0, stdout: 'p13089\nn*:9333\n' });
  assert.equal(L.pidListeningOn(9333, { platform: 'darwin', run }), 13089);
  assert.equal(L.pidListeningOn(9337, { platform: 'darwin', run: () => ({ status: 0, stdout: '' }) }), null);
  assert.equal(L.pidListeningOn(9333, { platform: 'win32', run }), null);
});

test('terminateInstances：已不存在的 pid 不报错；strict 且一直存活 → 超时抛错并列出 pid（不升级 SIGKILL）', async () => {
  assert.deepEqual(await L.terminateInstances('demo', [999999], { timeoutMs: 100 }), []);
  await assert.rejects(
    L.terminateInstances('demo', [999999], { timeoutMs: 120, isAlive: () => true }),
    (e) => /「demo」收到退出信号后 .* 秒内没有完全退出（pid: 999999）/.test(e.message) && /不做强杀/.test(e.message),
  );
});

test('launch：attach_only 的 pattern 直接拒绝（浏览器类永不 launch）', async () => {
  const { deps, calls } = harness();
  await assert.rejects(L.launch(makePattern(9400, { attach_only: true }), deps), /attach-only/);
  assert.equal(calls.spawn.length, 0);
});

test('launch：注册端口已在线 → 转 attach（reused），不确认、不启动、不结束任何进程', async (t) => {
  const port = await fakeCdp(t);
  const { deps, calls } = harness();
  const s = await L.launch(makePattern(port), { ...deps, probe: probeVersion });
  assert.equal(s.reused, true);
  assert.equal(s.mode, 'attach');
  assert.equal(s.app, 'demo');
  assert.equal(s.browser, 'Chrome/138.0.0.0');
  assert.deepEqual(calls.log, []);
  assert.equal(readJson(SESSION_FILE).port, port);
});

test('launch：在跑但没开调试口 → 先确认，再结束旧实例，再用 open 带调试端口冷启动；环境已净化', async (t) => {
  const port = await freeRangePort();
  const { deps, calls, state } = harness({ platform: 'darwin', probe: async () => { if (!calls.log.includes('spawn')) throw new Error('端口不通'); state.running = [4242, 5000]; return { Browser: 'Chrome/108.0.5359.215' }; } });
  const s = await L.launch(makePattern(port), deps);
  assert.deepEqual(calls.log, ['confirm', 'terminate', 'spawn']); // 确认之前不动任何进程
  assert.deepEqual(calls.terminate, [{ name: 'demo', pids: [111, 222] }]);
  assert.deepEqual(calls.spawn[0].args.slice(0, 4), ['-n', '-g', '-a', BUNDLE]);
  assert.deepEqual(calls.spawn[0].args.slice(-2), ['--args', `--remote-debugging-port=${port}`]);
  assert.deepEqual(calls.spawn[0].opts.env, { PATH: '/usr/bin:/bin' }); // ELECTRON_RUN_AS_NODE / NODE_OPTIONS 已去掉
  assert.deepEqual(calls.spawn[0].args.slice(4, 8).filter((a, i) => i % 2 === 0), ['--stdout', '--stderr']);
  for (const logFile of [calls.spawn[0].args[5], calls.spawn[0].args[7]]) { // 启动日志预建；POSIX 上断言仅本人可读（NTFS 不实现 POSIX 位，读回来恒 0o666，就不断言了）
    if (process.platform !== 'win32') assert.equal(fs.statSync(logFile).mode & 0o777, 0o600);
    t.after(() => fs.rmSync(logFile, { force: true }));
  }
  assert.equal(s.mode, 'launch');
  assert.equal(s.pid, 4242); // open 没有子进程句柄：取同可执行文件进程里最小的 pid
  assert.equal(s.via, 'open');
  assert.equal(s.targetReady, true);
  assert.equal(s.drifted, false);
  assert.equal(readJson(SESSION_FILE).binary, BIN);
});

test('launch：当前未运行 → 直接 spawn 可执行文件（detached），不结束任何进程，会话 pid 取子进程', async () => {
  const port = await freeRangePort();
  const { deps, calls } = harness({ platform: 'linux', instances: () => [] });
  const s = await L.launch(makePattern(port), deps);
  assert.deepEqual(calls.log, ['confirm', 'spawn']);
  assert.deepEqual([calls.spawn[0].cmd, calls.spawn[0].args], [BIN, [`--remote-debugging-port=${port}`]]);
  assert.equal(calls.spawn[0].opts.detached, true);
  assert.deepEqual(calls.spawn[0].opts.env, { PATH: '/usr/bin:/bin' });
  assert.equal(s.pid, 4242);
  assert.equal(s.via, 'spawn');
  assert.equal(readJson(SESSION_FILE).port, port);
});

test('launchEnv 也去掉 NODE_ENV（开发 shell 里常全局设着），其余保留', () => {
  const base = { PATH: '/usr/bin', NODE_ENV: 'development', HOME: '/Users/t' };
  assert.deepEqual(L.launchEnv(base), { PATH: '/usr/bin', HOME: '/Users/t' });
  assert.equal(base.NODE_ENV, 'development'); // 不改原对象
});

test('launch_env：pattern 声明的环境变量注入启动命令并在确认文案里点名；会话记下；实例常驻——detach 不还原环境', async () => {
  const port = await freeRangePort();
  const prompts = [];
  const { deps, calls } = harness({
    platform: 'linux',
    instances: () => [],
    env: { PATH: '/usr/bin', NODE_ENV: 'development' }, // 继承的环境里就有它：净化时去掉，再按 pattern 显式加回来
    confirmFn: async (msg) => { prompts.push(msg); return true; },
  });
  const s = await L.launch(makePattern(port, { launch_env: { NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' } }), deps);
  assert.deepEqual(calls.spawn[0].opts.env, { PATH: '/usr/bin', NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' });
  assert.match(prompts[0], /launch_env 注入环境变量：NODE_ENV=development、WORKBUDDY_REMOTE_DEBUGGING_PORT=9334/);
  assert.match(prompts[0], /detach 不还原环境/); // 实例常驻：这套环境一直生效，影响写在 launch 确认里
  assert.deepEqual(s.launch_env, { NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' });
  assert.deepEqual(readJson(SESSION_FILE).launch_env, { NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' });
  const r = await L.detach(L.readSession()); // 纯解绑：没有第二次 spawn——不存在「恢复正常启动」了
  assert.equal(r.detached, true);
  assert.equal(calls.spawn.length, 1);
});

test('launch：用户不确认 → 抛「用户取消 launch」，旧实例原样保留，不写会话', async () => {
  const port = await freeRangePort();
  const { deps, calls, state } = harness({ confirmFn: async () => false });
  await assert.rejects(L.launch(makePattern(port), deps), /用户取消 launch/);
  assert.deepEqual(calls.log, []);
  assert.deepEqual(state.running, [111, 222]);
  assert.equal(fs.existsSync(SESSION_FILE), false);
});

test('launch：注册端口被别的进程占 → 段内顺延、回写注册表（drifted），启动参数用的是新端口', async (t) => {
  const preferred = await freeRangePort();
  await listenOn(preferred, t);
  let picked = null;
  const { deps, calls } = harness({ platform: 'linux', probe: async (p) => { if (!calls.log.includes('spawn')) throw new Error('端口不通'); picked = p; return { Browser: 'Chrome/1.0.0.0' }; } });
  const s = await L.launch(makePattern(preferred), deps);
  assert.equal(s.drifted, true);
  assert.equal(s.port, picked);
  assert.notEqual(s.port, preferred);
  assert.ok(calls.spawn[0].args.includes(`--remote-debugging-port=${s.port}`));
  assert.equal(readJson(REGISTRY_FILE).apps.demo.port, s.port);
});

test('launch：调试端口通了但 default_target 一直没出现 → targetReady=false，会话照常写入', async () => {
  const port = await freeRangePort();
  const { deps } = harness({ platform: 'linux', list: async () => [] });
  const s = await L.launch(makePattern(port), deps);
  assert.equal(s.targetReady, false);
  assert.equal(readJson(SESSION_FILE).port, port);
});

test('waitReady：子进程先退出就立即失败，错误里带退出信息、启动日志尾部与常见原因', async () => {
  const errLog = path.join(HOME, 'launch.err');
  fs.writeFileSync(errLog, '[security] Debugging switches are unavailable in packaged applications.\n');
  const child = fakeChild(7);
  setTimeout(() => child.emit('exit', 1, null), 50);
  const started = Date.now();
  await assert.rejects(
    L.waitReady('demo', 1, { child, errLog, timeoutMs: 5000, probe: async () => { throw new Error('端口不通'); } }),
    (e) => /「demo」启动后调试端口 1 没有就绪：进程已退出（退出码 1/.test(e.message)
      && /Debugging switches are unavailable/.test(e.message) && /ELECTRON_RUN_AS_NODE/.test(e.message),
  );
  assert.ok(Date.now() - started < 3000, '不该干等满超时');
});

test('waitTargetReady：等 default_target 出现返回 true；一直不出现返回 false；没声明 default_target 时等第一个 page', async () => {
  let n = 0;
  assert.equal(await L.waitTargetReady(1, 'Demo', { list: async () => (++n < 3 ? [] : [MAIN]), timeoutMs: 3000 }), true);
  assert.equal(n, 3);
  assert.equal(await L.waitTargetReady(1, 'Demo', { list: async () => [], timeoutMs: 350 }), false);
  assert.equal(await L.waitTargetReady(1, null, { list: async () => [MAIN], timeoutMs: 350 }), true);
});

// ---------- detach：纯解绑，实例常驻（2026-12-25 拍板：删掉「退出调试实例并恢复正常启动」的还原语义） ----------

test('detach：attach 会话纯解绑——不结束进程、不启动任何东西，会话保留（补 endedAt），事件留痕', async () => {
  const { deps, calls } = harness();
  L.writeSession({ mode: 'attach', port: 9402, app: 'demo', pid: null });
  const startedAt = L.readSession().startedAt;
  const r = await L.detach(L.readSession());
  assert.deepEqual(r, { detached: true, app: 'demo', port: 9402, pid: null, endedAt: r.endedAt });
  assert.deepEqual(calls.log, []); // 没有任何进程动作
  const s = readJson(SESSION_FILE); // 会话记录保留，只是补了 endedAt——requireConn 视为无活动会话，内容可回溯
  assert.equal(s.port, 9402);
  assert.equal(s.startedAt, startedAt);
  assert.equal(typeof s.endedAt, 'string');
  const row = L.readJournal({}).at(-1); // 默认 journal 里已有前面用例的事件，取最近一条
  assert.equal(row.event, 'detach');
  assert.equal(row.app, 'demo');
  assert.equal(row.port, 9402);
});

test('detach：launch 会话同样纯解绑——pid / 端口照抄进留痕，不结束任何进程', async () => {
  const { deps, calls } = harness({ platform: 'linux', instances: () => [4242, 5000] });
  L.writeSession({ mode: 'launch', port: 9403, app: 'demo', pid: 4242, binary: BIN });
  const r = await L.detach(L.readSession());
  assert.deepEqual(calls.log, []); // terminate / spawn 都不发：实例（含 pipe 桥接进程）常驻
  assert.deepEqual(calls.terminate, []);
  assert.deepEqual(r, { detached: true, app: 'demo', port: 9403, pid: 4242, endedAt: r.endedAt });
  assert.equal(readJson(SESSION_FILE).endedAt != null, true);
});

test('appendJournal / readJournal：JSONL 只追加不覆盖，坏行不炸（保留为 raw），last 截最近的', () => {
  const file = path.join(HOME, 'journal-probe.jsonl');
  L.appendJournal({ event: 'launch', app: 'a', port: 1 }, { file });
  L.appendJournal({ event: 'use', app: 'b', port: 2 }, { file });
  fs.appendFileSync(file, 'not-json\n'); // 假设别的工具写坏过一行
  L.appendJournal({ event: 'detach', app: 'a', port: 1 }, { file });
  const rows = L.readJournal({ file });
  assert.deepEqual(rows.map((r) => r.event ?? `<raw:${r.raw}>`), ['launch', 'use', '<raw:not-json>', 'detach']);
  const tail = L.readJournal({ file, last: 2 }); // last 窗口里坏行也占位
  assert.equal(tail.length, 2);
  assert.equal(tail.at(-1).event, 'detach');
  assert.deepEqual(L.readJournal({ file: path.join(HOME, 'no-such.jsonl') }), []);
});

// ---------- darwin：先请 app 自己正常退出（Apple Event quit），退不掉再发信号 ----------

const plistArgs = (bundle) => ['plutil', '-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')]; // 与实现同构（Windows 上 path.join 会换成反斜杠）
const idThen = (appResult) => (cmd) => (cmd === 'plutil' ? { status: 0, stdout: 'com.example.x\n' } : appResult);

test('appleQuit：非 darwin / 读不到 bundle id → tried: false；读到了就对那个 bundle id 发一条 quit，不多发', () => {
  assert.equal(L.appleQuit(BUNDLE, { platform: 'linux' }).tried, false);
  assert.equal(L.appleQuit(null, { platform: 'darwin' }).tried, false);
  const noId = [];
  assert.deepEqual(L.appleQuit('/Applications/X.app', { platform: 'darwin', run: (cmd, args) => { noId.push([cmd, ...args]); return { status: 1, stdout: '' }; } }), { tried: false, ok: false, reason: '读不到 bundle id' });
  assert.deepEqual(noId, [plistArgs('/Applications/X.app')]);
  const sent = [];
  assert.deepEqual(L.appleQuit('/Applications/X.app', { platform: 'darwin', run: (cmd, args) => { sent.push([cmd, ...args]); return idThen({ status: 0, stdout: '' })(cmd); } }), { tried: true, ok: true, reason: '' });
  assert.deepEqual(sent, [plistArgs('/Applications/X.app'), ['osascript', '-e', 'tell application id "com.example.x" to quit']]);
});

test('appleQuit：osascript 非 0（未授权自动化）→ ok: false 并带上原始报错；超时（卡在系统授权弹窗）→ 指出去哪里授权', () => {
  const denied = L.appleQuit('/Applications/X.app', { platform: 'darwin', run: idThen({ status: 1, stderr: 'execution error: Not authorized to send Apple events to System Events. (-1743)\n' }) });
  assert.equal(denied.ok, false);
  assert.match(denied.reason, /-1743/);
  const hung = L.appleQuit('/Applications/X.app', { platform: 'darwin', run: idThen({ error: { code: 'ETIMEDOUT' } }), timeoutMs: 1500 });
  assert.equal(hung.ok, false);
  assert.equal(hung.timeout, true, '调用方靠这个区分「卡授权弹窗」（重试无意义）和「被取消」（隔一拍重试）');
  assert.match(hung.reason, /自动化.*授权弹窗/);
  assert.match(L.appleQuit('/Applications/X.app', { platform: 'darwin', run: idThen({ status: null }) }).reason, /osascript 退出码 -/);
});

test('launch：在跑的实例——确认之后先请它自己退出，退了就不发信号；请成了但没退 → 再 SIGTERM', async () => {
  const port = await freeRangePort();
  const gone = harness({ platform: 'darwin', probe: async () => { if (!gone.calls.log.includes('spawn')) throw new Error('端口不通'); return { Browser: 'Chrome/1' }; } });
  const s = await L.launch(makePattern(port), { ...gone.deps, gracefulQuit: () => { gone.calls.log.push('quit'); return { tried: true, ok: true }; }, isAlive: () => false, quitWaitMs: 1000 });
  assert.deepEqual(gone.calls.log, ['confirm', 'quit', 'spawn']); // 确认之前不发 Apple Event
  assert.deepEqual(gone.calls.terminate, []);
  assert.equal(s.via, 'open');

  const stuck = harness({ platform: 'darwin', probe: async () => { if (!stuck.calls.log.includes('spawn')) throw new Error('端口不通'); return { Browser: 'Chrome/1' }; } });
  await L.launch(makePattern(await freeRangePort()), { ...stuck.deps, gracefulQuit: () => { stuck.calls.log.push('quit'); return { tried: true, ok: true }; }, isAlive: () => true, quitWaitMs: 150, quitGraceMs: 0 }); // graceMs=0 → 只试一轮
  assert.deepEqual(stuck.calls.log, ['confirm', 'quit', 'terminate', 'spawn']);
  assert.deepEqual(stuck.calls.terminate, [{ name: 'demo', pids: [111, 222] }]);
});

test('launch：请退被拒（没有「自动化」权限）→ 不等满超时，发完信号直接走', async () => {
  const port = await freeRangePort();
  const denied = harness({ platform: 'darwin', probe: async () => { if (!denied.calls.log.includes('spawn')) throw new Error('端口不通'); return { Browser: 'Chrome/1' }; } });
  await L.launch(makePattern(port), { ...denied.deps, gracefulQuit: () => { denied.calls.log.push('quit'); return { tried: true, ok: false, reason: 'Not authorized (-1743)' }; }, isAlive: () => true, quitWaitMs: 5000, quitGraceMs: 0 });
  assert.deepEqual(denied.calls.log, ['confirm', 'quit', 'terminate', 'spawn']);
});

test('readBundleVersion / installedVersion：读 .app 的 CFBundleShortVersionString；读不到或非 darwin → null', () => {
  assert.equal(L.readBundleVersion('/Applications/Demo.app', { run: () => ({ status: 0, stdout: '5.14.0\n' }) }), '5.14.0');
  assert.equal(L.readBundleVersion('/Applications/Demo.app', { run: () => ({ status: 1, stdout: '' }) }), null);
  assert.equal(L.readBundleVersion(null, { run: () => { throw new Error('没有 bundle 不该调用'); } }), null);
  const meta = { binary: { darwin: [BIN_MAC] } };
  const seen = [];
  assert.equal(L.installedVersion(meta, { platform: 'darwin', run: (c, a) => { seen.push(a); return { status: 0, stdout: '5.13.2\n' }; } }), '5.13.2');
  assert.deepEqual(seen, [['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(BUNDLE, 'Contents', 'Info.plist')]]);
  assert.equal(L.installedVersion(meta, { platform: 'linux', run: () => { throw new Error('linux 不读 Info.plist'); } }), null);
  assert.equal(L.installedVersion({ attach_only: true }, { platform: 'darwin', run: () => { throw new Error('没有 binary 不该调用'); } }), null);
});

test('installedVersion（win32）：读候选 exe 的 ProductVersion（PowerShell；路径经环境变量传入避开引号问题）；末尾 .0 归一；找不到 exe → null', () => {
  const meta = { binary: { win: [BIN_MAC] } };
  const calls = [];
  const run = (cmd, args, opts) => { calls.push([cmd, args, opts]); return { status: 0, stdout: '5.14.1.0\r\n' }; };
  assert.equal(L.installedVersion(meta, { platform: 'win32', run }), '5.14.1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'powershell.exe');
  assert.equal(calls[0][2].env.CDPA_VERSION_TARGET, BIN_MAC);
  assert.equal(L.installedVersion({ binary: { win: ['/no/such/app.exe'] } }, { platform: 'win32', run: () => { throw new Error('找不到 exe 不该调用'); } }), null);
});

test('versionWarning：已安装版本与 pattern 验证过的不一致才提醒；一致、缺任一侧都返回空串', () => {
  assert.equal(L.versionWarning('demo', '5.13.2', '5.13.2'), '');
  assert.equal(L.versionWarning('demo', null, '5.13.2'), '');
  assert.equal(L.versionWarning('demo', '5.14.0', undefined), '');
  const w = L.versionWarning('demo', '5.14.0', '5.13.2');
  assert.match(w, /⚠ 「demo」已安装版本 5\.14\.0，pattern 验证过的是 5\.13\.2/);
  assert.match(w, /调试开关/);
});

test('launch：已安装版本与 pattern 验证过的版本不一致 → 动手前在 stderr 提醒先 doctor（2026-12-23 实测 WorkBuddy 在被重启的那一刻自动升级，新版剥离了调试开关）；一致或读不到不提醒', async (t) => {
  const said = [];
  const origErr = console.error;
  console.error = (m) => said.push(String(m));
  t.after(() => { console.error = origErr; });
  await L.launch(makePattern(await freeRangePort(), { verified_app_version: '5.13.2' }), { ...harness({ versionOf: () => '5.14.0' }).deps, yes: true });
  assert.equal(said.length, 1);
  assert.match(said[0], /⚠ 「demo」已安装版本 5\.14\.0，pattern 验证过的是 5\.13\.2/);
  assert.match(said[0], /cdpa\.mjs doctor demo/);
  said.length = 0;
  await L.launch(makePattern(await freeRangePort(), { verified_app_version: '5.13.2' }), { ...harness({ versionOf: () => '5.13.2' }).deps, yes: true });
  await L.launch(makePattern(await freeRangePort(), { verified_app_version: '5.13.2' }), { ...harness({ versionOf: () => null }).deps, yes: true });
  assert.deepEqual(said, []);
});

test('executeChecks：报告带 appVersion / verifiedAppVersion / versionMatches，文本输出多一行版本比对；版本只提示、不改变 passed', async (t) => {
  const { executeChecks } = await import('../../scripts/doctor.mjs');
  const pattern = { name: 'demo', checks: [{ name: 'ok', eval: '1', expect: 1 }] };
  const evalIn = async () => 1;
  const out = [];
  const orig = console.log;
  console.log = (m) => out.push(String(m));
  t.after(() => { console.log = orig; });
  const r1 = await executeChecks(pattern, { backend: 'direct', name: 'Demo', evalIn, version: { installed: '5.14.0', verified: '5.13.2' } }, false);
  assert.equal(r1.appVersion, '5.14.0');
  assert.equal(r1.verifiedAppVersion, '5.13.2');
  assert.equal(r1.versionMatches, false);
  assert.equal(r1.allGreen, true);
  assert.ok(out.some((l) => /app 版本：已安装 5\.14\.0 \/ pattern 验证 5\.13\.2  ⚠ 不一致/.test(l)));
  const r2 = await executeChecks(pattern, { backend: 'direct', name: 'Demo', evalIn, version: { installed: '5.13.2', verified: '5.13.2' } }, true);
  assert.equal(r2.versionMatches, true);
  assert.equal(out.at(-1).trim().startsWith('{'), true); // --json：报告整份在 stdout
  const r3 = await executeChecks(pattern, { backend: 'direct', name: 'Demo', evalIn }, false);
  assert.equal(r3.appVersion, null);
  assert.equal(r3.verifiedAppVersion, null);
  assert.equal(r3.versionMatches, null);
  assert.ok(out.some((l) => /app 版本：已安装 未知 \/ pattern 验证 -$/.test(l)));
});

// ---- 方案四：launch 的 binary 解析链（实测路径 → 惯例候选 → 数据目录拒绝）----

test('launch：只声明 data_dir 且目录存在（无 binary 候选、无实测路径）→ 拒绝并指引 register --binary；不写会话', async () => {
  const dd = path.join(HOME, 'dd-DemoApp');
  fs.mkdirSync(dd, { recursive: true });
  const { deps, calls } = harness();
  const meta = { app: 'demo', port: 9393, default_target: 'Demo', data_dir: { darwin: [dd], linux: [dd], win: [dd] } };
  await assert.rejects(
    () => L.launch({ name: 'demo', source: 'test', meta }, { ...deps }),
    /数据目录[\s\S]*register demo --binary/, // 数据目录可能是卸载残留，launch 只认真实可执行文件
  );
  assert.deepEqual(calls.log, []); // 抛在确认之前
  assert.equal(L.readSession(), null);
});

test('launch：pattern 不声明 binary 候选，但注册表有实测 binaryPath → 用实测路径照常走（端口在线转 attach）', async (t) => {
  const port = await fakeCdp(t);
  const bin = path.join(HOME, 'measured-Demo');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  fs.mkdirSync(path.dirname(REGISTRY_FILE), { recursive: true });
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify({ apps: { demo: { port, binary: 'demo', binaryPath: bin } } }));
  const { deps, calls } = harness();
  const meta = { app: 'demo', port, default_target: 'Demo' }; // 完全没有 binary / data_dir 声明
  const s = await L.launch({ name: 'demo', source: 'test', meta }, { ...deps, probe: probeVersion });
  assert.equal(s.reused, true);
  assert.equal(s.mode, 'attach');
  assert.deepEqual(calls.log, []);
});
