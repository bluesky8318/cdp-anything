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

  static async connect(wsUrl, { openTimeoutMs = 0 } = {}) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      // openTimeoutMs > 0 时握手也计时：对端接了 TCP 却不完成握手，不能把调用方挂死
      let timer = null;
      if (openTimeoutMs > 0) {
        timer = setTimeout(() => {
          try { ws.close(); } catch { /* 还没打开则忽略 */ }
          reject(new Error(`WebSocket 握手超时（${openTimeoutMs}ms）：${wsUrl}`));
        }, openTimeoutMs);
      }
      const settle = (fn) => (arg) => {
        if (timer) clearTimeout(timer);
        fn(arg);
      };
      ws.addEventListener('open', settle(resolve), { once: true });
      ws.addEventListener('error', settle(() => reject(new Error(`WebSocket 连接失败：${wsUrl}`))), { once: true });
      // 握手前就被对端关闭：以前既不 open 也不 error，调用方会一直等
      ws.addEventListener('close', settle(() => reject(new Error(`WebSocket 连接被关闭：${wsUrl}`))), { once: true });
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

// 便捷：按 id/url/title 从 targets 里挑主操作对象。
// 规则：① 精确匹配（id / 完整 url / 完整 title）恰好 1 个 → 用它；
// ② 精确匹配到多个 → 歧义，报错并列出候选（同一 title 可能被多个 target 共用，
//    例如小米云服务的「云相册」与「设置」两个 webview 都叫 Xiaomi Cloud）；
// ③ 没有精确匹配 → 按 url / title 的「包含」匹配，恰好 1 个才用，多个同样报歧义；
// ④ 都没有 → 找不到。
// 想避开 title 歧义：--target 给 url 片段（如 entries/gallery.html）或 target id。
const labelOf = (t) => '[' + t.type + '] ' + (t.title || '(无标题)') + '  ' + (t.url || '');
// 歧义错误带上候选：pattern 声明了过滤 / 决胜规则时，由 pickTargetRanked 接着选
const ambiguous = (message, candidates) => Object.assign(new Error(message), { code: 'AMBIGUOUS_TARGET', candidates });
const ambiguousMessage = (ref, candidates, how) => 'target「' + ref + '」有歧义：' + candidates.length + ' ' + how + '：\n' + candidates.map(labelOf).join('\n');

// 匹配本身（纯函数）：→ { chosen } 唯一命中；{ candidates, how } 歧义；找不到直接抛
function matchRef(targets, ref) {
  if (!ref) {
    const pages = targets.filter((t) => t.type === 'page');
    if (pages.length === 0) throw new Error('没有 type=page 的 target；用 cdpa.mjs targets 查看');
    return { chosen: pages[0] };
  }
  const exact = targets.filter(
    (t) => t.id === ref || (t.url && t.url === ref) || (t.title && t.title === ref),
  );
  if (exact.length === 1) return { chosen: exact[0] };
  if (exact.length > 1) return { candidates: exact, how: '个 target 的 title 或 url 与它完全相同。请改用 id 或 url 片段区分' };
  const loose = targets.filter(
    (t) => (t.url && t.url.includes(ref)) || (t.title && t.title.includes(ref)),
  );
  if (loose.length === 1) return { chosen: loose[0] };
  if (loose.length > 1) return { candidates: loose, how: '个 target 的 url 或 title 包含它。请写得更具体，或用 id' };
  throw new Error('找不到 target：' + ref + '（用 cdpa.mjs targets 查看全部）');
}

export function pickTarget(targets, ref) {
  const m = matchRef(targets, ref);
  if (m.chosen) return m.chosen;
  throw ambiguous(ambiguousMessage(ref, m.candidates, m.how), m.candidates);
}

