// browser.mjs — 浏览器型 pattern（backend: web-access）的注册前置流程
// 定位数据目录 → 判断远程调试是否已开（只读文件 + TCP 探测，不建 WebSocket、不弹窗）→ 经 web-access 前置检查申请授权 → 验证连接
// 「申请授权」会弹一次浏览器授权窗：只在 register 时发生；其余命令只复用已有连接，绝不自己发起
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { isPortTaken } from './registry.mjs';
import { classifyHealth, getHealth, DEFAULT_PROXY } from './webaccess.mjs';

export function platformKey(platform = process.platform) {
  return platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'win' : 'linux';
}

// 展开 ~ 与 %LOCALAPPDATA%（pattern 里不写个人路径，铁律：内置 pattern 脱敏）
export function expandHome(p, { home = os.homedir(), localAppData = process.env.LOCALAPPDATA } = {}) {
  const s = String(p ?? '');
  const t = s.startsWith('~') ? home + s.slice(1) : s;
  return /^%LOCALAPPDATA%[\\/]/i.test(t) && localAppData ? localAppData + path.sep + t.replace(/^%LOCALAPPDATA%[\\/]/i, '') : t;
}

// 数据目录 = 含 Local State 的那一层（浏览器身份）。不存在就明确说「未检测到」
export function resolveDataDir(meta, { platform = process.platform, home = os.homedir(), localAppData = process.env.LOCALAPPDATA, exists = fs.existsSync } = {}) {
  const key = platformKey(platform);
  const raw = meta?.data_dir?.[key] ?? null;
  const app = meta?.app ?? '浏览器';
  if (!raw) throw new Error(`pattern「${app}」没有声明 ${key} 平台的 data_dir（用户数据目录，含 Local State 的那一层）。`);
  const dir = path.resolve(expandHome(raw, { home, localAppData }));
  if (!exists(path.join(dir, 'Local State'))) {
    throw new Error(`未检测到 ${app}：数据目录不存在或不含 Local State（${dir}）。请确认已安装，或修正 pattern 的 data_dir.${key}。`);
  }
  return dir;
}

// <数据目录>/DevToolsActivePort 首行 = 当前调试端口。文件在浏览器退出后会残留，所以调用方必须再探活
export function readActivePort(dataDir) {
  try {
    const first = fs.readFileSync(path.join(dataDir, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0].trim();
    const port = Number(first);
    return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
  } catch { return null; }
}

// 浏览器是否已开启远程调试：端口文件存在且端口在监听。返回 { port } 或 null。只做 TCP 探测，不弹窗
export async function detectRemoteDebugging(dataDir, { readPort = readActivePort, taken = isPortTaken } = {}) {
  const port = readPort(dataDir);
  if (!port) return null;
  return (await taken(port, { timeoutMs: 400 })) ? { port } : null;
}

// 找 web-access skill 目录：CDPA_WEB_ACCESS_DIR > 常见技能目录。找不到返回 null（不猜、不自动安装）
export function findWebAccessDir({ env = process.env, home = os.homedir(), exists = fs.existsSync } = {}) {
  const candidates = [env.CDPA_WEB_ACCESS_DIR, path.join(home, '.agents', 'skills', 'web-access'), path.join(home, '.claude', 'skills', 'web-access')].filter(Boolean);
  for (const dir of candidates) {
    if (exists(path.join(dir, 'scripts', 'check-deps.mjs'))) return path.resolve(dir);
  }
  return null;
}

export const CDPA_WEB_ACCESS_DIRS = 'CDPA_WEB_ACCESS_DIR、~/.agents/skills/web-access、~/.claude/skills/web-access';

// web-access 是强依赖（docs/adr/0001）：未安装时的指引，agent 原样转述给用户即可
export const WEB_ACCESS_INSTALL = 'npx skills add eze-is/web-access -g';
export function missingWebAccessMessage({ dirs = CDPA_WEB_ACCESS_DIRS } = {}) {
  return [
    '未检测到 web-access——cdp-anything 强依赖它，不能跳过。',
    `请用户安装 web-access skill 后重试：${WEB_ACCESS_INSTALL}`,
    `如果已经装在别的目录：设置环境变量 CDPA_WEB_ACCESS_DIR 指向那个目录（里面应有 scripts/check-deps.mjs）。已查过：${dirs}。`,
  ].join('\n');
}

function runCheckDeps(waDir, dataDir) {
  return new Promise((resolve, reject) => {
    const args = [path.join(waDir, 'scripts', 'check-deps.mjs')];
    if (dataDir) args.push('--browser', dataDir);
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.on('error', reject);
    // 不信 exit 0：连没连上以随后的 /health 为准
    child.on('exit', () => resolve());
  });
}

// 确保浏览器已连接：已有连接直接复用；否则跑 web-access 的前置检查（此时浏览器弹一次授权窗），然后等 /health 变成 connected
export async function ensureConnected({
  proxy = DEFAULT_PROXY, dataDir = null, waDir = findWebAccessDir(),
  health = getHealth, run = runCheckDeps, log = console.error, waitMs = 90000,
} = {}) {
  let h = null;
  try { h = await health({ proxy }); } catch { /* 未运行：交给前置检查拉起 */ }
  let c = classifyHealth(h);
  if (c.usable) return { ...c, reused: true };
  if (!waDir) {
    throw new Error(
      `${h ? `web-access proxy ${c.detail}。` : 'web-access proxy 未运行。'}且找不到 web-access skill 目录（已查 ${CDPA_WEB_ACCESS_DIRS}）。\n` +
      'web-access 是强依赖：请用户安装 web-access skill（npx skills add eze-is/web-access -g），或设置 CDPA_WEB_ACCESS_DIR 指向它的目录后重试。',
    );
  }
  log(`→ 申请浏览器远程调试授权：node ${waDir}/scripts/check-deps.mjs${dataDir ? ` --browser ${dataDir}` : ''}`);
  log('  浏览器会弹一次授权窗，请点「允许」——只在这一次出现，之后所有命令复用这条连接。');
  await run(waDir, dataDir);
  const deadline = Date.now() + waitMs;
  let last = null;
  while (Date.now() < deadline) {
    try { last = classifyHealth(await health({ proxy })); } catch { last = null; }
    if (last?.usable) return { ...last, reused: false };
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `等待 ${Math.round(waitMs / 1000)}s 后浏览器仍未连接（最后状态：${last?.state ?? 'proxy 未运行'}）。常见原因：授权窗没有点允许；` +
    '浏览器未开启远程调试（地址栏打开 chrome://inspect/#remote-debugging 勾选 Allow，Edge 为 edge://inspect/#remote-debugging）；浏览器未运行。',
  );
}
