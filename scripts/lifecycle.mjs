// lifecycle.mjs — 会话生命周期：attach（连接既有实例）/ launch（冷启动注入）/ detach（纯解绑，实例常驻）
// 当前会话存 ~/.cdp-anything/session.json（单会话模型），历史留痕追加 ~/.cdp-anything/sessions.jsonl；浏览器类 pattern（attach_only）永不 launch
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listTargets, pickTarget, pickTargetRanked, probeVersion } from './cdp.mjs';
import { findBinary, findDataDir, resolveBinary } from './pattern.mjs';
import { launchExtraEnv } from './validate.mjs';
import { allEntries, isPortTaken, pickPort, reservedPorts, recordPortDrift } from './registry.mjs';
import { CONFIG_DIR, JOURNAL_FILE, SESSION_FILE, platformKey } from './paths.mjs';

export { SESSION_FILE };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readSession() {
  try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return null; }
}

export function writeSession(session) {
  fs.mkdirSync(path.dirname(SESSION_FILE), { recursive: true });
  fs.writeFileSync(SESSION_FILE, JSON.stringify(session, null, 2));
}

export function clearSession() {
  try { fs.unlinkSync(SESSION_FILE); } catch { /* 无会话则忽略 */ }
}

// 留痕：会话大事记（launch / attach / use / detach）追加一行 JSON 到 sessions.jsonl。只追加不覆盖；
// detach 也不清 session.json（只补 endedAt）——单会话记录同样可回溯，这里留的是跨会话的历史
export function appendJournal(entry, { file = JOURNAL_FILE, now = () => new Date } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ at: now().toISOString(), ...entry }) + '\n');
}

export function readJournal({ file = JOURNAL_FILE, last = 20 } = {}) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const lines = text.split('\n').filter((l) => l.trim());
  return lines.slice(-last).map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } });
}

// attach：连接已开调试端口的实例。零侵入——只验证可达并写会话
export async function attach(port, { appName = null } = {}) {
  const version = await probeVersion(port); // 不通直接抛
  const session = { mode: 'attach', port, app: appName, pid: null, startedAt: new Date().toISOString(), browser: version.Browser ?? '' };
  writeSession(session);
  appendJournal({ event: 'attach', app: session.app, port, pid: null });
  return session;
}

// ---------- launch 用到的环境与进程工具（依赖都可注入，便于单测） ----------

// 启动桌面 app 时不让它继承的环境变量。agent 常跑在 Electron 类软件的内嵌终端里，shell 环境带着
// ELECTRON_RUN_AS_NODE=1；macOS 的 open 与直接 exec 都会把它原样传给被启动的 app，Electron 应用于是以 Node 模式启动，
// 报 `bad option: --remote-debugging-port=…` 后退出（2026-12-23 实测 WorkBuddy 5.13.2）。NODE_OPTIONS 同理。
// NODE_ENV 也去掉：开发 shell 里常全局设着 NODE_ENV=development，不少 app 据此切换后端环境与登录态存储；需要它的 app 由 pattern 的
// launch_env 显式声明（2026-12-24 实测 WorkBuddy 国内版 5.14.0：打包版只在这个变量下才保留调试开关）。
export const STRIPPED_ENV = ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'NODE_ENV'];

export function launchEnv(base = process.env) {
  const env = { ...base };
  for (const key of STRIPPED_ENV) delete env[key];
  return env;
}

// 进程名只保留可执行文件名的前 15 字节（macOS MAXCOMLEN / Linux TASK_COMM_LEN 都是 16，含结尾 \0）；按字符边界截
function commPrefix(name) {
  let out = '';
  for (const ch of name) {
    if (Buffer.byteLength(out + ch, 'utf8') > 15) break;
    out += ch;
  }
  return out;
}

// lsof -Fpn 输出（p<pid> 后跟若干 f/n 行）里，txt 项等于 target 的进程
function pidsWithTxt(result, target) {
  const pids = new Set();
  if (result?.error || result?.status !== 0 || !result?.stdout) return pids;
  let pid = null;
  for (const line of String(result.stdout).split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n' && pid !== null && line.slice(1) === target) pids.add(pid);
  }
  return pids;
}

