// fake-pipe-app.mjs — 假的「只认 --remote-debugging-pipe」的 app（测试夹具，不依赖任何真实软件）
// 在 fd 3（读）/ fd 4（写）上说 CDP 管道协议（JSON + '\0'），只实现 pipedaemon.test.mjs 用到的方法。
import net from 'node:net';

const input = new net.Socket({ fd: 3, readable: true, writable: false });
const output = new net.Socket({ fd: 4, readable: false, writable: true });
const targets = [
  { targetId: 'browser', type: 'browser', title: '', url: '' },
  { targetId: 'page-1', type: 'page', title: 'Fake Page', url: 'file:///fake.html' },
];
const sessions = new Map(); // sessionId → targetId
const detached = [];
let nextSession = 1;
let buf = '';
const write = (msg) => output.write(`${JSON.stringify(msg)}\0`);
const fail = (id, message) => write({ id, error: { code: -32602, message } });

function handle(msg) {
  const { id, method, params = {} } = msg;
  const sid = msg.sessionId;
  if (sid) {
    if (!sessions.has(sid)) return fail(id, 'No session with given id');
    if (method === 'Runtime.evaluate') {
      if (params.expression === 'throw') return fail(id, 'fake error');
      if (params.expression === 'big') return write({ id, sessionId: sid, result: { result: { type: 'string', value: 'x'.repeat(300000) } } });
      if (params.expression === 'event') {
        write({ method: 'Runtime.consoleAPICalled', params: { type: 'log', args: [] }, sessionId: sid });
        return write({ id, sessionId: sid, result: { result: { type: 'string', value: 'after-event' } } });
      }
      return write({ id, sessionId: sid, result: { result: { type: 'string', value: `echo:${params.expression}` } } });
    }
    return write({ id, sessionId: sid, result: {} });
  }
  switch (method) {
    case 'Browser.getVersion':
      return write({ id, result: { protocolVersion: '1.3', product: 'Fake/1.0', revision: '1', userAgent: 'Fake/1.0 Chrome/156.0.0.0', jsVersion: '12.0' } });
    case 'Target.getTargets':
      return write({ id, result: { targetInfos: targets } });
    case 'Target.attachToTarget': {
      const t = targets.find((x) => x.targetId === params.targetId && x.type !== 'browser');
      if (!t) return fail(id, 'No target with given id found');
      const sessionId = `sess-${nextSession}`;
      nextSession += 1;
      sessions.set(sessionId, t.targetId);
      return write({ id, result: { sessionId } });
    }
    case 'Target.detachFromTarget': {
      const targetId = sessions.get(params.sessionId);
      sessions.delete(params.sessionId);
      detached.push(params.sessionId);
      if (targetId) write({ method: 'Target.detachedFromTarget', params: { sessionId: params.sessionId, targetId } });
      return write({ id, result: {} });
    }
    case 'Fake.emitBrowserEvent':
      write({ method: 'Target.targetInfoChanged', params: { targetInfo: targets[1] } });
      return write({ id, result: {} });
    case 'Fake.detachLog':
      return write({ id, result: { detached: [...detached] } });
    case 'Fake.detachAll':
      for (const [sessionId, targetId] of [...sessions]) {
        sessions.delete(sessionId);
        detached.push(sessionId);
        write({ method: 'Target.detachedFromTarget', params: { sessionId, targetId } });
      }
      return write({ id, result: {} });
    case 'Fake.exit':
      process.exit(3);
    case 'Browser.close':
      write({ id, result: {} });
      return setTimeout(() => process.exit(0), 50);
    default:
      return fail(id, `'${method}' wasn't found`);
  }
}

input.on('data', (chunk) => {
  buf += chunk.toString('utf8');
  for (;;) {
    const i = buf.indexOf('\0');
    if (i === -1) break;
    const text = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!text) continue;
    try {
      handle(JSON.parse(text));
    } catch {
      // 坏消息直接忽略
    }
  }
});
input.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));