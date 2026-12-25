// pipedaemon.mjs — 管道桥接进程（pattern 声明 `transport: pipe` 时用）
//
// 有些 app（Figma 126.1.2 起）会静默丢弃 --remote-debugging-port，但仍认 --remote-debugging-pipe：
// 它不开 TCP 端口，而是要求「以子进程方式启动它，并由父进程持有两条管道」（子进程 fd 3 读 /
// fd 4 写，消息 = JSON + '\0'）。本进程就是那个父进程：cdpa.mjs launch 把它拉起来并常驻，它
//   ① 以子进程方式启动 app（追加 --remote-debugging-pipe）；
//   ② 在 127.0.0.1:<注册端口> 上模拟 DevTools 端点：/json/version、/json/list、
//      /devtools/page/<targetId>、/devtools/browser/<id>；
//   ③ 把每条 WebSocket 连接用 Target.attachToTarget（flatten）+ sessionId 转进管道。
// 对 cdp.mjs / resolve / doctor / keys 等模块来说，它与真正的调试端口没有区别。
//
// 安全面与调试端口等价：只监听 127.0.0.1；拒绝带 Origin 的连接与非本机 Host（网页发起的
// WebSocket、DNS 重绑定都打不进来）。桥接进程退出 = 管道断开，所以不要手杀它——用完 cdpa.mjs detach 解绑（实例与桥接进程都常驻）。

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const OP = { CONT: 0x0, TEXT: 0x1, BINARY: 0x2, CLOSE: 0x8, PING: 0x9, PONG: 0xa };
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const REQUEST_TIMEOUT_MS = 10000;
/** 单条消息上限：CDP 的截图、DOM 快照能到几十 MB。 */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

// ---------- WebSocket 帧编解码（RFC 6455；服务端只需要文本帧 + 控制帧） ----------

export function encodeFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x80 | opcode, data.length]);
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  return Buffer.concat([header, data]);
}

/** 从字节流里切出完整的帧；不完整的尾巴原样返回，等下一块数据。 */
export function decodeFrames(input) {
  let buf = input;
  const frames = [];
  while (buf.length >= 2) {
    const fin = (buf[0] & 0x80) !== 0;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let length = buf[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buf.length < 4) break;
      length = buf.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buf.length < 10) break;
      const big = buf.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE_BYTES)) throw new Error('WebSocket 帧超过上限');
      length = Number(big);
      offset = 10;
    }
    const maskLength = masked ? 4 : 0;
    if (buf.length < offset + maskLength + length) break;
    let payload = buf.subarray(offset + maskLength, offset + maskLength + length);
    if (masked) {
      const mask = buf.subarray(offset, offset + 4);
      const copy = Buffer.from(payload);
      for (let i = 0; i < copy.length; i += 1) copy[i] ^= mask[i & 3];
      payload = copy;
    }
    buf = buf.subarray(offset + maskLength + length);
    frames.push({ fin, opcode, payload });
  }
  return { frames, rest: buf };
}

/** 把分片帧拼回完整消息。 */
export class MessageAssembler {
  constructor() {
    this.parts = [];
    this.size = 0;
    this.type = 0;
  }

  /** 喂一帧，返回这一帧凑齐的消息（0 或 1 条：{ opcode, data }）。 */
  push(frame) {
    if (frame.opcode >= 0x8) return [{ opcode: frame.opcode, data: frame.payload }];
    if (frame.opcode === OP.CONT) {
      if (this.type === 0) throw new Error('WebSocket 续帧没有起点');
    } else if (frame.opcode === OP.TEXT || frame.opcode === OP.BINARY) {
      if (this.type !== 0) throw new Error('上一条分片消息还没结束');
      this.type = frame.opcode;
    } else {
      throw new Error(`不支持的 WebSocket 操作码 ${frame.opcode}`);
    }
    this.parts.push(frame.payload);
    this.size += frame.payload.length;
    if (this.size > MAX_MESSAGE_BYTES) throw new Error('WebSocket 消息超过上限');
    if (!frame.fin) return [];
    const opcode = this.type;
    const data = Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    this.type = 0;
    return [{ opcode, data }];
  }
}

/** CDP 管道协议的分帧：JSON 文本之间用 '\0' 分隔。 */
export function splitPipeMessages(input) {
  const messages = [];
  let start = 0;
  for (;;) {
    const end = input.indexOf(0, start);
    if (end === -1) break;
    messages.push(input.toString('utf8', start, end));
    start = end + 1;
  }
  return { messages, rest: input.subarray(start) };
}

