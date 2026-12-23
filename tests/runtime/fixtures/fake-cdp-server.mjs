// fake-cdp-server.mjs — 最小 CDP 假服务端（测试共用）：GET /json/version、GET /json/list（targets 可改）+ WebSocket JSON-RPC。
// 处理器按方法名分发：handlers[method](params, message) 返回 result；返回 NO_REPLY = 收下不回（模拟永不回应的 target）；
// 没有处理器的方法：Runtime.evaluate 回 evalResult(expression, params, targetId) 的值，其它回 {}
import http from 'node:http';
import { createHash } from 'node:crypto';
import { encodeFrame, decodeFrames, MessageAssembler } from '../../../scripts/pipedaemon.mjs';

export const NO_REPLY = Symbol('no reply');

export async function fakeCdpServer({ targets = [], evalResult = () => undefined, handlers = {}, dropAfterHandshake = false, silent = false } = {}) {
  const sockets = new Set();
  const calls = [];
  let server;
  const httpBase = () => `http://127.0.0.1:${server.address().port}`;
  const wsBase = () => `ws://127.0.0.1:${server.address().port}`;
  const json = (res, obj) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)); };
  server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    if (p === '/json/version') {
      return json(res, { Browser: 'Chrome/138.0.0.0', 'Protocol-Version': '1.3', 'User-Agent': 'Mozilla/5.0', webSocketDebuggerUrl: `${wsBase()}/devtools/browser/B` });
    }
    if (p === '/json/list') {
      return json(res, targets.map((t) => ({ webSocketDebuggerUrl: `${wsBase()}/devtools/page/${t.id}`, ...t })));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    // 连的是哪个 target（/devtools/page/<id>）：交给 evalResult，让假页面的回答能因 target 而异
    const targetId = decodeURIComponent(String(req.url ?? '').split('?')[0].split('/').pop() ?? '');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    if (dropAfterHandshake) { socket.destroy(); return; }
    let rest = Buffer.alloc(0);
    const asm = new MessageAssembler();
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      let frames;
      try {
        ({ frames, rest } = decodeFrames(Buffer.concat([rest, chunk])));
      } catch {
        socket.destroy();
        return;
      }
      for (const frame of frames) {
        // 客户端发起关闭：回一个 Close 帧再断开 TCP（真实 CDP 服务端都这么做；不回的话客户端会一直等）
        if (frame.opcode === 0x8) {
          try { socket.write(encodeFrame(0x8, frame.payload)); } catch { /* 对端已断 */ }
          socket.end();
          return;
        }
        if (frame.opcode !== 0x1) continue;
        for (const msg of asm.push(frame)) {
          const m = JSON.parse(msg.data.toString());
          calls.push(m.method);
          if (silent) continue;
          let result = handlers[m.method]?.(m.params, m);
          if (result === undefined) {
            result = m.method === 'Runtime.evaluate' ? { result: { type: 'object', value: evalResult(m.params.expression, m.params, targetId) } } : {};
          }
          if (result === NO_REPLY) continue;
          socket.write(encodeFrame(0x1, JSON.stringify({ id: m.id, result })));
        }
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    httpUrl: httpBase,
    targets,
    calls,
    sockets,
    target: (id) => ({ id, type: 'page', webSocketDebuggerUrl: `${wsBase()}/devtools/page/${id}` }),
    close: () => new Promise((r) => {
      for (const s of sockets) s.destroy();
      server.closeAllConnections?.();
      server.close(() => r());
    }),
  };
}
