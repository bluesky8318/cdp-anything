// pipedaemon.test.mjs — 管道桥接的回归：纯函数（帧编解码 / 管道分帧 / 分片拼装）+ 端到端（假 app 说管道协议，用 Node 内置 WebSocket 连桥接）
// 真机行为（Figma 126.13.7）记在 patterns/app_figma.md 与 references/lifecycle.md；这里锁的是协议正确性与安全面
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const P = await import('../../scripts/pipedaemon.mjs');
const FAKE_APP = fileURLToPath(new URL('./fixtures/fake-pipe-app.mjs', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 纯函数 ----------

test('encodeFrame / decodeFrames：各种长度的帧来回不变（125 / 126 / 65535 / 65536 / 1MB 四种长度编码）', () => {
  for (const n of [0, 1, 125, 126, 127, 65535, 65536, 1024 * 1024]) {
    const payload = Buffer.alloc(n);
    for (let i = 0; i < n; i += 1) payload[i] = i % 251;
    const wire = P.encodeFrame(P.MAX_MESSAGE_BYTES ? 0x1 : 0x1, payload);
    const { frames, rest } = P.decodeFrames(wire);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].opcode, 0x1);
    assert.equal(frames[0].fin, true);
    assert.deepEqual(frames[0].payload, payload);
    assert.equal(rest.length, 0);
  }
});

test('decodeFrames：客户端发来的带掩码帧能解开；两条帧粘在一起能切开；在任意字节处截断后逐块喂结果相同', () => {
  const masked = (text) => {
    const payload = Buffer.from(text, 'utf8');
    const mask = Buffer.from([1, 2, 3, 4]);
    const body = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i += 1) body[i] = payload[i] ^ mask[i & 3];
    return Buffer.concat([Buffer.from([0x81, 0x80 | payload.length]), mask, body]);
  };
  const a = masked('hello');
  const b = masked('world');
  const both = Buffer.concat([a, b]);
  const once = P.decodeFrames(both);
  assert.deepEqual(once.frames.map((f) => f.payload.toString()), ['hello', 'world']);
  for (let cut = 0; cut <= both.length; cut += 1) {
    const first = P.decodeFrames(both.subarray(0, cut));
    const second = P.decodeFrames(Buffer.concat([first.rest, both.subarray(cut)]));
    assert.deepEqual([...first.frames, ...second.frames].map((f) => f.payload.toString()), ['hello', 'world']);
  }
});

test('decodeFrames：超过上限的帧抛错；MessageAssembler 拼分片、拒绝没有起点的续帧', () => {
  // 长度字段声明 0x10000000 = 256MB（> 64MB 上限）：在读完整帧之前就该拒绝
  assert.throws(() => P.decodeFrames(Buffer.from([0x81, 0x7f, 0, 0, 0, 0, 0x10, 0, 0, 0])), /上限/);
  const asm = new P.MessageAssembler();
  assert.throws(() => asm.push({ fin: true, opcode: 0x0, payload: Buffer.from('x') }), /续帧没有起点/);
  assert.deepEqual(asm.push({ fin: false, opcode: 0x1, payload: Buffer.from('ab') }), []);
  assert.throws(() => asm.push({ fin: true, opcode: 0x1, payload: Buffer.from('c') }), /还没结束/);
  const done = asm.push({ fin: true, opcode: 0x0, payload: Buffer.from('cd') });
  assert.equal(done.length, 1);
  assert.equal(done[0].opcode, 0x1);
  assert.equal(done[0].data.toString(), 'abcd');
});

test('splitPipeMessages：按 \\0 切、半条消息留到下一次；isLocalHost 只认本机 Host', () => {
  const first = P.splitPipeMessages(Buffer.from('{"id":1}\0{"id":2', 'utf8'));
  assert.deepEqual(first.messages, ['{"id":1}']);
  const second = P.splitPipeMessages(Buffer.concat([first.rest, Buffer.from('}\0', 'utf8')]));
  assert.deepEqual(second.messages, ['{"id":2}']);
  assert.equal(second.rest.length, 0);
  for (const ok of ['127.0.0.1:9339', 'localhost:9339', '[::1]:9339', 'localhost']) assert.equal(P.isLocalHost(ok), true, ok);
  for (const bad of ['evil.example:9339', '127.0.0.1.evil.example', '192.168.1.2:9339', undefined, '']) assert.equal(P.isLocalHost(bad), false, String(bad));
});