// 以 binaryPath 为可执行文件的进程（主进程 + 同一可执行文件的子进程，如 Electron 的 Node 模式子进程）。
// 只认一个判据：可执行文件路径完全相等（lsof 的 txt 项）。不按名字找——Electron 应用的可执行文件普遍叫 Electron；
// 也不按命令行找——命令行里带这个路径的可能只是祖先进程（比如把它写进了脚本的 shell），而这份名单会被 SIGTERM。
// 代价：app 改写进程标题也不受影响（2026-12-23 实测 ZCode 4.2.1，ps 只显示「ZCode」，pgrep -f 找不到，lsof 找得到）。
// Windows 用 tasklist 按映像名找（同一套「找出在跑的实例」逻辑的平台命令；lsof 按 txt 路径精确到可执行文件，
// tasklist 只能到映像名——Electron 应用的主进程普遍就叫 <App>.exe，误报的把关在 launch 确认文案，由用户确认）。
// 没有 lsof 的平台返回 []——不误报；启动失败由 waitReady 兜底报错。
export function findRunningInstances(binaryPath, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'win32') {
    // 不能用 path.basename：宿主平台（如 darwin）的分隔符是 /，不认 Windows 的 \。按两种分隔符都拆
    const image = String(binaryPath ?? '').split(/[\\/]/).pop();
    if (!image) return [];
    let r;
    try {
      r = run('tasklist', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], { encoding: 'buffer' });
    } catch {
      return [];
    }
    if (r?.error || r?.status !== 0 || r?.stdout == null) return [];
    const buf = Buffer.isBuffer(r.stdout) ? r.stdout : Buffer.from(String(r.stdout), 'utf8');
    const parse = (text) => {
      const pids = [];
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^"([^"]*)","(\d+)"/);
        if (m && m[1].toLowerCase() === image.toLowerCase()) pids.push(Number(m[2]));
      }
      return [...new Set(pids)].sort((a, b) => a - b);
    };
    // 中文 Windows 的 tasklist 按控制台代码页（CP936/GBK）输出，按 UTF-8 解会得到乱码，中文映像名（如 小豆芽.exe）匹配不上——
    // 先按 UTF-8 解，匹配不到再按 GBK 解一次（2026-12-25 Windows 11 实测）
    let pids = parse(buf.toString('utf8'));
    if (pids.length === 0) {
      try { pids = parse(new TextDecoder('gbk').decode(buf)); } catch { /* 无 GBK 解码器：保持空 */ }
    }
    return pids;
  }
  const comm = commPrefix(path.basename(binaryPath));
  if (!comm) return [];
  // -a = 条件 AND；-c 按进程名前缀缩小范围（会连带 ZCode Helper / Electron Helper，靠 txt 路径精确过滤）
  const pids = pidsWithTxt(run('lsof', ['-a', '-d', 'txt', '-c', comm, '-Fpn'], { encoding: 'utf8' }), binaryPath);
  return [...pids].sort((a, b) => a - b);
}

// 监听 TCP 端口的进程 pid。open 启动没有子进程句柄，从端口反查；查不到返回 null
export function pidListeningOn(port, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'win32') return null;
  const r = run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fp'], { encoding: 'utf8' });
  const m = r.stdout ? String(r.stdout).match(/^p(\d+)/m) : null;
  return m ? Number(m[1]) : null;
}

// 一组同可执行文件的进程里，主进程 pid 最小（子进程都是它后来拉起的）
function mainPid(pids) {
  return pids.length > 0 ? Math.min(...pids) : null;
}