// 在 target 上求一个表达式的值，整体有超时（拿不到 → fallback）。实测 Figma 126.13.7 有 Runtime.evaluate 永不返回的 target，
// 不设上限会把调用方挂死；超时后这条连接被关掉，晚到的失败不会变成 unhandled rejection
async function evalWithTimeout(target, expression, timeoutMs, fallback) {
  if (!target.webSocketDebuggerUrl) return fallback;
  let cdp = null;
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => {
      cdp?.close();
      resolve(fallback);
    }, timeoutMs);
  });
  const work = (async () => {
    cdp = await Cdp.connect(target.webSocketDebuggerUrl, { openTimeoutMs: timeoutMs });
    const value = await evalJs(cdp, expression);
    cdp.close();
    return value;
  })().catch(() => {
    cdp?.close();
    return fallback;
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// 量视口面积（innerWidth × innerHeight）：可见页 > 0，隐藏页（0×0）= 0，拿不到 = -1
export async function measureViewport(target, timeoutMs = 1500) {
  // 拿不到时给 NaN（不能给 -1：下面的「面积不为负」会把它夹成 0，和隐藏页混淆）
  const area = await evalWithTimeout(target, 'innerWidth * innerHeight', timeoutMs, Number.NaN);
  return Number.isFinite(area) ? Math.max(area, 0) : -1;
}

// pattern 的 default_target_filter 在一个 target 上求值：严格为 true 才算通过；拿不到 / 抛错 / 超时 = false
export async function probeTarget(target, expression, timeoutMs = 1500) {
  return (await evalWithTimeout(target, 'Boolean(' + expression + ')', timeoutMs, false)) === true;
}

// 同 pickTarget 的匹配规则，外加 pattern 声明的两条后续规则：
// - filter（只对 default_target 生效，调用方决定传不传）：JS 表达式，在每个命中的 target 里求值，只保留 true 的——
//   同一个 url 下有多种视图时用它指明「默认那个」（如 Figma 首页视图的 [data-testid=file-browser-desktop-header]）；
//   一个都不满足 → 报「默认 target 选不出来」（默认视图还没加载出来，或已关闭），不悄悄换窗口
// - tiebreak: viewport：还剩多个时取视口面积最大的可见 page。
// 都没声明 = pickTarget（歧义照旧报错）。
export async function pickTargetRanked(targets, ref, { filter = null, tiebreak = null, probeTimeoutMs = 1500, measure = measureViewport, probe = probeTarget } = {}) {
  const m = matchRef(targets, ref);
  let candidates = m.chosen ? [m.chosen] : m.candidates;
  if (filter && ref) {
    const probed = await Promise.all(candidates.map(async (t) => ({ t, pass: await probe(t, filter, probeTimeoutMs) })));
    candidates = probed.filter((p) => p.pass).map((p) => p.t);
    if (candidates.length === 0) {
      throw new Error(
        '默认 target 选不出来：' + probed.length + ' 个 target 匹配「' + ref + '」，但没有一个满足 pattern 的 default_target_filter（默认视图还没加载出来，或已关闭）。候选：\n' +
          probed.map((p) => labelOf(p.t)).join('\n'),
      );
    }
  }
  if (candidates.length === 1) return candidates[0];
  if (tiebreak !== 'viewport') throw ambiguous(ambiguousMessage(ref, candidates, m.how), candidates);
  const sized = await Promise.all(candidates.map(async (t) => ({ t, area: await measure(t, probeTimeoutMs) })));
  const visible = sized.filter((s) => s.area > 0);
  if (visible.length === 0) {
    throw new Error(
      'target「' + ref + '」有歧义：' + candidates.length + ' 个 target 匹配，但没有一个可见（视口 0×0 或不回应）。请用 id 指定：\n' +
        candidates.map(labelOf).join('\n'),
    );
  }
  const largest = Math.max(...visible.map((s) => s.area));
  const best = visible.filter((s) => s.area === largest);
  if (best.length > 1) {
    throw new Error(
      'target「' + ref + '」有歧义：' + best.length + ' 个可见 target 的视口一样大（' + largest + '）。请用 id 指定：\n' +
        best.map((s) => labelOf(s.t)).join('\n'),
    );
  }
  return best[0].t;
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
