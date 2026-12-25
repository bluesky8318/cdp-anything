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