// 等一组进程退出，返回超时后仍存活的 pid
async function waitPidsGone(pids, timeoutMs, isAlive = alive) {
  const deadline = Date.now() + timeoutMs;
  let rest = pids.filter(isAlive);
  while (rest.length > 0 && Date.now() < deadline) {
    await sleep(200);
    rest = pids.filter(isAlive);
  }
  return rest;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

// Apple quit 多轮尝试。一轮不成功不立刻升级信号：app 的退出流程是异步的，正在退出的 app 会取消新的 quit 事件
//（osascript 立即报「用户已取消」-128），过几秒它要么自己退完、要么 quit 就成功了——2026-12-25 实测 MiniMax Design 4.0.24：
// Browser.close 后调试口立刻关，进程却可能再卡几十秒；期间的 Apple quit 稳定 -128，之后自然恢复。所以失败后隔一拍再试；
// quit 通道本身不可用（非 darwin / 读不到 bundle id）或卡在授权弹窗（timeout）则不重试。返回 { asked, remaining, quitNote }：
// asked=是否成功发出过 quit，quitNote=最后一次失败的原因（进程退干净了就清掉，供 CLI 在失败分支提示）
async function quitUntilGone(bundle, pidsFn, { gracefulQuit, isAlive, waitGoneMs = 8000, graceMs = 20000, pollFirst = false, attempts = 2 } = {}) {
  let asked = false;
  let quitNote = '';
  const deadline = Date.now() + graceMs;
  // pollFirst：调用方刚发过退出请求（如 Browser.close），先等一拍看是否已在退出流程里，免得把 quit 打进一个正在退出的 app
  let remaining = pollFirst ? await waitPidsGone(pidsFn(), 1500, isAlive) : pidsFn();
  for (let i = 0; remaining.length > 0 && i < attempts && (i === 0 || Date.now() < deadline); i++) { // 第一轮必试；graceMs 只约束重试窗口
    const quit = gracefulQuit(bundle);
    if (quit.ok) {
      asked = true;
      quitNote = '';
      remaining = await waitPidsGone(pidsFn(), waitGoneMs, isAlive);
    } else {
      if (quit.reason) quitNote = quit.reason;
      if (!quit.tried || quit.timeout) break; // 通道不可用 / 卡授权弹窗：重试无意义
      remaining = await waitPidsGone(pidsFn(), 1500, isAlive); // 隔一拍再试：可能就在这拍里自己退完了
    }
  }
  if (remaining.length === 0) quitNote = '';
  return { asked, remaining, quitNote };
}

// 让实例退出：逐个 SIGTERM，最多等 timeoutMs。strict 时还有存活就抛错（列出 pid）；不升级 SIGKILL——
// 强杀可能丢状态，交给用户决定。返回超时后仍存活的 pid
export async function terminateInstances(name, pids, { timeoutMs = 8000, strict = true, isAlive = alive } = {}) {
  for (const pid of pids) {
    try { process.kill(pid, 'SIGTERM'); } catch (e) {
      if (e.code !== 'ESRCH') throw new Error(`向进程 ${pid} 发送退出信号失败：${e.message}`);
    }
  }
  const deadline = Date.now() + timeoutMs;
  let rest = pids.filter(isAlive);
  while (rest.length > 0 && Date.now() < deadline) {
    await sleep(200);
    rest = rest.filter(isAlive);
  }
  if (strict && rest.length > 0) {
    throw new Error(`「${name}」收到退出信号后 ${Math.round(timeoutMs / 1000)} 秒内没有完全退出（pid: ${rest.join(', ')}）。`
      + '请手动完全退出它后重试：它可能只剩后台进程（窗口已被关掉）——从菜单栏 / 托盘图标退出，或在任务管理器（Windows）/ 活动监视器（macOS）里退出；cdpa 不做强杀。');
  }
  return rest;
}

// 可执行文件所在的 .app 包路径；不在 .app 里返回 null（从后往前找，嵌套 bundle 也对）
function bundleOf(binary) {
  const posix = binary.split(path.sep).join('/'); // Windows 路径也按 .app/ 段找（索引一一对应，回切原串）
  const i = posix.lastIndexOf('.app/');
  return i > 0 ? binary.slice(0, i + 4) : null;
}

// .app 的 bundle id（Contents/Info.plist 的 CFBundleIdentifier）；读不到返回 null
export function readBundleId(bundle, { run = spawnSync } = {}) {
  if (!bundle) return null;
  const r = run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8' });
  const id = r?.status === 0 ? String(r.stdout ?? '').trim() : '';
  return id || null;
}

// .app 的已安装版本（Contents/Info.plist 的 CFBundleShortVersionString）；读不到返回 null
export function readBundleVersion(bundle, { run = spawnSync } = {}) {
  if (!bundle) return null;
  const r = run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(bundle, 'Contents', 'Info.plist')], { encoding: 'utf8' });
  const v = r?.status === 0 ? String(r.stdout ?? '').trim() : '';
  return v || null;
}

