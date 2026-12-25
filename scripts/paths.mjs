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

// 展开 ~ 与 %VAR% 占位（Windows 环境变量：%LOCALAPPDATA%、%APPDATA%、%PROGRAMFILES% 等；pattern 里不写个人路径，铁律：内置 pattern 脱敏）。
// env 控制变量来源（默认 process.env）；localAppData 可显式覆盖（单测）；变量名大小写不敏感；未定义的变量保留原样（路径自然找不到）。
// 占位符后的分隔符统一成宿主 path.sep（保持既有单测口径）
export function expandHome(p, { home = os.homedir(), env = process.env, localAppData = env.LOCALAPPDATA } = {}) {
  let t = String(p ?? '');
  if (t.startsWith('~')) t = home + t.slice(1);
  const vars = { ...env };
  if (localAppData !== undefined) vars.LOCALAPPDATA = localAppData; // 显式参数优先（单测/调用方覆盖）
  return t.replace(/%([A-Za-z_][A-Za-z0-9_]*)%([\\/])?/g, (m, name, sep) => {
    const key = Object.keys(vars).find((k) => k.toLowerCase() === name.toLowerCase());
    const v = key ? vars[key] : '';
    if (typeof v !== 'string' || !v) return m;
    return sep ? v + path.sep : v;
  });
}