test('parseDaemonArgs：自己的参数与 -- 之后给 app 的参数分开；缺取值 / 没给可执行文件 → 报错', () => {
  assert.deepEqual(P.parseDaemonArgs(['--port', '9339', '--app', 'figma', '--log', '/x.log', '--', '/Applications/Figma.app/Contents/MacOS/Figma', '--foo']),
    { extraArgs: ['--foo'], port: 9339, name: 'figma', logFile: '/x.log', binary: '/Applications/Figma.app/Contents/MacOS/Figma' });
  assert.throws(() => P.parseDaemonArgs(['--port']), /缺少取值/);
  assert.throws(() => P.parseDaemonArgs(['--port', '1', '--']), /可执行文件/);
  assert.throws(() => P.parseDaemonArgs(['--nope']), /未知参数/);
});

// ---------- 端到端 ----------

async function freePort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

async function startFake(t) {
  const port = await freePort();
  const exits = [];
  const app = await P.startDaemon({ binary: process.execPath, extraArgs: [FAKE_APP], port, exitFn: (code) => exits.push(code) });
  t.after(async () => {
    app.child.kill('SIGKILL');
    await app.bridge.close().catch(() => {});
  });
  return { app, port, url: app.bridge.url, exits };
}

// 一条 WebSocket 客户端：call() 发请求等回应；events 收所有事件
function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    const events = [];
    let nextId = 1;
    let opener;
    const opened = new Promise((r, j) => { opener = { r, j }; });
    ws.addEventListener('open', () => opener.r());
    ws.addEventListener('error', (e) => { opener.j(e.message ?? 'error'); });
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result ?? {});
        return;
      }
      events.push(msg);
    });
    const closed = new Promise((r) => ws.addEventListener('close', (e) => {
      // 连接断了却还有请求没回：不能让调用方干等
      for (const p of pending.values()) p.rej(new Error(`连接已关闭（${e.code}${e.reason ? `：${e.reason}` : ''}）`));
      pending.clear();
      r({ code: e.code, reason: e.reason });
    }));
    opened.then(() => resolve({
      ws,
      events,
      closed,
      call(method, params = {}) {
        const id = nextId;
        nextId += 1;
        return new Promise((res, rej) => {
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
    }), reject);
  });
}

test('端点：/json/version 来自 Browser.getVersion，/json/list 来自 Target.getTargets 且不列 browser 型 target；其它路径 404、非 GET 405', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { url, port } = await startFake(t);
  const v = await (await fetch(`${url}/json/version`)).json();
  assert.equal(v.Browser, 'Fake/1.0');
  assert.equal(v['Protocol-Version'], '1.3');
  assert.match(v.webSocketDebuggerUrl, new RegExp(`^ws://127\\.0\\.0\\.1:${port}/devtools/browser/[0-9a-f-]{36}$`));
  const list = await (await fetch(`${url}/json/list`)).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'page-1');
  assert.equal(list[0].title, 'Fake Page');
  assert.equal(list[0].webSocketDebuggerUrl, `ws://127.0.0.1:${port}/devtools/page/page-1`);
  assert.equal((await fetch(`${url}/json`)).status, 200);
  assert.equal((await fetch(`${url}/nope`)).status, 404);
  assert.equal((await fetch(`${url}/json/version`, { method: 'POST' })).status, 405);
});

test('page 连接：先 attach 再转发（连接后立刻发的请求会排队），Runtime.evaluate 的结果 / 错误 / 事件 / 大消息都按 sessionId 回到各自客户端', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { url, port } = await startFake(t);
  const a = await connect(`ws://127.0.0.1:${port}/devtools/page/page-1`);
  const b = await connect(`ws://127.0.0.1:${port}/devtools/page/page-1`);
  // 两条连接并发、请求 id 相同（都是 1）：桥接内部改写 id，不能串
  const [ra, rb] = await Promise.all([a.call('Runtime.evaluate', { expression: 'a' }), b.call('Runtime.evaluate', { expression: 'b' })]);
  assert.equal(ra.result.value, 'echo:a');
  assert.equal(rb.result.value, 'echo:b');
  await assert.rejects(a.call('Runtime.evaluate', { expression: 'throw' }), /fake error/);
  const evented = await a.call('Runtime.evaluate', { expression: 'event' });
  assert.equal(evented.result.value, 'after-event');
  assert.equal(a.events.filter((e) => e.method === 'Runtime.consoleAPICalled' && e.sessionId === undefined).length >= 1, true);
  assert.equal(b.events.length, 0, '会话事件不串到别的连接');
  const big = await a.call('Runtime.evaluate', { expression: 'big' });
  assert.equal(big.result.value.length, 300000);
  a.ws.close();
  b.ws.close();
});