// pattern 对应 app 的已安装版本：macOS 取 binary.darwin 第一个候选所在的 .app（CFBundleShortVersionString）；
// Windows 读实测可执行文件的 ProductVersion（经 PowerShell 读 PE 版本资源；路径走环境变量传，避开中文/空格引号问题）；读不到返回 null
export function installedVersion(meta, { platform = process.platform, run = spawnSync } = {}) {
  if (platform === 'darwin') {
    const first = meta?.binary?.darwin?.[0];
    if (typeof first !== 'string') return null;
    return readBundleVersion(bundleOf(first), { run });
  }
  if (platform === 'win32') {
    const exe = findBinary(meta, { platform: 'win32' });
    if (!exe) return null;
    let r;
    try {
      r = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Item -LiteralPath $env:CDPA_VERSION_TARGET).VersionInfo.ProductVersion'], {
        encoding: 'utf8', timeout: 5000, env: { ...process.env, CDPA_VERSION_TARGET: exe },
      });
    } catch { return null; }
    const v = r?.status === 0 ? String(r?.stdout ?? '').trim().split(/\r?\n/).pop()?.trim() ?? '' : '';
    return v ? v.replace(/\.0$/, '') : null; // 5.14.1.0 → 5.14.1
  }
  return null;
}

// 已安装版本与 pattern 验证过的版本不一致时的提醒；一致或读不到返回 ''。
// 2026-12-23 实测：WorkBuddy 在被重启的那一刻自动升级（5.13.2 → 5.14.0），新版在打包版里剥离了命令行调试开关——
// 升级是静默的，只有把「已安装」和「pattern 验证过的」摆在一起才看得出来
export function versionWarning(name, installed, verified) {
  if (!installed || !verified || String(verified) === installed) return '';
  return `⚠ 「${name}」已安装版本 ${installed}，pattern 验证过的是 ${verified}：界面选择器与调试开关都可能变了（厂商常在升级后封掉调试参数）。`;
}
// darwin 上请 app 自己正常退出：Apple Event quit（等价于用户 ⌘Q，走 app 自己的退出流程）。要先于信号——
// 2026-12-23 实测 WorkBuddy 5.13.2：SIGTERM / SIGINT 都退不掉主进程（退出钩子跑了、进程留在后台），osascript quit 则 4 秒内退干净。
// 需要调用方对目标 app 的「自动化」权限：未授权时 osascript 非 0 退出，卡在系统授权弹窗时超时——都不替用户做决定，交给调用方走信号路径。
// 非 darwin、不在 .app 里、读不到 bundle id → tried: false
export function appleQuit(bundle, { platform = process.platform, run = spawnSync, timeoutMs = 8000 } = {}) {
  if (platform !== 'darwin' || !bundle) return { tried: false, ok: false, reason: '只在 macOS 的 .app 上可用' };
  const id = readBundleId(bundle, { run });
  if (!id) return { tried: false, ok: false, reason: '读不到 bundle id' };
  const r = run('osascript', ['-e', `tell application id "${id}" to quit`], { encoding: 'utf8', timeout: timeoutMs });
  if (r?.error?.code === 'ETIMEDOUT') return { tried: true, ok: false, timeout: true, reason: `${Math.round(timeoutMs / 1000)} 秒内没有返回：可能卡在系统的「自动化」授权弹窗上（系统设置 → 隐私与安全性 → 自动化）` };
  if (r?.status === 0) return { tried: true, ok: true, reason: '' };
  return { tried: true, ok: false, reason: String(r?.stderr ?? '').trim().slice(0, 200) || `osascript 退出码 ${r?.status ?? '-'}` };
}

function launchLogPath(name, ext) {
  return path.join(os.tmpdir(), `cdpa-launch-${name}.${ext}`);
}

// 只管发射、不等结果的子进程：启动失败不抛未处理错误，也不拖住 CLI 退出
function fireAndForget(child) {
  child?.on?.('error', () => {});
  child?.unref?.();
}

