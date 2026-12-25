// registry.mjs — 注册表与端口分配
// 两层注册表：内置 patterns/registry.json（仓库审核的契约）+ 用户 ~/.cdp-anything/registry.json（本机映射表）
// 同名时用户覆盖内置。端口段 9300-9399，一 app 一固定端口；被占时范围内顺延并回写（不随机）
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { BUILTIN_DIR, LOCAL_DIR, loadPattern, resolveBinary } from './pattern.mjs';
import { REGISTRY_FILE } from './paths.mjs';
import { classifyHealth, DEFAULT_PROXY, getHealth } from './webaccess.mjs';

export const PORT_MIN = 9300;
export const PORT_MAX = 9399;
export const USER_REGISTRY_FILE = REGISTRY_FILE;

// ---- 读取 ----

export function builtinEntries() {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, 'registry.json'), 'utf8'));
    return (r.clis ?? []).map((c) => ({ ...c, source: 'builtin' }));
  } catch { return []; }
}

// 实测打不开调试口、本项目不支持的软件（只走 CDP：不换通道硬绕）——登记在内置 registry.json 的 unsupported 数组
export function unsupportedApps() {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, 'registry.json'), 'utf8'));
    return Array.isArray(r.unsupported) ? r.unsupported : [];
  } catch { return []; }
}

// 按名字对上不支持的软件：slug / 中文名 / bundle id 都认（不分大小写）；对不上返回 null
export function findUnsupported(ref, { list = unsupportedApps() } = {}) {
  const key = String(ref ?? '').trim().toLowerCase();
  if (!key) return null;
  return list.find((u) => [u.slug, u.name, u.bundle_id].some((v) => typeof v === 'string' && v.toLowerCase() === key)) ?? null;
}

function readUserRegistry() {
  try { return JSON.parse(fs.readFileSync(USER_REGISTRY_FILE, 'utf8')); } catch { return { apps: {} }; }
}

function writeUserRegistry(reg) {
  fs.mkdirSync(path.dirname(USER_REGISTRY_FILE), { recursive: true });
  fs.writeFileSync(USER_REGISTRY_FILE, JSON.stringify(reg, null, 2));
}

export function userEntries() {
  const reg = readUserRegistry();
  return Object.entries(reg.apps ?? {}).map(([name, e]) => ({ name, ...e, source: 'user' }));
}

// 合并两层：同名用户赢
export function allEntries() {
  const map = new Map();
  for (const e of builtinEntries()) map.set(e.name, e);
  for (const e of userEntries()) map.set(e.name, { ...map.get(e.name), ...e });
  return [...map.values()];
}

export function reservedPorts() {
  return new Set(allEntries().map((e) => Number(e.port)).filter(Boolean));
}

// ---- 端口 ----

// 纯函数（便于测试）：优先用 preferred；被预留/被占用则从 preferred 向后顺延（保持端口稳定），
// 到段尾再回头补段首空洞；全满抛错
export function pickPort(preferred, { reserved = new Set(), isTaken = async () => false } = {}) {
  const hasPreferred = preferred && preferred >= PORT_MIN && preferred <= PORT_MAX;
  const candidates = [];
  if (hasPreferred) candidates.push(preferred);
  for (let p = hasPreferred ? preferred + 1 : PORT_MIN; p <= PORT_MAX; p++) candidates.push(p);
  if (hasPreferred) for (let p = PORT_MIN; p < preferred; p++) candidates.push(p);
  return (async () => {
    for (const p of candidates) {
      if (p !== preferred && reserved.has(p)) continue; // 别的 app 的注册端口，跳过（preferred 自己的除外）
      // eslint-disable-next-line no-await-in-loop
      if (!(await isTaken(p))) return { port: p, drifted: p !== preferred };
    }
    throw new Error(`${PORT_MIN}-${PORT_MAX} 段内没有可用端口（全部被预留或占用）。`);
  })();
}

// 真实探测：TCP 能连上 = 端口被占（无论是不是 CDP）
export function isPortTaken(port, { timeoutMs = 400 } = {}) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(timeoutMs, () => { s.destroy(); resolve(false); });
  });
}

// ---- 注册 ----