test('browser 连接：消息原样进管道，浏览器级事件广播给所有 browser 连接；attach 不存在的 target → 以 1008 关闭', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { app, port } = await startFake(t);
  const b1 = await connect(`ws://127.0.0.1:${port}/devtools/browser/anything`);
  const b2 = await connect(`ws://127.0.0.1:${port}/devtools/browser/anything`);
  const r = await b1.call('Target.getTargets');
  assert.equal(r.targetInfos.length, 2);
  await b1.call('Fake.emitBrowserEvent');
  await sleep(200);
  assert.equal(b1.events.filter((e) => e.method === 'Target.targetInfoChanged').length, 1);
  assert.equal(b2.events.filter((e) => e.method === 'Target.targetInfoChanged').length, 1);
  const bad = await connect(`ws://127.0.0.1:${port}/devtools/page/nope`);
  const closed = await bad.closed;
  assert.equal(closed.code, 1008);
  assert.match(closed.reason, /No target with given id found/);
  b1.ws.close();
  b2.ws.close();
  assert.equal(app.browser.closed, false);
});

test('连接断开 → 桥接替它 detach 会话；app 主动 detach（Target.detachedFromTarget）→ 对应连接以 1001 关闭', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { port } = await startFake(t);
  const page = await connect(`ws://127.0.0.1:${port}/devtools/page/page-1`);
  await page.call('Runtime.evaluate', { expression: 'x' });
  const browser = await connect(`ws://127.0.0.1:${port}/devtools/browser/x`);
  page.ws.close();
  let log = { detached: [] };
  for (let i = 0; i < 20 && log.detached.length === 0; i += 1) {
    await sleep(50);
    log = await browser.call('Fake.detachLog');
  }
  assert.equal(log.detached.length, 1, '客户端断开后桥接应替它 detach');
  const page2 = await connect(`ws://127.0.0.1:${port}/devtools/page/page-1`);
  await page2.call('Runtime.evaluate', { expression: 'y' });
  await browser.call('Fake.detachAll');
  const closed = await page2.closed;
  assert.equal(closed.code, 1001);
  browser.ws.close();
});

test('安全面：带 Origin 的 WebSocket 升级、非本机 Host 的请求都被拒（网页发起的连接 / DNS 重绑定打不进来）', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { port } = await startFake(t);
  const raw = (headers) => new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1', () => {
      s.write(headers.map((h) => `${h}\r\n`).join('') + '\r\n');
    });
    let out = '';
    s.on('data', (d) => { out += d.toString(); });
    s.on('close', () => resolve(out));
    setTimeout(() => s.destroy(), 1500);
  });
  const upgrade = (extra) => ['GET /devtools/page/page-1 HTTP/1.1', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13', ...extra];
  const withOrigin = await raw(upgrade([`Host: 127.0.0.1:${port}`, 'Origin: https://evil.example']));
  assert.match(withOrigin, /^HTTP\/1\.1 403/);
  const badHost = await raw(upgrade([`Host: evil.example:${port}`]));
  assert.match(badHost, /^HTTP\/1\.1 403/);
  const badHostGet = await raw(['GET /json/list HTTP/1.1', `Host: evil.example:${port}`]);
  assert.match(badHostGet, /^HTTP\/1\.1 403/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/json/version`, { headers: { Origin: 'https://evil.example' } })).status, 403);
});

test('shutdown：发 Browser.close（app 回应后自己退出）→ 桥接以 0 退出、端口关闭；app 自己先退出 → 桥接跟着退出', { timeout: 30000, skip: process.platform === 'win32' ? 'transport: pipe 在 Windows 不支持（已知边界，守卫行为另有用例覆盖）' : false }, async (t) => {
  const { app, url, exits } = await startFake(t);
  // 先登记 exit 监听再触发退出，否则子进程退得比登记快就永远等不到
  const exited = new Promise((r) => app.child.once('exit', r));
  await app.shutdown('test');
  await exited;
  await sleep(100);
  assert.deepEqual(exits, [0]);
  await assert.rejects(fetch(`${url}/json/version`));

  const second = await startFake(t);
  const browser = await connect(`ws://127.0.0.1:${second.port}/devtools/browser/x`);
  const exited2 = new Promise((r) => second.app.child.once('exit', (code) => r(code)));
  browser.ws.send(JSON.stringify({ id: 1, method: 'Fake.exit' }));
  await exited2;
  for (let i = 0; i < 60 && second.exits.length === 0; i += 1) await sleep(50);
  assert.deepEqual(second.exits, [0], 'app 退出后桥接自己收尾');
});

test('win32 上直接拒绝：管道句柄继承方式不同，暂不支持', { timeout: 30000 }, async () => {
  await assert.rejects(P.startDaemon({ binary: '/x', port: 1, platform: 'win32' }), /只支持 macOS \/ Linux/);
});