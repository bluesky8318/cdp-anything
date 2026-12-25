// pattern.mjs — pattern 加载与解析：frontmatter（含一层嵌套与 inline 数组）+ check 块
// 型别的单一真源是文件名前缀：app_* 为应用型，site_* 为站点型
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PATTERNS_DIR, expandHome, platformKey } from './paths.mjs';

export const BUILTIN_DIR = path.resolve(import.meta.dirname, '../patterns');
export const LOCAL_DIR = PATTERNS_DIR;

function parseScalar(v) {
  // 行尾注释（如「attach_only: false  # 说明」）：非引号/容器开头的值从第一个「 #」截断；URL 里的 # 前没有空白，不受影响
  let t = v.trim();
  if (!/^["[{]/.test(t)) t = t.replace(/\s+#.*$/, '').trim();
  try { return JSON.parse(t); } catch { /* 非 JSON 则按字符串 */ }
  if (/^\[.*\]$/.test(t)) {
    // 规范示例的写法：[/path/a, /path/b]（元素不加引号）→ 按逗号拆成数组；单个元素也是数组，不能变成字符串
    return t.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  }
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
  let listPlatform = null; // 子键值为空时的列表项平台（如 binary: → win: → - path）
  for (const line of m[1].split(/\r?\n/)) {
    if (blockBuf !== null) {
      if (/^\s+\S/.test(line)) { blockBuf.push(line.trim()); continue; }
      meta[currentKey] = blockBuf.join('\n');
      blockBuf = null;
    }
    if (!line.trim() || line.trim().startsWith('#')) continue;
    // 缩进子键（一层嵌套，如 binary: 下的 darwin:/linux:/win:）
    const child = line.match(/^\s+([A-Za-z_][\w-]*):\s*(.*)$/);
    if (child && currentKey && meta[currentKey] && typeof meta[currentKey] === 'object' && !Array.isArray(meta[currentKey])) {
      meta[currentKey][child[1]] = parseScalar(child[2]);
      listPlatform = child[2].trim() === '' ? child[1] : null;
      continue;
    }
    // 子键下的列表项（如 binary: → win: → "  - C:/.../chrome.exe"）
    const item = line.match(/^\s+-\s*(.+)$/);
    if (item && currentKey && listPlatform && meta[currentKey]?.[listPlatform] !== undefined) {
      const cur = meta[currentKey][listPlatform];
      const arr = Array.isArray(cur) ? cur : (cur === '' ? [] : [cur]);
      arr.push(parseScalar(item[1]));
      meta[currentKey][listPlatform] = arr;
      continue;
    }
    const km = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!km) continue;
    const [, key, rest] = km;
    listPlatform = null;
    if (rest === '|') { currentKey = key; blockBuf = []; continue; }
    if (rest === '') { currentKey = key; meta[key] ??= {}; continue; }
    meta[key] = parseScalar(rest);
    currentKey = key;
  }
  if (blockBuf !== null) meta[currentKey] = blockBuf.join('\n');
  return { meta, body: text.slice(m[0].length) };
}

// ```check 围栏块：eval + expect（expect 为 JSON，解析失败按字符串）
// 检查点名三级取值：围栏里的 name: → 围栏上方最近的 markdown 标题（该标题下只挂这一个检查点时）→ check-N
export function parseChecks(body) {
  const blocks = [];
  const re = /```check[ \t]*\r?\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(body))) {
    const fields = {};
    for (const line of m[1].split(/\r?\n/)) {
      const km = line.match(/^(\w+):\s*(.*)$/);
      if (km) fields[km[1]] = km[2];
    }
    if (fields.eval) blocks.push({ fields, heading: nearestHeading(body, m.index) });
  }
  const perHeading = new Map();
  for (const b of blocks) if (b.heading) perHeading.set(b.heading, (perHeading.get(b.heading) ?? 0) + 1);
  return blocks.map((b, i) => {
    let expect = b.fields.expect;
    try { expect = JSON.parse(b.fields.expect ?? 'true'); } catch { /* 保留字符串 */ }
    const named = b.fields.name?.trim() || (b.heading && perHeading.get(b.heading) === 1 ? b.heading : null);
    return { name: named ?? `check-${i + 1}`, eval: b.fields.eval, expect };
  });
}

// 围栏上方最近的 markdown 标题文本（去掉尾部 # 与 {#id}）；没有标题则 null
function nearestHeading(body, index) {
  let last = null;
  for (const h of body.slice(0, index).matchAll(/^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*\r?$/gm)) {
    last = h[1].replace(/[ \t]+\{#[^}]*\}[ \t]*$/, '').trim();
  }
  return last;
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

// 候选统一成形：数组（单个字符串也接受）→ 过滤掉空与非字符串
function candidatesOf(raw) {
  return (Array.isArray(raw) ? raw : [raw]).filter((p) => typeof p === 'string' && p.trim() !== '');
}

// 解析 binary 平台候选数组 → 第一个「存在且是文件」的路径；没有命中返回 null（非抛出版，方案四信号链用）。
// 候选里的 ~ / %LOCALAPPDATA% / %APPDATA% 等占位符先展开（与 data_dir 同一套 expandHome）。
// 只有「存在且是文件」才算命中——目录（如 /）不算
export function findBinary(meta, { platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const key = platformKey(platform);
  for (const raw of candidatesOf(meta?.binary?.[key])) {
    const p = expandHome(raw, { home, env });
    try { if (fs.statSync(p).isFile()) return p; } catch { /* 不存在或不可读：看下一个 */ }
  }
  return null;
}

// 解析 data_dir 平台候选 → 第一个存在的目录（展开 ~ 与 %LOCALAPPDATA% / %APPDATA% 等占位符后返回绝对路径）；没有命中返回 null。
// 通用「装过/用过」信号（方案四）：只判目录存在，不要求 Local State——那是浏览器身份层的判据，
// 桌面 app 的数据目录没有它（2026-12-25 实测：Doubao/MiniMax 有，WorkBuddy/ZCode/Figma 没有）
export function findDataDir(meta, { platform = process.platform, home = os.homedir(), env = process.env } = {}) {
  const key = platformKey(platform);
  for (const p of candidatesOf(meta?.data_dir?.[key])) {
    const dir = path.resolve(expandHome(p, { home, env }));
    try { if (fs.statSync(dir).isDirectory()) return dir; } catch { /* 不存在：看下一个 */ }
  }
  return null;
}

// launch / 注册用的解析：找不到就抛带指引的错（错误文案被 binary.test.mjs 断言，改动要同步）
export function resolveBinary(meta) {
  const hit = findBinary(meta);
  if (hit) return hit;
  const key = platformKey();
  const candidates = candidatesOf(meta?.binary?.[key]);
  throw new Error(
    `在 ${key} 上找不到 ${meta?.app ?? '目标'} 的可执行文件。候选：${JSON.stringify(candidates)}。` +
    `请确认已安装；安装位置非默认时用 cdpa.mjs register ${meta?.app ?? '<app>'} --binary <可执行文件路径> 录入实测路径，或在 pattern 的 binary.${key} 里修正。`,
  );
}