// 注册 app（两种型别走两条路）
//   桌面 app（direct）：前提是本地 pattern 已探索生成（文件级校验 + binary 可解析）；有 doctorFn 时全绿才放行
//   浏览器（backend: web-access）：定位数据目录 → 远程调试已开 → 经 web-access 申请授权 → 临时 tab 上 doctor 全绿 → 写注册表
export async function registerApp(name, { port = null, doctorFn = null } = {}) {
  port = port === null || port === undefined || port === '' ? null : Number(port);
  if (port !== null && !(Number.isInteger(port) && port >= 1 && port <= 65535)) throw new Error('--port 必须是 1-65535 的整数。');
  const localFile = path.join(LOCAL_DIR, `app_${name}.md`);
  const pattern = loadPattern(name);
  const isBrowser = pattern?.meta?.backend === 'web-access';
  if (!fs.existsSync(localFile) && !isBrowser) {
    throw new Error(
      `未找到本地 pattern：${localFile}\n` +
      `注册的前提是先完成该 app 的 pattern 探索生成——按 DISCOVER.md 跑 cdpa.mjs discover，验证后把 pattern 放到 ~/.cdp-anything/patterns/ 再注册。`,
    );
  }
  // 文件级校验（浏览器型可用内置 pattern）
  const { validateAppPattern } = await import('./validate.mjs');
  const file = fs.existsSync(localFile) ? localFile : pattern.file;
  const { errors, meta } = validateAppPattern(file, { enforceName: false });
  if (errors.length > 0) {
    throw new Error(`pattern 未通过格式校验，先修复再注册：\n- ${errors.join('\n- ')}`);
  }
  if (isBrowser) return registerBrowser(name, pattern, meta);
  // 真机校验：有会话且是它 → doctor 全绿才注册
  if (doctorFn) {
    const report = await doctorFn();
    if (!report.allGreen) {
      throw new Error(`doctor ${report.passed}/${report.total} 未全绿——注册要求至少一次真机全绿验证。先修复 pattern 再试。`);
    }
  }
  // 端口：指定优先，否则自动分配
  // 段外的显式 --port = 外部固定端口（由启动参数决定，如别的工具以 --remote-debugging-port=9223 拉起的 app）：按原样登记，不顺延
  const reserved = reservedPorts();
  const external = port !== null && (port < PORT_MIN || port > PORT_MAX);
  const owner = port && reserved.has(port) ? allEntries().find((e) => Number(e.port) === port) : null;
  if (owner && owner.name !== name) {
    // 两个 app 不能共用一个调试端口；外部固定端口由 app 自己决定、换不了——多半是同一个 app 被重复登记
    throw new Error(
      `端口 ${port} 已登记给「${owner.name}」（registry）——两个 app 不能共用一个调试端口。` +
      (external ? `这是 app 自己决定的端口：如果其实就是同一个 app，直接 cdpa.mjs use ${owner.name}；否则核对 pattern 里的 port。` : '换一个或省略 --port 自动分配。'),
    );
  }
  let finalPort = port;
  let drifted = false;
  if (!external) ({ port: finalPort, drifted } = await pickPort(port ?? null, { reserved, isTaken: isPortTaken }));
  const reg = readUserRegistry();
  reg.apps ??= {};
  const prev = reg.apps[name];
  let resolvedBinary = null;
  try { resolvedBinary = resolveBinary({ binary: meta.binary, app: name }); } catch { /* 探索期可暂缺：登记 null，launch 时再解析并报错——绝不把目录或文件名当可执行文件 */ }
  reg.apps[name] = {
    port: finalPort,
    binary: resolvedBinary,
    ...(meta.attach_only === true ? { attach_only: true } : {}), // 离线提示要知道这个端口不是 cdpa 开的
    registeredAt: prev?.registeredAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(external ? { external: true, portNote: `外部固定端口 ${finalPort}：不在 ${PORT_MIN}-${PORT_MAX} 段内，按原样登记、不顺延` }
      : drifted && prev?.port ? { portNote: `注册端口 ${prev.port} 被占，顺延至 ${finalPort}` } : {}),
  };
  writeUserRegistry(reg);
  return { name, port: finalPort, drifted, external, preferred: port ?? null, file: localFile };
}

// 浏览器型注册：doctor 全绿才写注册表（失败不写）。注册表条目没有固定端口——端口由浏览器每次启动时写进 DevToolsActivePort
async function registerBrowser(name, pattern, meta) {
  const { detectRemoteDebugging, ensureConnected, findWebAccessDir, resolveDataDir } = await import('./browser.mjs');
  const { runDoctor } = await import('./doctor.mjs');
  const dataDir = resolveDataDir(meta);
  const proxy = meta.proxy ?? DEFAULT_PROXY;
  // 预检只读文件 + TCP 探测：远程调试没开就别去申请授权（申请了也连不上）
  if (!(await detectRemoteDebugging(dataDir))) {
    throw new Error(
      `「${name}」未开启远程调试（${path.join(dataDir, 'DevToolsActivePort')} 不存在，或其中的端口没有在监听）。\n` +
      `请先在该浏览器的地址栏打开 ${meta.inspect_url ?? 'chrome://inspect/#remote-debugging'}，勾选「Allow remote debugging for this browser instance」，再重试。`,
    );
  }
  const conn = await ensureConnected({ proxy, dataDir, waDir: findWebAccessDir() });
  const report = await runDoctor(pattern, { conn: { backend: 'web-access', proxy, app: name } });
  if (!report.allGreen) {
    throw new Error(`doctor ${report.passed}/${report.total} 未全绿——注册要求一次真机全绿验证（未写入注册表）。先排查上面的失败项再试。`);
  }
  const reg = readUserRegistry();
  reg.apps ??= {};
  const prev = reg.apps[name];
  reg.apps[name] = {
    backend: 'web-access',
    proxy,
    dataDir,
    registeredAt: prev?.registeredAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString(),
    verified_app_version: meta.verified_app_version ?? null,
  };
  writeUserRegistry(reg);
  return { name, backend: 'web-access', proxy, dataDir, source: pattern.source, report, reused: conn.reused };
}

