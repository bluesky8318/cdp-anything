// browser.mjs — 浏览器型 pattern（backend: web-access）的注册前置流程
// 定位数据目录 → 判断远程调试是否已开（只读文件 + TCP 探测，不建 WebSocket、不弹窗）→ 经浏览器后端的前置检查拉起 proxy 并申请授权 → 验证连接
// 「申请授权」会弹一次浏览器授权窗：只在 register 时发生；其余命令只复用已有连接，绝不自己发起
// 浏览器后端 = 本机的浏览器 CDP proxy（HTTP API 以 web-access 的为准，见 webaccess.mjs）。谁提供这个 proxy 叫 provider：web-access skill（公开可装）
// 或 pp-ai-cli（内置 proxy，本机已装就自动复用）。只有浏览器型的命令需要它；桌面 app 直连 CDP 不经过这里（docs/adr/0005）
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

// 家目录：Windows 看 USERPROFILE，其余看 HOME；都没设才退回 os.homedir()
export function defaultHome(env = process.env) {
  return env.USERPROFILE || env.HOME || os.homedir();
}

// provider 的发现顺序：排在前的在就先用前者。换顺序只改这一行（docs/adr/0005）
export const PROVIDER_ORDER = ['pp-ai-cli', 'web-access'];
export const CDPA_WEB_ACCESS_DIRS = 'CDPA_WEB_ACCESS_DIR、~/.agents/skills/web-access、~/.claude/skills/web-access';
export const CDPA_PP_AI_CLI_DIRS = 'CDPA_PP_AI_CLI、PATH、~/.bun/bin';

// web-access skill 目录：CDPA_WEB_ACCESS_DIR > 常见技能目录。找不到返回 null（不猜、不自动安装）
export function findWebAccessDir({ env = process.env, home = defaultHome(env), exists = fs.existsSync } = {}) {
  const candidates = [env.CDPA_WEB_ACCESS_DIR, path.join(home, '.agents', 'skills', 'web-access'), path.join(home, '.claude', 'skills', 'web-access')].filter(Boolean);
  for (const dir of candidates) {
    if (exists(path.join(dir, 'scripts', 'check-deps.mjs'))) return path.resolve(dir);
  }
  return null;
}

// pp-ai-cli 可执行文件：CDPA_PP_AI_CLI（指向可执行文件，或含它的目录）> PATH > ~/.bun/bin。找不到返回 null（不猜、不自动安装）
export function findPpAiCli({ env = process.env, home = defaultHome(env), exists = fs.existsSync, platform = process.platform } = {}) {
  const names = platform === 'win32' ? ['pp-ai-cli.exe', 'pp-ai-cli.cmd', 'pp-ai-cli'] : ['pp-ai-cli'];
  const inDir = (dir) => names.map((n) => path.join(dir, n)).find((p) => exists(p)) ?? null;
  const explicit = env.CDPA_PP_AI_CLI;
  if (explicit && exists(explicit)) return path.resolve(explicit); // 直接指向可执行文件
  const dirs = [explicit, ...String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean), path.join(home, '.bun', 'bin')].filter(Boolean);
  for (const dir of dirs) {
    const hit = inDir(dir); // 目录：必须含可执行文件才算（PATH 里的目录本身总是存在，不能当命中）
    if (hit) return path.resolve(hit);
  }
  return null;
}

// 按 PROVIDER_ORDER 从已在的 provider 里挑一个；都没有 → provider: null
export function pickProvider({ ppCli = null, waDir = null } = {}) {
  const have = { 'pp-ai-cli': Boolean(ppCli), 'web-access': Boolean(waDir) };
  return { provider: PROVIDER_ORDER.find((p) => have[p]) ?? null };
}

// 本机的浏览器后端：{ provider, ppCli, waDir }——provider 是选中的那个，ppCli / waDir 是各自找到的路径（找不到为 null）
export function browserBackend(opts = {}) {
  const ppCli = findPpAiCli(opts);
  const waDir = findWebAccessDir(opts);
  return { ...pickProvider({ ppCli, waDir }), ppCli, waDir };
}

export const WEB_ACCESS_INSTALL = 'npx skills add eze-is/web-access -g';