/** 只认本机 Host（127.0.0.1 / localhost / [::1]，可带端口）。 */
export function isLocalHost(value) {
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(String(value ?? ''));
}

// ---------- 管道上的浏览器端点 ----------

/**
 * 包住两条管道，提供 request / send / onMessage。
 * toBrowser = 往子进程 fd 3 写；fromBrowser = 读子进程 fd 4。
 */
export function createBrowserPort(toBrowser, fromBrowser) {
  const pending = new Map();
  const handlers = new Set();
  let nextId = 1;
  let rest = Buffer.alloc(0);
  let closed = false;
  let resolveClosed;
  const closedPromise = new Promise((resolve) => { resolveClosed = resolve; });
  const settleClosed = () => {
    if (closed) return;
    closed = true;
    for (const p of pending.values()) p.reject(new Error('调试管道已关闭'));
    pending.clear();
    resolveClosed();
  };
  fromBrowser.on('data', (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    const { messages, rest: left } = splitPipeMessages(rest);
    rest = left;
    for (const text of messages) {
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        continue;
      }
      if (msg && typeof msg === 'object' && msg.id !== undefined) {
        const p = pending.get(msg.id);
        if (p) {
          pending.delete(msg.id);
          p.resolve(msg);
          continue;
        }
      }
      for (const fn of [...handlers]) {
        try {
          fn(msg);
        } catch {
          // 单个监听器出错不影响其它消息的处理
        }
      }
    }
  });
  fromBrowser.on('end', settleClosed);
  fromBrowser.on('error', settleClosed);
  toBrowser.on('error', settleClosed);
  const port = {
    closedPromise,
    get closed() {
      return closed;
    },
    send(msg) {
      if (closed) throw new Error('调试管道已关闭');
      toBrowser.write(Buffer.from(`${JSON.stringify(msg)}\0`, 'utf8'));
    },
    onMessage(fn) {
      handlers.add(fn);
      return () => handlers.delete(fn);
    },
    async request(method, params = {}, sessionId = undefined, timeoutMs = REQUEST_TIMEOUT_MS) {
      if (closed) throw new Error('调试管道已关闭');
      const id = nextId;
      nextId += 1;
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      const answer = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
      const timer = setTimeout(() => {
        const p = pending.get(id);
        if (p) {
          pending.delete(id);
          p.reject(new Error(`${method} 超过 ${timeoutMs}ms 没有回应`));
        }
      }, timeoutMs);
      port.send(msg);
      let res;
      try {
        res = await Promise.race([answer, closedPromise.then(() => { throw new Error('调试管道已关闭'); })]);
      } finally {
        clearTimeout(timer); // 管道断了提前 reject 时也要清掉计时器
      }
      if (res.error) throw new Error(res.error.message || JSON.stringify(res.error));
      return res.result ?? {};
    },
  };
  return port;
}

// ---------- 本机 DevTools 端点（HTTP + 手写 WebSocket 服务端） ----------

function closePayload(code, reason) {
  const text = Buffer.from(String(reason), 'utf8').subarray(0, 100);
  const body = Buffer.alloc(2 + text.length);
  body.writeUInt16BE(code, 0);
  text.copy(body, 2);
  return body;
}

function routeOf(pathname) {
  const m = /^\/devtools\/([^/]+)\/(.+)$/.exec(pathname);
  if (!m) return null;
  return { browser: m[1] === 'browser', targetId: m[1] === 'browser' ? undefined : m[2] };
}

/**
 * 把 browser（管道端点）包装成一个 DevTools 端点。返回 { server, listen, close, url }。
 *   GET /json/version、/json/list → 查管道；
 *   WS  /devtools/browser/<id> → 浏览器级连接（消息原样进管道）；
 *   WS  /devtools/page/<targetId>（或 iframe/worker 等）→ attach 后按 sessionId 转发。
 */
