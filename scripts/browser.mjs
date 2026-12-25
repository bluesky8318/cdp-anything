// browser.mjs — 浏览器型 pattern（backend: web-access）的注册前置流程
// 定位数据目录 → 判断远程调试是否已开（只读文件 + TCP 探测，不建 WebSocket、不弹窗）→ 经本机浏览器 CDP proxy（pp-ai-cli 或 web-access）申请授权 → 验证连接
// 「申请授权」会弹一次浏览器授权窗：只在 register 时发生；其余命令只复用已有连接，绝不自己发起
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { isPortTaken } from './registry.mjs';
import { classifyHealth, getHealth, DEFAULT_PROXY } from './webaccess.mjs';
import { expandHome, platformKey } from './paths.mjs';

// 通用路径工具的真源在 paths.mjs；这里再导出，既有 import 不用改
export { expandHome, platformKey };

// 数据目录 = 含 Local State 的那一层（浏览器身份）。不存在就明确说「未检测到」
export function resolveDataDir(meta, { platform = process.platform, home = os.homedir(), env = process.env, localAppData = env.LOCALAPPDATA, exists = fs.existsSync } = {}) {
  const key = platformKey(platform);
  const raw = meta?.data_dir?.[key] ?? null;
  const app = meta?.app ?? '浏览器';
  if (!raw) throw new Error(`pattern「${app}」没有声明 ${key} 平台的 data_dir（用户数据目录，含 Local State 的那一层）。`);
  const dir = path.resolve(expandHome(raw, { home, localAppData, env }));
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

// Windows 上 os.homedir() 认 USERPROFILE 而非 HOME：两者都认，便于单测用 HOME/USERPROFILE 隔离
function defaultHome(env) {
  return env.USERPROFILE || env.HOME || os.homedir();
}

// 找 web-access skill 目录：CDPA_WEB_ACCESS_DIR > 常见技能目录。找不到返回 null（不猜、不自动安装）
export function findWebAccessDir({ env = process.env, home = defaultHome(env), exists = fs.existsSync } = {}) {
  const candidates = [env.CDPA_WEB_ACCESS_DIR, path.join(home, '.agents', 'skills', 'web-access'), path.join(home, '.claude', 'skills', 'web-access')].filter(Boolean);
  for (const dir of candidates) {
    if (exists(path.join(dir, 'scripts', 'check-deps.mjs'))) return path.resolve(dir);
  }
  return null;
}

// 找本机 pp-ai-cli：它内置了复刻并增强 web-access 的 CDP proxy（默认同样监听 127.0.0.1:3456）
export function findPpAiCli({ env = process.env, home = defaultHome(env), exists = fs.existsSync } = {}) {
  const names = process.platform === 'win32' ? ['pp-ai-cli.exe', 'pp-ai-cli.cmd', 'pp-ai-cli'] : ['pp-ai-cli'];
  const isFile = (p) => { try { return Boolean(p) && exists(p); } catch { return false; } };
  if (env.CDPA_PP_AI_CLI && isFile(env.CDPA_PP_AI_CLI)) return path.resolve(env.CDPA_PP_AI_CLI);
  for (const dir of String(env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (isFile(p)) return path.resolve(p);
    }
  }
  for (const name of names) {
    const p = path.join(home, '.bun', 'bin', name);
    if (isFile(p)) return path.resolve(p);
  }
  return null;
}

// 浏览器后端 provider：pp-ai-cli 优先，其次 web-access；两者皆无只影响浏览器后端，桌面 app 直连不受影响
export function browserBackend({ env = process.env, home = defaultHome(env), exists = fs.existsSync } = {}) {
  const waDir = findWebAccessDir({ env, home, exists });
  const ppCli = findPpAiCli({ env, home, exists });
  if (ppCli) return { provider: 'pp-ai-cli', ppCli, waDir };
  return { provider: waDir ? 'web-access' : null, ppCli: null, waDir };
}

export const CDPA_WEB_ACCESS_DIRS = 'CDPA_WEB_ACCESS_DIR、~/.agents/skills/web-access、~/.claude/skills/web-access';

export const WEB_ACCESS_INSTALL = 'npx skills add eze-is/web-access -g';
export function missingWebAccessMessage({ dirs = CDPA_WEB_ACCESS_DIRS } = {}) {
  return [
    '未检测到浏览器 CDP proxy（pp-ai-cli 或 web-access）——浏览器后端不可用；桌面 app 直连不受影响。',
    `本机装了 pp-ai-cli 时自动复用（pp-ai-cli web ensure）；或安装 web-access skill：${WEB_ACCESS_INSTALL}`,
    `也可用环境变量指定：CDPA_PP_AI_CLI 指向 pp-ai-cli 可执行文件，或 CDPA_WEB_ACCESS_DIR 指向 web-access 目录（里面应有 scripts/check-deps.mjs）。已查过：CDPA_PP_AI_CLI、PATH、~/.bun/bin、${dirs}。`,
  ].join('\n');
}

function runBootstrap(target, dataDir, provider) {
  return new Promise((resolve, reject) => {
    let command;
    let args;
    let opts = { stdio: 'inherit' };
    if (provider === 'pp-ai-cli') {
      command = target;
      args = ['web', 'ensure'];
      if (process.platform === 'win32' && String(target).toLowerCase().endsWith('.cmd')) opts.shell = true;
    } else {
      command = process.execPath;
      args = [path.join(target, 'scripts', 'check-deps.mjs')];
      if (dataDir) args.push('--browser', dataDir);
    }
    const child = spawn(command, args, opts);
    child.on('error', reject);
    // 不信 exit 0：连没连上以随后的 /health 为准
    child.on('exit', () => resolve());
  });
}

// 确保浏览器已连接：已有连接直接复用；否则经 pp-ai-cli / web-access 申请授权，然后等 /health 变成 connected
export async function ensureConnected({
  proxy = DEFAULT_PROXY, dataDir = null, waDir = findWebAccessDir(), ppCli = findPpAiCli(),
  health = getHealth, run = runBootstrap, log = console.error, waitMs = 90000,
} = {}) {
  let h = null;
  try { h = await health({ proxy }); } catch { /* 未运行：交给前置检查拉起 */ }
  let c = classifyHealth(h);
  if (c.usable) return { ...c, reused: true };
  const provider = ppCli ? 'pp-ai-cli' : waDir ? 'web-access' : null;
  if (!provider) {
    throw new Error(
      `${h ? `浏览器 CDP proxy ${c.detail}。` : '浏览器 CDP proxy 未运行。'}且${missingWebAccessMessage()}`,
    );
  }
  const bootstrapCmd = provider === 'pp-ai-cli'
    ? `${ppCli} web ensure`
    : `node ${waDir}/scripts/check-deps.mjs${dataDir ? ` --browser ${dataDir}` : ''}`;
  log(`→ 申请浏览器远程调试授权（${provider}）：${bootstrapCmd}`);
  log('  浏览器会弹一次授权窗，请点「允许」——只在这一次出现，之后所有命令复用这条连接。');
  await run(provider === 'pp-ai-cli' ? ppCli : waDir, dataDir, provider);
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
