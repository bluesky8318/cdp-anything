// cdp.mjs — CDP 连接层：HTTP 发现 + WebSocket JSON-RPC 客户端（Node 22 原生 WebSocket，零依赖）
import fs from 'node:fs';

const BASE = (port) => `http://127.0.0.1:${port}`;

// GET /json/version —— 探活；失败抛错（fail loudly）
export async function probeVersion(port, { timeoutMs = 3000 } = {}) {
  const res = await fetch(`${BASE(port)}/json/version`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`/json/version 返回 ${res.status}（端口 ${port}）`);
  return res.json();
}

// GET /json/list —— 列 targets（每个 BrowserWindow/tab 一项）
export async function listTargets(port, { timeoutMs = 3000 } = {}) {
  const res = await fetch(`${BASE(port)}/json/list`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`/json/list 返回 ${res.status}（端口 ${port}）`);
  return res.json();
}

// 单 target 的 WebSocket JSON-RPC 客户端
export class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map(); // id -> {resolve, reject}
    this.listeners = new Map(); // event -> Set(handler)
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message ?? 'CDP error'}${msg.error.data ? ': ' + msg.error.data : ''}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        this.listeners.get(msg.method)?.forEach((h) => h(msg.params));
      }
    });
    this.closed = new Promise((resolve) => ws.addEventListener('close', resolve));
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error(`WebSocket 连接失败：${wsUrl}`)), { once: true });
    });
    return new Cdp(ws);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event, handler) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(handler);
  }

  close() {
    try { this.ws.close(); } catch { /* 已断开则忽略 */ }
  }
}

// 连上某 target 并执行一段交互；结束自动断开
export async function withTarget(target, fn) {
  if (!target.webSocketDebuggerUrl) {
    throw new Error(`target「${target.title || target.id}」没有 webSocketDebuggerUrl（可能类型不支持，type=${target.type}）`);
  }
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  try {
    return await fn(cdp);
  } finally {
    cdp.close();
  }
}

// 便捷：按 id/url/title 从 targets 里挑主操作对象
export function pickTarget(targets, ref) {
  if (!ref) {
    const pages = targets.filter((t) => t.type === 'page');
    if (pages.length === 0) throw new Error('没有 type=page 的 target；用 cdpa.mjs targets 查看');
    return pages[0];
  }
  const hit = targets.find(
    (t) => t.id === ref || (t.url && t.url === ref) || (t.title && t.title === ref),
  );
  if (!hit) throw new Error(`找不到 target：${ref}（用 cdpa.mjs targets 查看全部）`);
  return hit;
}

// Runtime.evaluate 包装：returnByValue + awaitPromise，异常转 throw
export async function evalJs(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(`eval 异常：${d.exception?.description ?? d.text ?? '未知'}`);
  }
  return r.result?.value;
}

// 截图到文件（Page.captureScreenshot → base64 → write）
export async function screenshotToFile(cdp, outPath) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(outPath, Buffer.from(r.data, 'base64'));
  return outPath;
}