export function unregisterApp(name) {
  const reg = readUserRegistry();
  if (!reg.apps?.[name]) throw new Error(`「${name}」不在用户注册表中（内置 pattern 无需注销）。`);
  delete reg.apps[name];
  writeUserRegistry(reg);
}

// launch 端口漂移回写：仅用户注册条目回写；内置条目的漂移只记录在本地 registry 备查
export function recordPortDrift(name, port) {
  const reg = readUserRegistry();
  reg.apps ??= {};
  const prev = reg.apps[name];
  reg.apps[name] = {
    ...(prev ?? { binary: name, registeredAt: new Date().toISOString() }),
    port,
    updatedAt: new Date().toISOString(),
    ...(prev?.port && prev.port !== port ? { portNote: `注册端口 ${prev.port} 被占，顺延至 ${port}` } : {}),
  };
  writeUserRegistry(reg);
}

// ---- 状态 ----

// 全部注册条目 + 在线状态。direct：CDP 探活（在线 = 现在就能 attach）；web-access：/health 的 connected（只读，不弹窗）
export async function appsWithStatus({ timeoutMs = 600 } = {}) {
  const entries = allEntries();
  return Promise.all(entries.map(async (e) => {
    // pattern 位置提示（本地 > 内置）
    const localFile = path.join(LOCAL_DIR, `app_${e.name}.md`);
    const patternFile = fs.existsSync(localFile) ? localFile : path.join(BUILTIN_DIR, `app_${e.name}.md`);
    const hasPattern = fs.existsSync(patternFile);
    const verified = e.verified_app_version ?? e.verified ?? null;
    if (e.backend === 'web-access') {
      const proxy = e.proxy ?? DEFAULT_PROXY;
      let status = 'offline';
      let detail = 'proxy 未运行';
      let browser = '';
      try {
        const c = classifyHealth(await getHealth({ proxy, timeoutMs }));
        status = c.usable ? 'online' : 'offline';
        detail = c.detail;
        browser = c.browser;
      } catch { /* 未运行：detail 保持「proxy 未运行」 */ }
      return { name: e.name, port: null, backend: 'web-access', proxy, status, browser, detail, source: e.source, verified, hasPattern, binary: null, installed: null }; // 浏览器本体不经 binary 探测
    }
    let status = 'offline';
    let browser = '';
    try {
      const { probeVersion } = await import('./cdp.mjs');
      const v = await probeVersion(Number(e.port), { timeoutMs });
      status = 'online';
      browser = v.Browser ?? '';
    } catch { /* 离线 */ }
    // 注册表条目的 binary 字段是名称路由的 app 名（不是路径），不能拿来探测存在性——候选一律来自 pattern。
    // installed = pattern 的 binary 候选在本机是否有「存在且是文件」的命中（resolveBinary 内建该判定，一套逻辑三平台）；
    // pattern 缺失 → null（无从判断）；web-access → null（不探测浏览器本体）
    let installed = null;
    let binary = null;
    if (hasPattern) {
      try { binary = resolveBinary({ binary: loadBinaryOnly(patternFile), app: e.name }); installed = true; } catch { installed = false; }
    }
    return { name: e.name, port: Number(e.port), backend: 'direct', status, browser, source: e.source, verified, hasPattern, binary, installed };
  }));
}

// 只读 frontmatter 的 binary 字段（避免整个 pattern 加载的开销与耦合）。值是项目 frontmatter 的宽松标量
//（路径可以不带引号），不能用 JSON.parse——实测 `darwin: [/Applications/Doubao.app/…]` 会炸；
// 两种写法都认：内联数组 `darwin: [a, b]` 与列表项 `darwin:` + `  - a`
function loadBinaryOnly(file) {
  const text = fs.readFileSync(file, 'utf8').slice(0, 4000);
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (!m) return {};
  const b = {};
  let section = null; // 'binary' —— 正在读 binary 块
  let platform = null; // 正在读哪个平台的候选列表
  const clean = (x) => x.trim().replace(/^["']+|["']+$/g, '');
  const parseList = (v) => (v.startsWith('[') ? v.slice(1, -1).split(',').map(clean).filter((x) => x !== '') : [clean(v)]);
  for (const line of m[1].split(/\r?\n/)) {
    const km = line.match(/^(\w+):\s*(.*)$/);
    if (km) { section = km[1] === 'binary' ? 'binary' : null; platform = null; continue; }
    if (section !== 'binary') continue;
    const child = line.match(/^\s+(darwin|linux|win):\s*(.*)$/);
    if (child) { platform = child[1]; b[platform] = []; const v = child[2].trim(); if (v) b[platform].push(...parseList(v)); continue; }
    const item = line.match(/^\s+-\s*(.+)$/);
    if (item && platform) b[platform].push(clean(item[1]));
  }
  return b;
}