// 带调试参数启动 app。环境一律用 launchEnv()。两种方式：
//   - darwin 上可执行文件在 .app 里 → open（经 LaunchServices 启动）：隐私权限（麦克风 / 屏幕 / 自动化）仍归 app 自己，
//     直接 exec 的话 macOS 会把权限归属算到启动它的进程头上。-n 新实例，-g 不抢前台；stdout / stderr 落到临时日志供失败时取证
//   - 其他情况 → 直接 spawn（自成进程组：发出它的终端关闭不会把它带走）
// 返回 { via, child, errLog }
function startApp(binary, port, { name, platform = process.platform, env = launchEnv(), extraEnv = {}, spawnFn = spawn, transport = null, node = null }) {
  const merged = { ...env, ...extraEnv }; // pattern 的 launch_env 覆盖在净化过的环境之上；实例常驻，这套环境跟着实例走（直到 app 被完全退出）
  if (transport === 'pipe') return startPipeApp(binary, port, { name, env: merged, spawnFn, node: node ?? daemonNode() });
  const args = [`--remote-debugging-port=${port}`];
  const bundle = bundleOf(binary);
  if (platform === 'darwin' && bundle) {
    const out = launchLogPath(name, 'out');
    const err = launchLogPath(name, 'err');
    for (const f of [out, err]) {
      fs.rmSync(f, { force: true });
      fs.writeFileSync(f, '', { mode: 0o600 }); // 预建：open 不会替我们收紧权限，日志里可能有 app 的敏感输出
    }
    fireAndForget(spawnFn('open', ['-n', '-g', '-a', bundle, '--stdout', out, '--stderr', err, '--args', ...args], { stdio: 'ignore', env: merged }));
    return { via: 'open', child: null, errLog: err };
  }
  return { via: 'spawn', child: spawnFn(binary, args, { stdio: 'ignore', detached: true, env: merged }), errLog: null };
}

// ---------- transport: pipe（Figma 126.1.2 起静默丢弃 --remote-debugging-port，只认 --remote-debugging-pipe） ----------
// 管道方式要求 app 是「父进程」的子进程：常驻的 pipedaemon.mjs 直接 spawn 它、持有两条管道，并在 127.0.0.1:<端口> 上
// 模拟 DevTools 端点，对其它模块来说与真正的调试端口无异。代价：不再经 open（LaunchServices）启动——macOS 的隐私权限
//（麦克风 / 屏幕 / 自动化）归属可能算到启动桥接进程的那个进程头上；不要手杀桥接进程（管道一断 app 可能跟着走）。
export function daemonNode({ execPath = process.execPath, electron = process.versions.electron, run = spawnSync } = {}) {
  if (!electron) return execPath;
  const r = run('node', ['--version'], { encoding: 'utf8' });
  if (r?.status === 0) return 'node';
  throw new Error('当前进程其实是 Electron（ELECTRON_RUN_AS_NODE），不能用它当桥接进程；需要 PATH 里有一个 node。');
}

export function pipeLogPath(name) {
  return path.join(CONFIG_DIR, `pipe-${name}.log`);
}

function startPipeApp(binary, port, { name, env, spawnFn, node = daemonNode() }) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const log = pipeLogPath(name);
  const script = fileURLToPath(new URL('./pipedaemon.mjs', import.meta.url));
  const child = spawnFn(node, [script, '--port', String(port), '--app', name, '--log', log, '--', binary], {
    stdio: 'ignore',
    detached: true, // 自成进程组：发出 launch 的终端关闭不会把桥接（连同 app）带走
    env,
  });
  return { via: 'pipe', child, errLog: log, transport: 'pipe' };
}

const LAUNCH_FAILURE_HINT = [
  '常见原因：',
  '  ① 它已在运行但没开调试端口（单实例锁：新实例把参数移交给旧实例后自己退出）——完全退出后重试；',
  '  ② 这个 app 在打包版里拒绝调试参数（日志里有 Debugging switches are unavailable 之类）——它不支持 CDP：按 DISCOVER.md 确认后登记为不支持（registry.json 的 unsupported），不换通道；',
  '  ③ 启动它的环境带了 ELECTRON_RUN_AS_NODE（日志里有 bad option）——cdpa launch 已自动去掉；手动启动时先 env -u ELECTRON_RUN_AS_NODE。',
  '  ④ app 刚升级到比 pattern 里 verified_app_version 更新的版本——厂商可能在新版里剥离了调试开关，这时日志里可以什么都没有；核对版本（macOS：访达里看 app 简介），按 troubleshooting 处理（有的只在特定环境变量下才保留开关，如 WorkBuddy 国内版 5.14.0 → pattern 的 launch_env）。',
].join('\n');