export function createBridge(browser, { port, host = '127.0.0.1', browserId = randomUUID(), log = () => {} } = {}) {
  const clients = new Set();
  const routes = new Map();
  let nextRouteId = 1;
  const pageUrl = (targetId) => `ws://${host}:${port}/devtools/page/${targetId}`;

  const send = (client, msg) => {
    if (client.done || client.socket.destroyed) return;
    client.socket.write(encodeFrame(OP.TEXT, JSON.stringify(msg)));
  };

  function closeClient(client, code = 1000, reason = '') {
    if (client.done) return;
    client.done = true;
    clients.delete(client);
    for (const [id, r] of routes) if (r.client === client) routes.delete(id);
    if (client.kind === 'page' && client.sessionId && !browser.closed) {
      browser.request('Target.detachFromTarget', { sessionId: client.sessionId }).catch(() => {});
    }
    if (!client.socket.destroyed) {
      try {
        client.socket.end(encodeFrame(OP.CLOSE, closePayload(code, reason)));
      } catch {
        client.socket.destroy();
      }
    }
  }

  function forward(client, msg) {
    const sessionId = client.kind === 'page' ? client.sessionId : msg.sessionId;
    const out = { method: msg.method, params: msg.params };
    if (sessionId) out.sessionId = sessionId;
    if (msg.id === undefined) {
      browser.send(out); // 通知：不改 id
      return;
    }
    const id = nextRouteId;
    nextRouteId += 1;
    routes.set(id, { client, origId: msg.id });
    out.id = id;
    browser.send(out);
  }

  function onClientMessage(client, data) {
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      closeClient(client, 1003, 'invalid JSON');
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') {
      if (msg && typeof msg === 'object' && msg.id !== undefined) send(client, { id: msg.id, error: { code: -32600, message: 'Invalid Request' } });
      return;
    }
    if (client.kind === 'page' && !client.sessionId) {
      client.queue.push(msg);
      return;
    }
    try {
      forward(client, msg);
    } catch (err) {
      closeClient(client, 1011, String(err.message || err).slice(0, 100));
    }
  }

  function onSocketData(client, chunk) {
    try {
      const { frames, rest } = decodeFrames(Buffer.concat([client.buf, chunk]));
      client.buf = rest;
      for (const frame of frames) {
        if (frame.opcode === OP.PING) {
          client.socket.write(encodeFrame(OP.PONG, frame.payload));
          continue;
        }
        if (frame.opcode === OP.PONG) continue;
        if (frame.opcode === OP.CLOSE) {
          if (!client.closeSent) {
            client.closeSent = true;
            client.socket.end(encodeFrame(OP.CLOSE, frame.payload));
          }
          continue;
        }
        for (const message of client.assembler.push(frame)) {
          if (message.opcode === OP.TEXT) onClientMessage(client, message.data);
          else closeClient(client, 1003, 'binary frames are not supported');
        }
      }
    } catch (err) {
      closeClient(client, 1002, String(err.message || err).slice(0, 100));
    }
  }

  async function attach(client) {
    try {
      const { sessionId } = await browser.request('Target.attachToTarget', { targetId: client.targetId, flatten: true });
      if (client.done || client.socket.destroyed) {
        browser.request('Target.detachFromTarget', { sessionId }).catch(() => {});
        return;
      }
      client.sessionId = sessionId;
      for (const msg of client.queue.splice(0)) forward(client, msg);
    } catch (err) {
      closeClient(client, 1008, String(err.message || err).slice(0, 100));
    }
  }

  browser.onMessage((msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined) {
      const r = routes.get(msg.id);
      if (!r) return;
      routes.delete(msg.id);
      if (r.client.done) return;
      if (msg.error) send(r.client, { id: r.origId, error: msg.error });
      else send(r.client, { id: r.origId, result: msg.result ?? {} });
      return;
    }
    if (typeof msg.method !== 'string') return;
    if (msg.method === 'Target.detachedFromTarget' && msg.params?.sessionId) {
      for (const c of [...clients]) if (c.sessionId === msg.params.sessionId) closeClient(c, 1001, 'target detached');
    }
    if (msg.sessionId) {
      for (const c of clients) {
        if (c.kind === 'page' && c.sessionId === msg.sessionId) send(c, { method: msg.method, params: msg.params });
        else if (c.kind === 'browser') send(c, msg);
      }
      return;
    }
    for (const c of clients) if (c.kind === 'browser') send(c, msg);
  });

  async function onRequest(req, res) {
    const reply = (status, body) => {
      const text = typeof body === 'string' ? body : JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-cache' });
      res.end(text);
    };
    if (!isLocalHost(req.headers.host) || req.headers.origin) {
      log(`拒绝一次非本机请求（host=${req.headers.host ?? '-'}）`);
      return reply(403, 'Forbidden');
    }
    const { pathname } = new URL(req.url ?? '/', `http://${host}:${port}/`);
    if (req.method !== 'GET') return reply(405, 'Method Not Allowed');
    try {
      if (pathname === '/json/version') {
        const v = await browser.request('Browser.getVersion');
        return reply(200, {
          Browser: v.product ?? '',
          'Protocol-Version': v.protocolVersion ?? '',
          'User-Agent': v.userAgent ?? '',
          'V8-Version': v.jsVersion ?? '',
          'WebKit-Version': '537.36 (@1360176725.0.0)',
          webSocketDebuggerUrl: `ws://${host}:${port}/devtools/browser/${browserId}`,
        });
      }
      if (pathname === '/json/list' || pathname === '/json/list/' || pathname === '/json') {
        const { targetInfos } = await browser.request('Target.getTargets');
        return reply(200, targetInfos.filter((t) => t.type !== 'browser').map((t) => ({
          id: t.targetId,
          type: t.type,
          title: t.title ?? '',
          url: t.url ?? '',
          devtoolsFrontendUrl: `/devtools/inspector.html?ws=${host}:${port}/devtools/page/${t.targetId}`,
          webSocketDebuggerUrl: pageUrl(t.targetId),
        })));
      }
      return reply(404, 'Unknown command');
    } catch (err) {
      return reply(500, JSON.stringify({ error: String(err.message || err) }));
    }
  }

  function onUpgrade(req, socket, head) {
    try {
      if (!isLocalHost(req.headers.host) || req.headers.origin) {
        log(`拒绝一次非本机连接（host=${req.headers.host ?? '-'}）`);
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      const key = req.headers['sec-websocket-key'];
      if (!key || String(req.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        return;
      }
      const { pathname } = new URL(req.url ?? '/', `http://${host}:${port}/`);
      const route = routeOf(pathname);
      if (!route) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      const accept = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n');
      socket.write(`Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
      socket.setNoDelay(true);
      const client = {
        socket,
        kind: route.browser ? 'browser' : 'page',
        targetId: route.targetId,
        sessionId: null,
        queue: [],
        buf: Buffer.alloc(0),
        assembler: new MessageAssembler(),
        done: false,
        closeSent: false,
      };
      clients.add(client);
      socket.on('data', (chunk) => onSocketData(client, chunk));
      socket.on('close', () => closeClient(client));
      socket.on('error', () => closeClient(client));
      if (client.kind === 'page') attach(client);
      if (head?.length) onSocketData(client, head);
    } catch (err) {
      log(`接入连接失败: ${err.message || err}`);
      socket.destroy();
    }
  }

  const server = http.createServer((req, res) => {
    onRequest(req, res).catch((err) => {
      log(`HTTP 处理出错: ${err.message || err}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.on('upgrade', onUpgrade);
  server.on('clientError', (err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  return {
    server,
    url: `http://${host}:${port}`,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          resolve();
        });
      });
    },
    close() {
      for (const c of [...clients]) {
        c.done = true;
        c.socket.destroy();
      }
      clients.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

// ---------- 常驻进程 ----------

function createLogger(file) {
  let fd = null;
  try {
    if (file) fd = fs.openSync(file, 'w', 0o600);
  } catch {
    fd = null;
  }
  const write = (prefix, msg) => {
    if (fd === null) return;
    try {
      fs.writeSync(fd, `[${new Date().toISOString()}] ${prefix}${msg}\n`);
    } catch {
      // 日志写不进去也不能影响桥接
    }
  };
  return { info: (msg) => write('', msg), error: (msg) => write('ERROR ', msg) };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 轮询到条件成立或超时；返回最后是否成立
async function waitUntil(pred, timeoutMs, stepMs = 50) {
  const deadline = Date.now() + timeoutMs;
  while (!pred() && Date.now() < deadline) await wait(stepMs);
  return pred();
}

/**
 * 启动 app 并把管道接到端口上。
 * binary 之后会追加 extraArgs 与 --remote-debugging-pipe；spawnFn 可注入（测试用）。
 */
export async function startDaemon({ binary, extraArgs = [], port, host = '127.0.0.1', logFile = null, logger = null, env = process.env, spawnFn = spawn, platform = process.platform, exitFn = (code) => process.exit(code) }) {
  if (platform === 'win32') throw new Error('transport: pipe 目前只支持 macOS / Linux（Windows 的管道句柄继承方式不同）');
  if (!binary || !Number.isInteger(port)) throw new Error('pipedaemon 需要 --port <端口> 与 -- <可执行文件>');
  const log = logger ?? createLogger(logFile);
  const child = spawnFn(binary, [...extraArgs, '--remote-debugging-pipe'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    env,
  });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  const browser = createBrowserPort(child.stdio[3], child.stdio[4]);
  const bridge = createBridge(browser, { port, host, log: (m) => log.error(m) });
  let stopping = false;
  const shutdown = async (reason) => {
    if (stopping) return;
    stopping = true;
    log.info(`退出: ${reason}`);
    try {
      await bridge.close();
    } catch {
      // 关闭失败也要继续走退出流程
    }
    // app 已经自己退了（exit 事件先于管道 end 到）就什么都不用请
    const alive = () => child.exitCode === null && child.signalCode === null;
    if (alive() && !browser.closed) {
      let accepted = false;
      try {
        await browser.request('Browser.close', {}, undefined, 2000);
        accepted = true;
      } catch {
        // app 不回应 Browser.close 时退回到 SIGTERM
      }
      // 答应了就给它时间自己收尾，别在它正常退出途中补一刀
      if (accepted && alive()) await waitUntil(() => !alive(), 2000);
    }
    if (alive()) {
      child.kill('SIGTERM');
      await waitUntil(() => !alive(), 3000);
      if (alive()) child.kill('SIGKILL');
    }
    exitFn(0);
  };
  child.once('exit', (code, signal) => {
    log.info(`app 已退出（code=${code} signal=${signal}）`);
    void shutdown('app 退出');
  });
  child.once('error', (err) => {
    log.error(`app 进程出错: ${err.message}`);
    void shutdown('app 进程出错');
  });
  browser.closedPromise.then(() => {
    if (!stopping) {
      log.info('调试管道已关闭');
      void shutdown('管道关闭');
    }
  });
  try {
    await bridge.listen();
  } catch (err) {
    log.error(`监听 ${host}:${port} 失败: ${err.message}`);
    child.kill('SIGTERM');
    throw err;
  }
  log.info(`已启动 app 并把调试管道接到 ${host}:${port}（app pid=${child.pid}）`);
  return { child, browser, bridge, log, shutdown };
}

export function parseDaemonArgs(argv) {
  const sep = argv.indexOf('--');
  const own = sep === -1 ? argv : argv.slice(0, sep);
  const rest = sep === -1 ? [] : argv.slice(sep + 1);
  const opts = { extraArgs: rest.slice(1) };
  for (let i = 0; i < own.length; i += 1) {
    const key = own[i];
    if (key === '--port' || key === '--app' || key === '--log') {
      const value = own[i + 1];
      i += 1;
      if (value === undefined) throw new Error(`pipedaemon: ${key} 缺少取值`);
      if (key === '--port') opts.port = Number(value);
      else if (key === '--app') opts.name = value;
      else opts.logFile = value;
    } else {
      throw new Error(`pipedaemon: 未知参数 ${key}`);
    }
  }
  if (rest.length === 0) throw new Error('pipedaemon: -- 之后要给出可执行文件');
  return { ...opts, binary: rest[0] };
}

export async function main(argv = process.argv.slice(2)) {
  let opts;
  let log = console.error;
  try {
    opts = parseDaemonArgs(argv);
  } catch (err) {
    process.stderr.write(`✗ ${err.message}\n用法: node pipedaemon.mjs --port <端口> --app <名> --log <文件> -- <可执行文件> [参数…]（由 cdpa.mjs launch 调用）\n`);
    return 1;
  }
  const logger = createLogger(opts.logFile);
  log = (msg) => logger.error(msg);
  if (process.platform === 'win32') {
    log('transport: pipe 目前只支持 macOS / Linux');
    return 1;
  }
  let app;
  try {
    app = await startDaemon({ ...opts, logger });
  } catch (err) {
    log(`启动失败: ${err.message}`);
    process.stderr.write(`✗ 管道桥接启动失败: ${err.message}（日志: ${opts.logFile ?? '-'}）\n`);
  }
  if (!app) return 1;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      void app.shutdown(`收到 ${signal}`);
    });
  }
  process.on('uncaughtException', (err) => {
    app.log.error(`未捕获异常: ${err?.stack || err}`);
  });
  return new Promise(() => {}); // 常驻，直到 shutdown
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then(
    (code) => {
      if (code !== undefined) process.exit(code);
    },
    (err) => {
      process.stderr.write(`✗ ${err.message}\n`);
      process.exit(1);
    },
  );
}

export default { main };