// 一个 provider 都没有时的指引：只影响浏览器型的命令（桌面 app 的命令照常）。agent 原样转述给用户即可（docs/adr/0005）
export function missingBrowserBackendMessage({ dirs = CDPA_WEB_ACCESS_DIRS, cliDirs = CDPA_PP_AI_CLI_DIRS } = {}) {
  return [
    '未检测到浏览器 CDP proxy（web-access 或 pp-ai-cli）——浏览器型软件（chrome 等浏览器后端）的命令需要它，不能跳过；桌面 app（Electron 直连 CDP）的命令不受影响。',
    '请用户任装其一后重试：',
    '  1. web-access skill（公开可装）：' + WEB_ACCESS_INSTALL,
    '  2. pp-ai-cli（内置浏览器 CDP proxy）：本机装过的话放进 PATH 或 ~/.bun/bin 就会被自动发现；装在别处用环境变量 CDPA_PP_AI_CLI 指向它的可执行文件。',
    '已查过：web-access → ' + dirs + '；pp-ai-cli → ' + cliDirs + '。',
  ].join('\n');
}

// 浏览器型命令在「一个 provider 都没有」时抛它：cdpa.mjs 入口按 code 把退出码定成 2（缺依赖的约定，与其它失败区分）
export const NO_BROWSER_BACKEND = 'CDPA_NO_BROWSER_BACKEND';
export function noBackendError(prefix = '') {
  const e = new Error(prefix ? prefix + '\n' + missingBrowserBackendMessage() : missingBrowserBackendMessage());
  e.code = NO_BROWSER_BACKEND;
  return e;
}

// 拉起 proxy / 申请授权的那条命令，按实际发现的 provider 给（给 agent 照着跑）；没有 provider → null
export function bootstrapCommand(provider, { ppCli = null, waDir = null, dataDir = null } = {}) {
  if (provider === 'pp-ai-cli') return 'pp-ai-cli web ensure' + (ppCli ? '（' + ppCli + '）' : '');
  if (provider === 'web-access') return 'node ' + waDir + '/scripts/check-deps.mjs' + (dataDir ? ' --browser ' + dataDir : '');
  return null;
}

// 跑前置检查，按 provider 分流：pp-ai-cli → <可执行文件> web ensure；web-access → node <目录>/scripts/check-deps.mjs [--browser <数据目录>]
// 不信 exit 0：连没连上以随后的 /health 为准
export function runBootstrap(target, dataDir, provider) {
  return new Promise((resolve, reject) => {
    const done = (child) => {
      child.on('error', reject);
      child.on('exit', () => resolve());
    };
    if (provider === 'pp-ai-cli') {
      // Windows 的 .cmd / .bat 只能经 shell 启动；路径含空格时要加引号
      const viaShell = process.platform === 'win32' && /\.(cmd|bat)$/i.test(target);
      if (viaShell) done(spawn('"' + target + '" web ensure', { stdio: 'inherit', shell: true }));
      else done(spawn(target, ['web', 'ensure'], { stdio: 'inherit' }));
      return;
    }
    const args = [path.join(target, 'scripts', 'check-deps.mjs')];
    if (dataDir) args.push('--browser', dataDir);
    done(spawn(process.execPath, args, { stdio: 'inherit' }));
  });
}

// 确保浏览器已连接：已有连接直接复用；否则跑前置检查（web-access 路径此时浏览器弹一次授权窗），然后等 /health 变成 connected
export async function ensureConnected({
  proxy = DEFAULT_PROXY, dataDir = null, ppCli = findPpAiCli(), waDir = findWebAccessDir(),
  health = getHealth, run = runBootstrap, log = console.error, waitMs = 90000,
} = {}) {
  let h = null;
  try { h = await health({ proxy }); } catch { /* 未运行：交给前置检查拉起 */ }
  let c = classifyHealth(h);
  if (c.usable) return { ...c, reused: true };
  const { provider } = pickProvider({ ppCli, waDir });
  if (!provider) {
    throw noBackendError((h ? '浏览器 CDP proxy ' + c.detail + '。' : '浏览器 CDP proxy 未运行。') + '且本机没有能把它拉起来的 provider。');
  }
  log('→ 拉起浏览器 CDP proxy 并让浏览器就绪：' + bootstrapCommand(provider, { ppCli, waDir, dataDir }));
  if (provider === 'web-access') log('  浏览器会弹一次授权窗，请点「允许」——只在这一次出现，之后所有命令复用这条连接。');
  await run(provider === 'pp-ai-cli' ? ppCli : waDir, dataDir, provider);
  const deadline = Date.now() + waitMs;
  let last = null;
  while (Date.now() < deadline) {
    try { last = classifyHealth(await health({ proxy })); } catch { last = null; }
    if (last?.usable) return { ...last, reused: false };
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    '等待 ' + Math.round(waitMs / 1000) + 's 后浏览器仍未连接（最后状态：' + (last?.state ?? 'proxy 未运行') + '）。常见原因：授权窗没有点允许；' +
    '浏览器未开启远程调试（地址栏打开 chrome://inspect/#remote-debugging 勾选 Allow，Edge 为 edge://inspect/#remote-debugging）；浏览器未运行。',
  );
}