// transport: pipe 专有的失败线索（日志是桥接进程自己写的）
const PIPE_FAILURE_HINT = [
  'transport: pipe 的 app 是由桥接进程（scripts/pipedaemon.mjs）以子进程方式启动的：',
  '  ⑤ 它可能要求经由系统（open）启动才能正常起来（单实例、登录态、隐私权限归属）——先正常打开一次确认它能起来，再按 pattern 的记录排查；',
  '  ⑥ 不要手杀桥接进程：管道一断 app 可能跟着退出。实例是常驻的，用完 cdpa.mjs detach 解绑即可。',
].join('\n');

function readTail(file, max = 1200) {
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    return t ? t.slice(-max) : '';
  } catch {
    return '';
  }
}

// 等调试端口就绪。子进程先退出就立即失败，不干等满超时；失败信息带上启动日志尾部与常见原因
export async function waitReady(name, port, { child = null, errLog = null, timeoutMs = 20000, probe = probeVersion, transport = null } = {}) {
  let exited = null;
  const onExit = (code, signal) => { exited = `进程已退出（退出码 ${code ?? '-'}${signal ? `，信号 ${signal}` : ''}）`; };
  const onError = (e) => { exited = `进程启动失败（${e.message}）`; };
  if (child) { child.once('exit', onExit); child.once('error', onError); }
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  try {
    while (Date.now() < deadline && !exited) {
      try { return await probe(port); } catch (e) { lastErr = e; }
      await sleep(300);
    }
  } finally {
    if (child) { child.off('exit', onExit); child.off('error', onError); }
  }
  const why = exited ?? `${timeoutMs}ms 内无响应（最后错误：${lastErr?.message ?? '未知'}）`;
  const tail = readTail(errLog);
  throw new Error(`「${name}」启动后调试端口 ${port} 没有就绪：${why}。`
    + (tail ? `\n启动日志（${errLog}）末尾：\n${tail}` : '') + `\n${LAUNCH_FAILURE_HINT}` + (transport === 'pipe' ? `\n${PIPE_FAILURE_HINT}` : ''));
}

// launch 侧的可执行文件解析（方案四级链的 launch 分支）：注册表实测 binaryPath → pattern 候选。
// 只命中 data_dir 不 launch：数据目录可能只是卸载残留，且 launch 需要真实可执行文件——指引 register --binary
function launchBinary(meta, entry) {
  const measured = entry?.binaryPath;
  if (typeof measured === 'string' && measured.trim() !== '') {
    try { if (fs.statSync(measured).isFile()) return measured; } catch { /* 实测路径已失效：按 pattern 候选继续 */ }
  }
  const hit = findBinary(meta);
  if (hit) return hit;
  const dd = findDataDir(meta);
  if (dd) {
    throw new Error(
      `在 ${platformKey()} 上只找到「${meta.app}」的数据目录（${dd}），没有可执行文件——数据目录可能只是卸载残留，launch 需要真实可执行文件路径。\n` +
      `下一步：cdpa.mjs register ${meta.app} --binary <可执行文件路径> 把本机实测路径录入注册表（安装位置各机不同，cdpa 不猜）。然后重试 launch。`,
    );
  }
  return resolveBinary(meta); // 全无 → resolveBinary 的「找不到可执行文件」报错
}

