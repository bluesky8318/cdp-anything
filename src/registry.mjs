// registry.mjs — 注册表与端口分配
// 两层注册表：内置 patterns/registry.json（仓库审核的契约）+ 用户 ~/.cdpa/registry.json（本机映射表）
// 同名时用户覆盖内置。端口段 9300-9399，一 app 一固定端口；被占时范围内顺延并回写（不随机）
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { BUILTIN_DIR, LOCAL_DIR, resolveBinary } from './pattern.mjs';

export const PORT_MIN = 9300;
export const PORT_MAX = 9399;
export const USER_REGISTRY_FILE = path.join(os.homedir(), '.cdpa', 'registry.json');

// ---- 读取 ----

export function builtinEntries() {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, 'registry.json'), 'utf8'));
    return (r.clis ?? []).map((c) => ({ ...c, source: 'builtin' }));
  } catch { return []; }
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

// 注册用户 app：前提是本地 pattern 已探索生成（文件级校验 + binary 可解析）
// 有活动会话且是该 app 时顺跑 doctor，全绿才放行；否则要求 pattern 至少有检查点并提示先 doctor
export async function registerApp(name, { port = null, doctorFn = null } = {}) {
  const localFile = path.join(LOCAL_DIR, `app_${name}.md`);
  if (!fs.existsSync(localFile)) {
    throw new Error(
      `未找到本地 pattern：${localFile}\n` +
      `注册的前提是先完成该 app 的 pattern 探索生成——按 DISCOVER.md 跑 cdpa discover，验证后把 pattern 放到 ~/.cdpa/patterns/ 再注册。`,
    );
  }
  // 文件级校验
  const { validateAppPattern } = await import('./validate.mjs');
  const { errors } = validateAppPattern(localFile, { enforceName: false });
  if (errors.length > 0) {
    throw new Error(`pattern 未通过格式校验，先修复再注册：\n- ${errors.join('\n- ')}`);
  }
  // 真机校验：有会话且是它 → doctor 全绿才注册
  if (doctorFn) {
    const report = await doctorFn();
    if (!report.allGreen) {
      throw new Error(`doctor ${report.passed}/${report.total} 未全绿——注册要求至少一次真机全绿验证。先修复 pattern 再试。`);
    }
  }
  // 端口：指定优先，否则自动分配
  const reserved = reservedPorts();
  if (port && reserved.has(port) && !allEntries().some((e) => e.name === name && Number(e.port) === port)) {
    throw new Error(`端口 ${port} 已被其他 app 预留（registry）。换一个或省略 --port 自动分配。`);
  }
  const { port: finalPort, drifted } = await pickPort(port ?? null, {
    reserved,
    isTaken: isPortTaken,
  });
  const reg = readUserRegistry();
  reg.apps ??= {};
  const prev = reg.apps[name];
  let resolvedBinary = null;
  try { resolvedBinary = resolveBinary({ binary: (await import('./validate.mjs')).validateAppPattern(localFile, { enforceName: false }).meta.binary, app: name }); } catch { /* 探索期可暂缺，apps 时再兜底 */ }
  reg.apps[name] = {
    port: finalPort,
    ...(resolvedBinary ? { binary: resolvedBinary } : { binary: path.parse(localFile).name }),
    registeredAt: prev?.registeredAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...(drifted && prev?.port ? { portNote: `注册端口 ${prev.port} 被占，顺延至 ${finalPort}` } : {}),
  };
  writeUserRegistry(reg);
  return { name, port: finalPort, drifted, preferred: port ?? null, file: localFile };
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

// 全部注册条目 + 在线状态（CDP 探活；在线 = 现在就能 attach）
export async function appsWithStatus({ timeoutMs = 600 } = {}) {
  const entries = allEntries();
  return Promise.all(entries.map(async (e) => {
    let status = 'offline';
    let browser = '';
    try {
      const { probeVersion } = await import('./cdp.mjs');
      const v = await probeVersion(Number(e.port), { timeoutMs });
      status = 'online';
      browser = v.Browser ?? '';
    } catch { /* 离线 */ }
    // pattern 位置提示（本地 > 内置）
    const localFile = path.join(LOCAL_DIR, `app_${e.name}.md`);
    const patternFile = fs.existsSync(localFile) ? localFile : path.join(BUILTIN_DIR, `app_${e.name}.md`);
    const hasPattern = fs.existsSync(patternFile);
    let binary = e.binary ?? null;
    if (!binary && hasPattern) {
      try { binary = resolveBinary({ binary: loadBinaryOnly(patternFile), app: e.name }); } catch { binary = null; }
    }
    return { name: e.name, port: Number(e.port), status, browser, source: e.source, verified: e.verified_app_version ?? e.verified ?? null, hasPattern, binary };
  }));
}

// 只读 frontmatter 的 binary 字段（避免整个 pattern 加载的开销与耦合）
function loadBinaryOnly(file) {
  const text = fs.readFileSync(file, 'utf8').slice(0, 4000);
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/m);
  if (!m) return {};
  const b = {};
  let current = null;
  for (const line of m[1].split(/\r?\n/)) {
    const km = line.match(/^(\w+):\s*(.*)$/);
    if (km) { current = km[1] === 'binary' ? 'binary' : null; continue; }
    const child = line.match(/^\s+(darwin|linux|win):\s*(\[.*\])\s*$/);
    if (child && current === 'binary') { try { b[child[1]] = JSON.parse(child[2]); } catch { /* 忽略 */ } }
  }
  return b;
}
