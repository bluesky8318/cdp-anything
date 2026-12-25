// resolve.mjs — 名称路由：app 名 → 现在可用的连接目标。agent 与 skill 只写名字，不碰端口（docs/adr/0001 第八节）
// direct（桌面 app）：注册端口 → 不在线时按 pattern 的 data_dir 读 DevToolsActivePort 再探一次 → 仍不在线则报错并给下一步
// web-access（浏览器）：只认 /health 的 connected === true；proxy 不在或未连接都报错并给出下一步——拉起命令按本机的 provider 给，
//   一个 provider 都没有（web-access / pp-ai-cli 都不在）→ 带 code 的缺依赖错误（cdpa.mjs 入口 exit 2）
// 本模块只读：不写注册表、不写会话、不申请授权
import { loadPattern } from './pattern.mjs';
import { allEntries, findUnsupported, installSignal, unsupportedApps } from './registry.mjs';
import { probeVersion } from './cdp.mjs';
import { classifyHealth, DEFAULT_PROXY, getHealth } from './webaccess.mjs';
import { bootstrapCommand, findPpAiCli, findWebAccessDir, noBackendError, pickProvider, readActivePort, resolveDataDir } from './browser.mjs';

export function backendOf(entry) {
  return entry?.backend === 'web-access' ? 'web-access' : 'direct';
}

export const ADR_PATH = 'docs/adr/0001-routing-proxy-vs-direct.md';

export async function resolveApp(name, {
  entries = allEntries(), pattern = loadPattern(name), probe = probeVersion, health = getHealth,
  waDir = findWebAccessDir(),
  ppCli = findPpAiCli(),
  unsupported = unsupportedApps(),
} = {}) {
  if (!name) throw new Error('resolveApp 需要应用名。');
  const entry = entries.find((e) => e.name === name);
  if (!entry) {
    // 已登记为不支持（打不开调试口）：明确说不支持，不给「去 discover」的指引——本项目只走 CDP，不换通道（ADR-0003）
    const u = findUnsupported(name, { list: unsupported });
    if (u) {
      throw new Error(
        `「${u.name}」不支持 CDP，本项目操作不了它（实测 ${u.tested_app_version ?? '-'}，${u.checked ?? '-'} 核对：${u.reason}）。\n` +
        'cdpa 只走 CDP，不换系统无障碍树等旁路通道——如实告诉用户；需要的话另找它官方的 API / CLI。',
      );
    }
    throw new Error(`「${name}」未注册——cdpa.mjs apps 查看已注册软件；桌面 app：cdpa.mjs discover ${name} → 验证 → cdpa.mjs register ${name}；浏览器：cdpa.mjs register chrome（需要浏览器 CDP proxy：web-access 或 pp-ai-cli）。`);
  }
  const meta = pattern?.meta ?? {};
  const backend = backendOf(entry) === 'web-access' || meta.backend === 'web-access' ? 'web-access' : 'direct';
  if (backend === 'web-access') return resolveWebAccess(name, entry, { proxy: entry.proxy ?? meta.proxy ?? DEFAULT_PROXY, health, waDir, ppCli });
  return resolveDirect(name, entry, meta, { probe });
}

async function resolveWebAccess(name, entry, { proxy, health, waDir, ppCli }) {
  let h;
  try {
    h = await health({ proxy });
  } catch (e) {
    const head = `${e.message}\n「${name}」是浏览器型（backend: web-access）——这一路依赖本机 CDP proxy，见 ${ADR_PATH}。\n`;
    // 一个 provider 都没有：缺依赖（code → 入口 exit 2 + 安装指引），而不是普通的「离线」
    const { provider } = pickProvider({ ppCli, waDir });
    if (!provider) throw noBackendError(head);
    throw new Error(`${head}下一步：运行 ${bootstrapCommand(provider, { ppCli, waDir })}（拉起 proxy 并申请授权），或改用桌面 app。`);
  }
  const c = classifyHealth(h);
  if (!c.usable) {
    throw new Error(
      `web-access proxy 在运行，但${c.detail}（${c.state}）——浏览器后端要求已有连接，cdpa 不会自己发起（会对浏览器逐命令弹授权窗）。\n` +
      `下一步：cdpa.mjs register ${name} 重新申请连接（浏览器弹一次授权窗），或确认浏览器已开启远程调试。`,
    );
  }
  return { app: name, backend: 'web-access', proxy, browser: c.browser, source: entry.source };
}

async function resolveDirect(name, entry, meta, { probe }) {
  let port = Number(entry.port) || null;
  let browser = '';
  if (port) {
    try { browser = (await probe(port, { timeoutMs: 1500 })).Browser ?? ''; } catch { port = null; }
  }
  let drifted = false;
  if (!port) {
    // 兜底一次：pattern 声明了用户数据目录 → 读端口文件再探活。只读，不猜端口
    const dir = safeDataDir(meta);
    const active = dir ? readActivePort(dir) : null;
    if (active) {
      try { browser = (await probe(active, { timeoutMs: 1500 })).Browser ?? ''; port = active; drifted = true; } catch { /* 仍不在线 */ }
    }
  }
 if (!port) {
   // 三种下一步，别指错路：attach_only（端口不是 cdpa 开的，如小豆芽 / 浏览器）→ 手动启动它；
   // 外部固定端口（靠启动参数注入）→ 带参数启动或 attach；其余 → cdpa launch
   const how = entry.attach_only
     ? `请手动启动 ${name}，确认调试端口 ${entry.port} 已打开（attach_only：这个端口不是 cdpa 开的，cdpa 永不 launch 它），然后重试`
     : entry.external
       ? `端口 ${entry.port} 是外部固定端口（由启动参数决定）：请以 --remote-debugging-port=${entry.port} 启动 ${name}，或 cdpa.mjs attach <端口> --app ${name}`
       : `cdpa.mjs launch ${name}（执行前会确认）`;
    // 未安装区分走安装信号链（方案四）：binary 与 data_dir 候选全都不在 → 未安装；
    // 有 data_dir 命中（可能只是卸载残留）→ 离线为主、括注推断；无可判断依据 → 离线。下一步指引不变
    const sig = installSignal(entry, meta);
    let head = `「${name}」离线（注册端口 ${entry.port ?? '-'} 无响应）。`;
    if (sig.installed === false) head = `「${name}」未安装（本机既没有 binary 候选路径里的可执行文件，也没有 data_dir 数据目录）。`;
    else if (sig.src === 'data') head += '本机只找到它的数据目录（推断装过，可能已卸载）。';
    throw new Error(`${head}\n下一步：${how}。`);
 }
  return { app: name, backend: 'direct', port, browser, source: entry.source, drifted, external: Boolean(entry.external) };
}

function safeDataDir(meta) {
  try { return meta.data_dir ? resolveDataDir(meta) : null; } catch { return null; }
}
