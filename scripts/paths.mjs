// paths.mjs — 配置目录的单一真源：runtime 各模块只从这里取路径，不各自拼接家目录
// 默认 ~/.cdp-anything（与项目同名）；CDPA_HOME 可整体覆盖（测试、多环境用）
import os from 'node:os';
import path from 'node:path';

export const CONFIG_DIR = path.resolve(process.env.CDPA_HOME || path.join(os.homedir(), '.cdp-anything'));
export const PATTERNS_DIR = path.join(CONFIG_DIR, 'patterns');
export const REGISTRY_FILE = path.join(CONFIG_DIR, 'registry.json');
export const SESSION_FILE = path.join(CONFIG_DIR, 'session.json');
export const JOURNAL_FILE = path.join(CONFIG_DIR, 'sessions.jsonl');
export const DISCOVER_DIR = path.join(CONFIG_DIR, 'discover');

// ---- 通用路径工具（原在 browser.mjs；方案四起 binary / data_dir 候选解析也要用，下沉到这里）----

// 平台键：pattern 的 binary / data_dir 候选按这三键分列
export function platformKey(platform = process.platform) {
  return platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'win' : 'linux';
}

// 展开 ~ 与 %LOCALAPPDATA%（pattern 里不写个人路径，铁律：内置 pattern 脱敏）
export function expandHome(p, { home = os.homedir(), localAppData = process.env.LOCALAPPDATA } = {}) {
  const s = String(p ?? '');
  const t = s.startsWith('~') ? home + s.slice(1) : s;
  return /^%LOCALAPPDATA%[\\/]/i.test(t) && localAppData ? localAppData + path.sep + t.replace(/^%LOCALAPPDATA%[\\/]/i, '') : t;
}