// launch：三态智能启动
// ① 注册端口已有 CDP 在线 → 直接转 attach（已在运行，零侵入）
// ② 端口不通：软件未运行 → 确认后代为启动（带注册端口）；软件在跑但没开调试端口 → 确认后完全退出，再冷启动注入
// ③ 注册端口被别的进程占 → 范围内顺延下一个可用端口，并回写用户注册表（一 app 一端口的稳定性靠回写维持）
export async function launch(pattern, {
  yes = false,
  confirmFn = defaultConfirm,
  env = process.env,
  platform = process.platform,
  spawnFn = spawn,
  instances = findRunningInstances,
  terminate = terminateInstances,
  probe = probeVersion,
  list = listTargets,
  readyTimeoutMs = 20000,
  targetTimeoutMs = 10000,
  gracefulQuit = appleQuit,
  isAlive = alive,
  quitWaitMs = 8000,
  quitGraceMs = 20000,
  versionOf = installedVersion,
} = {}) {
  const name = pattern.name;
  if (pattern.meta.attach_only === true) {
    throw new Error(`「${name}」是 attach-only（浏览器类，pattern 已标注）——cdpa 永不 launch。浏览器：cdpa.mjs register <app>（经 web-access 申请授权）后 cdpa.mjs use <app>；其他 attach_only 软件用 cdpa.mjs attach <端口> --app <app>。`);
  }
  // transport: pipe 只在 macOS / Linux 可用（Windows 的管道句柄继承方式不同）：动手前直接拒绝，别让桥接进程起来再报「端口没就绪」
  if (pattern.meta.transport === 'pipe' && platform === 'win32') {
    throw new Error(`「${name}」声明了 transport: pipe——Windows 上不支持管道桥接（Windows 的管道句柄继承方式与 POSIX 不同），目前只支持 macOS / Linux。`);
  }
  const preferred = Number(pattern.meta.port);
  const binary = launchBinary(pattern.meta, allEntries().find((e) => e.name === pattern.name));
  // pattern 的 launch_env：确认之前先解析——声明不合法就动手前报错
  const extraEnv = launchExtraEnv(pattern.meta);
  const envNote = Object.keys(extraEnv).length > 0
    ? `\n启动时按 pattern 的 launch_env 注入环境变量：${Object.entries(extraEnv).map(([k, v]) => `${k}=${v}`).join('、')}（实例常驻，这套环境一直生效：app 在这个环境下的行为可能与平时不同，以 pattern 的记录为准；cdpa.mjs detach 不还原环境——要回到平时的环境，手动完全退出 app 后自己正常打开）。`
    : '';
  const warn = versionWarning(name, versionOf(pattern.meta, { platform }), pattern.meta.verified_app_version);
  if (warn) console.error(`${warn}launch 后先 cdpa.mjs doctor ${name}，红了按 pattern-discipline 回写。`);

  // ① 端口在线 → 转 attach
  try {
    await probe(preferred, { timeoutMs: 1500 });
    const session = await attach(preferred, { appName: name });
    return { ...session, reused: true };
  } catch { /* 端口不通，走启动流程 */ }

  // ③ 预检端口：被别的进程占（TCP 可连但不是我们的 CDP）→ 范围内顺延
  let port = preferred;
  let drifted = false;
  if (await isPortTaken(preferred)) {
    const reserved = reservedPorts();
    const picked = await pickPort(preferred, { reserved: new Set([...reserved, preferred]), isTaken: isPortTaken });
    port = picked.port;
    drifted = true;
    console.error(`⚠ 注册端口 ${preferred} 被其他进程占用，顺延至 ${port}（已回写注册表）。`);
    recordPortDrift(pattern.name, port);
  }

  // ② 确认。在跑的实例必须真的退出：单实例锁的 app 不退出的话，新实例只会把参数移交给旧实例然后自己退出
  const running = instances(binary, { platform });
  if (!yes) {
    const ok = await confirmFn(
      running.length > 0
        ? `「${name}」正在运行（pid: ${running.join(', ')}）但未开调试端口。\nlaunch 会先完全退出它（未保存状态可能丢失），再以调试端口 ${port} 冷启动。${envNote}\n继续？[y/N] `
        : `「${name}」当前未运行。将以调试端口 ${port} 启动它。${envNote}\n继续？[y/N] `
    );
    if (!ok) throw new Error('用户取消 launch。');
  }
  if (running.length > 0) {
    // 先请它自己正常退出（darwin：Apple Event quit，走 app 自己的退出流程，状态照常落盘）；一轮不成就多试几轮，退不掉的再发信号
    const q = await quitUntilGone(bundleOf(binary), () => running, { gracefulQuit, isAlive, waitGoneMs: quitWaitMs, graceMs: quitGraceMs, pollFirst: false });
    if (q.remaining.length > 0) await terminate(name, q.remaining);
  }

  const transport = pattern.meta.transport === 'pipe' ? 'pipe' : null;
  const started = startApp(binary, port, { name, platform, env: launchEnv(env), extraEnv, spawnFn, transport });
  const version = await waitReady(name, port, { child: started.child, errLog: started.errLog, probe, timeoutMs: readyTimeoutMs, transport });
  started.child?.unref?.(); // 不拖住 CLI 退出
  const targetReady = await waitTargetReady(port, pattern.meta.default_target, {
    list,
    timeoutMs: targetTimeoutMs,
    filter: typeof pattern.meta.default_target_filter === 'string' && pattern.meta.default_target_filter ? pattern.meta.default_target_filter : null,
    tiebreak: pattern.meta.target_tiebreak === 'viewport' ? 'viewport' : null,
  });
  // 会话记主进程 pid：open 启动没有子进程句柄，从「以它为可执行文件的进程」里取最小的那个。
  // 不能取监听端口的进程——有的 app（2026-12-23 实测豆包 2.40.20）调试口开在子进程 Doubao Browser 上，杀它不等于退出 app
  const pid = started.child?.pid ?? mainPid(instances(binary, { platform })) ?? pidListeningOn(port, { platform });
  const session = {
    mode: 'launch', port, app: name, pid, startedAt: new Date().toISOString(), binary, browser: version.Browser ?? '', via: started.via,
    ...(transport ? { transport } : {}), // pipe：pid 是桥接进程，app 是它的子进程
    ...(Object.keys(extraEnv).length > 0 ? { launch_env: extraEnv } : {}), // 这次调试实例是在哪些环境变量下起来的
  };
  writeSession(session);
  appendJournal({ event: 'launch', app: name, port, pid: session.pid, transport: transport ?? 'direct' });
  return { ...session, drifted, targetReady };
}

