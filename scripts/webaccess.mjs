// webaccess.mjs — 浏览器后端适配层：把 cdpa 的动词翻译成 web-access proxy 的 HTTP 调用
// 全仓库只有这个文件知道 web-access 的 HTTP API——它改了 API 只改这里（docs/adr/0001 第五节）
// 依赖性质：这里的 HTTP API 以 web-access 的为准（另一个 skill 自带的本机 proxy，不是 npm 包）；提供这个 proxy 的可以是 web-access，也可以是内置同款 API 的
//   pp-ai-cli（provider，见 browser.mjs / docs/adr/0005）。只有浏览器后端经过这里；Electron 路径（direct 后端）完全不经过。
// proxy 不在 / 未连接时一律抛错，由调用方补「下一步」——不静默降级，也不回退成直连（直连会对浏览器逐命令弹授权窗）
// 默认是 web-access proxy 的默认监听地址；它换了端口（第二个实例）用 CDPA_WEB_ACCESS_PROXY 指过去，单测也靠它与本机真 proxy 隔离
export const DEFAULT_PROXY = (process.env.CDPA_WEB_ACCESS_PROXY || 'http://127.0.0.1:3456').replace(/\/+$/, '');
const CMD_TIMEOUT_MS = 30000;

function base(proxy) {
  return String(proxy ?? DEFAULT_PROXY).replace(/\/+$/, '');
}

function unreachable(url, e) {
  const code = e?.cause?.code ?? e?.code ?? '';
  const reason = code || (e?.name === 'TimeoutError' || e?.name === 'AbortError' ? '超时' : e?.message) || '未知错误';
  return new Error(`web-access proxy 不可达（${url}）：${reason}。`);
}

async function request(url, { method = 'GET', body = null, timeoutMs = CMD_TIMEOUT_MS } = {}) {
  let res;
  try {
    res = await fetch(url, { method, body, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw unreachable(url, e);
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`web-access 返回 ${res.status}（${method} ${url}）：${text.slice(0, 300)}`);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}
// usable 只认 status === 'ok' && connected === true：服务在跑 ≠ 浏览器连接有效（不信 exit 0）
export function classifyHealth(h) {
  const browser = h?.browser?.label || h?.browser?.id || '';
  if (!h || h.status !== 'ok') return { usable: false, state: 'unhealthy', browser, detail: '健康检查未通过' };
  if (h.connected === true) return { usable: true, state: 'connected', browser, detail: '已连接' };
  const state = h.connectionState || 'disconnected';
  const detail = state === 'connecting' || state === 'discovering' ? `正在连接（${state}）` : '未连接浏览器';
  return { usable: false, state, browser, detail };
}
const qs = (params) => new URLSearchParams(params).toString();

// web-access 的端点出错时多数仍返回 200 + { error }：统一翻成异常（不信 200）
function unwrap(r, what) {
  if (r && typeof r === 'object' && !Array.isArray(r) && r.error !== undefined) {
    throw new Error(`${what}失败：${typeof r.error === 'string' ? r.error : JSON.stringify(r.error)}`);
  }
  return r;
}

// GET /health —— 只读：不建浏览器连接、不触发授权弹窗。proxy 不在则抛错
export async function getHealth({ proxy = DEFAULT_PROXY, timeoutMs = 1500 } = {}) {
  return request(`${base(proxy)}/health`, { timeoutMs });
}

// 列 tab：归一成 cdpa 的 target 形状（id/type/title/url），让 pickTarget 与调用方无需分后端
export async function listTabs({ proxy = DEFAULT_PROXY } = {}) {
  const tabs = await request(`${base(proxy)}/targets`);
  if (!Array.isArray(tabs)) throw new Error(`web-access /targets 返回了非数组：${JSON.stringify(tabs).slice(0, 200)}`);
  return tabs.map((t) => ({ id: t.targetId, type: 'page', title: t.title ?? '', url: t.url ?? '' }));
}

export async function evalIn(targetId, expression, { proxy = DEFAULT_PROXY } = {}) {
  const r = unwrap(await request(`${base(proxy)}/eval?${qs({ target: targetId })}`, { method: 'POST', body: expression }), 'eval');
  return r?.value;
}

export async function clickSelector(targetId, selector, { proxy = DEFAULT_PROXY } = {}) {
  return unwrap(await request(`${base(proxy)}/click?${qs({ target: targetId })}`, { method: 'POST', body: selector }), '点击');
}

export async function clickSelectorAt(targetId, selector, { proxy = DEFAULT_PROXY } = {}) {
  return unwrap(await request(`${base(proxy)}/clickAt?${qs({ target: targetId })}`, { method: 'POST', body: selector }), '真实点击');
}

export async function clickXY(targetId, x, y, { proxy = DEFAULT_PROXY } = {}) {
  return unwrap(await request(`${base(proxy)}/clickXY?${qs({ target: targetId, x, y })}`), '坐标点击');
}

// cdpa.mjs scroll <y|top|bottom> → /scroll?y= 或 /scroll?direction=
export async function scrollPage(targetId, { y = null, direction = null } = {}, { proxy = DEFAULT_PROXY } = {}) {
  const params = { target: targetId };
  if (direction) params.direction = direction;
  else params.y = y ?? 300;
  return unwrap(await request(`${base(proxy)}/scroll?${qs(params)}`), '滚动');
}

export async function screenshotTo(targetId, file, { proxy = DEFAULT_PROXY } = {}) {
  await request(`${base(proxy)}/screenshot?${qs({ target: targetId, file })}`);
  return file;
}

export async function listFrames(targetId, { proxy = DEFAULT_PROXY } = {}) {
  return unwrap(await request(`${base(proxy)}/frames?${qs({ target: targetId })}`), '列 frame');
}

export async function newTab(url, { proxy = DEFAULT_PROXY } = {}) {
  const r = unwrap(await request(`${base(proxy)}/new`, { method: 'POST', body: url }), '新建 tab');
  if (!r?.targetId) throw new Error(`web-access /new 没有返回 targetId：${JSON.stringify(r)}`);
  return r.targetId;
}

export async function closeTab(targetId, { proxy = DEFAULT_PROXY } = {}) {
  return request(`${base(proxy)}/close?${qs({ target: targetId })}`);
}

// 边界：cdpa 不停止、不重启 web-access 的 proxy（那是它自己的维护命令的事），只复用它的连接
