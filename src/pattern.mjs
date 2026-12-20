// pattern.mjs — pattern 加载与解析：frontmatter（含一层嵌套与 inline 数组）+ check 块
// 型别的单一真源是文件名前缀：app_* 为应用型，site_* 为站点型
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const BUILTIN_DIR = path.resolve(import.meta.dirname, '../patterns');
export const LOCAL_DIR = path.join(os.homedir(), '.cdpa', 'patterns');

function parseScalar(v) {
  const t = v.trim();
  try { return JSON.parse(t); } catch { /* 非 JSON 则按字符串 */ }
  if (t === 'true') return true;
  if (t === 'false') return false;
  return t;
}

// 最小 frontmatter 解析：key: value / key: |（缩进块）/ key: 后跟两空格缩进子键（一层嵌套）
// 子键值为 inline JSON 数组（如 ["/Applications/X.app/..."]）
export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  let currentKey = null;
  let blockBuf = null;
  for (const line of m[1].split(/\r?\n/)) {
    if (blockBuf !== null) {
      if (/^\s+\S/.test(line)) { blockBuf.push(line.trim()); continue; }
      meta[currentKey] = blockBuf.join('\n');
      blockBuf = null;
    }
    if (!line.trim() || line.trim().startsWith('#')) continue;
    // 缩进子键（一层嵌套，如 binary: 下的 darwin:/linux:）
    const child = line.match(/^\s+([A-Za-z_][\w-]*):\s*(.*)$/);
    if (child && currentKey && meta[currentKey] && typeof meta[currentKey] === 'object' && !Array.isArray(meta[currentKey])) {
      meta[currentKey][child[1]] = parseScalar(child[2]);
      continue;
    }
    const km = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!km) continue;
    const [, key, rest] = km;
    if (rest === '|') { currentKey = key; blockBuf = []; continue; }
    if (rest === '') { currentKey = key; meta[key] ??= {}; continue; }
    meta[key] = parseScalar(rest);
    currentKey = key;
  }
  if (blockBuf !== null) meta[currentKey] = blockBuf.join('\n');
  return { meta, body: text.slice(m[0].length) };
}

// ```check 围栏块：eval + expect（expect 为 JSON，解析失败按字符串）
export function parseChecks(body) {
  const checks = [];
  const re = /```check\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(body))) {
    const fields = {};
    for (const line of m[1].split(/\r?\n/)) {
      const km = line.match(/^(\w+):\s*(.*)$/);
      if (km) fields[km[1]] = km[2];
    }
    if (fields.eval) {
      let expect = fields.expect;
      try { expect = JSON.parse(fields.expect ?? 'true'); } catch { /* 保留字符串 */ }
      checks.push({ name: fields.name ?? `check-${checks.length + 1}`, eval: fields.eval, expect });
    }
  }
  return checks;
}

export function typeOf(filename) {
  if (/^app_.+\.md$/.test(filename)) return 'app';
  if (/^site_.+\.md$/.test(filename)) return 'site';
  return null; // 前缀不对 = 非法 pattern 文件
}

// 从目录读某型的全部 pattern（含解析失败标记，不吞错）
export function loadFromDir(dir, type) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((f) => {
    if (typeOf(f) !== type) return [];
    const full = path.join(dir, f);
    if (!fs.statSync(full).isFile()) return [];
    const { meta, body } = parseFrontmatter(fs.readFileSync(full, 'utf8'));
    return [{ file: full, name: f.replace(new RegExp(`^${type}_`), '').replace(/\.md$/, ''), meta, body, checks: type === 'app' ? parseChecks(body) : [] }];
  });
}

// 本地优先合并（同名覆盖内置）
export function loadPattern(appName) {
  const local = loadFromDir(LOCAL_DIR, 'app').find((p) => p.name === appName);
  if (local) return { ...local, source: 'local' };
  const builtin = loadFromDir(BUILTIN_DIR, 'app').find((p) => p.name === appName);
  if (builtin) return { ...builtin, source: 'builtin' };
  return null;
}

export function listPatterns() {
  const seen = new Map();
  for (const p of loadFromDir(BUILTIN_DIR, 'app')) seen.set(p.name, { name: p.name, source: 'builtin', file: p.file, port: p.meta.port, verified: p.meta.verified_app_version });
  for (const p of loadFromDir(LOCAL_DIR, 'app')) seen.set(p.name, { name: p.name, source: 'local', file: p.file, port: p.meta.port, verified: p.meta.verified_app_version });
  return [...seen.values()];
}

// 解析 binary 平台候选数组 → 第一个存在的路径；都不存在则抛带指引的错
export function resolveBinary(meta) {
  const b = meta.binary ?? {};
  const platform = process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win' : 'linux';
  const candidates = b[platform] ?? [];
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error(
    `在 ${platform} 上找不到 ${meta.app ?? '目标'} 的可执行文件。候选：${JSON.stringify(candidates)}。` +
    `请确认已安装，或在 pattern 的 binary.${platform} 里修正路径。`,
  );
}
