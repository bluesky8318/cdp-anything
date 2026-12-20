// lifecycle.mjs — 会话生命周期：attach（连接既有实例）/ launch（冷启动注入）/ stop（还原）
// 会话状态存 ~/.cdpa/session.json，单会话模型（M0）；浏览器类 pattern（attach_only）永不 launch
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { probeVersion } from './cdp.mjs';
import { resolveBinary } from './pattern.mjs';

export const SESSION_FILE = path.join(os.homedir(), '.cdpa', 'session.json');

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

// 等待 CDP 端口就绪（轮询 /json/version）
export async function waitForPort(port, { timeoutMs = 20000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try { return await probeVersion(port); } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`端口 ${port} 在 ${timeoutMs}ms 内未就绪（最后错误：${lastErr?.message ?? '未知'}）`);
}

// attach：连接已开调试端口的实例。零侵入——只验证可达并写会话
export async function attach(port, { appName = null } = {}) {
  const version = await probeVersion(port); // 不通直接抛
  const session = { mode: 'attach', port, app: appName, pid: null, startedAt: new Date().toISOString(), browser: version.Browser ?? '' };
  writeSession(session);
  return session;
}

// 检测某 app 是否在运行（按 binary 名匹配进程；仅 macOS/Linux 用 pgrep -f 的轻量探测）
export function findRunningInstances(binaryPath) {
  const name = path.basename(binaryPath);
  try {
    const r = spawnSync('pgrep', ['-f', name], { encoding: 'utf8' });
    if (r.status !== 0) return [];
    return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean).map(Number);
  } catch {
    return []; // 平台不支持时不误报——launch 确认环节由用户兜底
  }
}

// launch：冷启动注入。必须经 confirm() 确认（--yes 跳过）；attach_only 拒绝
export async function launch(pattern, { yes = false, confirmFn = defaultConfirm } = {}) {
  if (pattern.meta.attach_only === true) {
    throw new Error(`「${pattern.name}」是 attach-only（浏览器类，pattern 已标注）——cdpa 永不 launch，请用 cdpa attach <端口> 连接已开调试端口的实例。`);
  }
  const port = Number(pattern.meta.port);
  if (!port || port < 9300 || port > 9399) {
    throw new Error(`pattern 的 port 未登记或不在 9300-9399 段（当前：${pattern.meta.port}）。请在 patterns/registry.json 登记。`);
  }
  const binary = resolveBinary(pattern.meta);
  const running = findRunningInstances(binary);

  if (running.length > 0 && !yes) {
    const ok = await confirmFn(
      `「${pattern.name}」正在运行（pid: ${running.join(', ')}）。\n` +
      `launch 需要完全退出它，再以调试参数冷启动（未保存状态可能丢失）。\n继续？[y/N] `,
    );
    if (!ok) throw new Error('用户取消 launch。');
  }

  const child = spawn(binary, [`--remote-debugging-port=${port}`], {
    stdio: 'ignore',
    detached: false,
  });
  child.on('error', (e) => { throw new Error(`启动 ${binary} 失败：${e.message}`); });
  await waitForPort(port);
  const session = { mode: 'launch', port, app: pattern.name, pid: child.pid ?? null, startedAt: new Date().toISOString(), binary };
  writeSession(session);
  return session;
}

// stop：结束带调试参数的实例并恢复正常启动；attach 会话只清记录（零侵入）
export async function stop(session) {
  if (session.mode !== 'launch' || !session.pid) {
    clearSession();
    return { stopped: false, relaunched: false, note: 'attach 会话零侵入，已清会话记录（目标进程未动）' };
  }
  try { process.kill(session.pid, 'SIGTERM'); } catch (e) {
    if (e.code !== 'ESRCH') throw new Error(`结束进程 ${session.pid} 失败：${e.message}`);
  }
  // 等退出
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try { process.kill(session.pid, 0); await new Promise((r) => setTimeout(r, 200)); } catch { break; }
  }
  // 恢复正常启动：darwin 用 open -a <App>；其他平台直接跑 binary（不带参数）
  const binary = session.binary;
  if (binary) {
    if (process.platform === 'darwin' && binary.includes('.app/Contents/MacOS/')) {
      const appName = binary.split('.app/')[0].split('/').pop();
      spawn('open', ['-a', appName], { stdio: 'ignore' });
    } else {
      spawn(binary, { stdio: 'ignore', detached: true }).unref();
    }
  }
  clearSession();
  return { stopped: true, relaunched: !!binary };
}

async function defaultConfirm(prompt) {
  process.stdout.write(prompt);
  const buf = Buffer.alloc(8);
  const n = fs.readSync(0, buf, 0, buf.length, null); // 读一行 stdin
  const answer = buf.toString('utf8', 0, n).trim().toLowerCase();
  return answer === 'y' || answer === 'yes';
}