// 端口就绪 ≠ 页面就绪：2026-12-23 实测小米云服务 3.0.2 端口不到 1 秒就通，但页面 title 要再等约 3 秒才出现。
// launch 返回前等 pattern 声明的 default_target 出现，让「launch 成功」=「可以立刻操作」；等不到只返回 false——不猜、也不算失败，doctor 会把真实状态报出来
export async function waitTargetReady(port, ref, { timeoutMs = 10000, list = listTargets, filter = null, tiebreak = null } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (!ref) {
        pickTarget(await list(port));
      } else {
        // 与操作命令同一条规则：带 pattern 的 default_target_filter / 决胜规则——默认视图真加载出来（过滤器通过）才算就绪
        await pickTargetRanked(await list(port), ref, { filter, tiebreak });
      }
      return true;
    } catch (err) {
      // 歧义 = 声明的 target 已经在了（只是不止一个；操作命令会按 pattern 的决胜规则选）
      if (err?.code === 'AMBIGUOUS_TARGET') return true;
      /* 还没出现（或端口刚好断了） */
    }
    await sleep(300);
  }
  return false;
}

// detach：结束本轮使用——纯解绑，实例常驻（项目默认形态：app 已启动且调试口开着 → 下次 launch / use 直接复用）。
// 实例（调试进程 / pipe 桥接进程）与调试口一概不动；会话记录保留（只补 endedAt，requireConn 视为无活动会话），
// 事件追加到 sessions.jsonl 留痕。「退出调试实例并恢复正常启动」的还原语义已按 2026-12-25 拍板删除——
// launch 确认文案就是风险告知，确认之后实例怎么退出（以及何时退出）由用户自己决定
export async function detach(session, { now = () => new Date } = {}) {
  const at = now().toISOString();
  writeSession({ ...session, endedAt: at });
  appendJournal({ event: 'detach', app: session.app ?? null, port: session.port ?? null, pid: session.pid ?? null });
  return { detached: true, app: session.app ?? null, port: session.port ?? null, pid: session.pid ?? null, endedAt: at };
}

async function defaultConfirm(prompt) {
  process.stdout.write(prompt);
  const buf = Buffer.alloc(8);
  const n = fs.readSync(0, buf, 0, buf.length, null); // 读一行 stdin
  const answer = buf.toString('utf8', 0, n).trim().toLowerCase();
  return answer === 'y' || answer === 'yes';
}
