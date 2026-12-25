#!/usr/bin/env node
// check-deps.mjs — skill 前置检查：Node 版本、本机浏览器 CDP proxy 后端（pp-ai-cli 或 web-access）、配置目录与当前会话
// 退出码：0=可用；1=Node 版本过低等环境问题。浏览器后端不再是全局强依赖：桌面 app 由本 skill 直连 CDP，无需任何 proxy
import fs from 'node:fs';
import { browserBackend, missingWebAccessMessage } from './browser.mjs';
import { CONFIG_DIR, PATTERNS_DIR, SESSION_FILE } from './paths.mjs';
import { VERSION } from './version.mjs';

const MIN_NODE = 22;
const [major] = process.versions.node.split('.').map(Number);
if (major < MIN_NODE) {
  console.error(`Node 版本过低（${process.versions.node}）：需要 ${MIN_NODE}+。请升级 Node 后重试。`);
  process.exit(1);
}

console.log(`cdp-anything skill v${VERSION}（Node ${process.versions.node}）`);

// 浏览器后端 provider：pp-ai-cli（内置增强版 CDP proxy）优先，其次 web-access；两者皆无不阻断桌面 app 直连
const backend = browserBackend();
if (backend.provider === 'pp-ai-cli') {
  console.log(`浏览器后端：pp-ai-cli（${backend.ppCli}；内置 CDP proxy，默认 127.0.0.1:3456）`);
} else if (backend.provider === 'web-access') {
  console.log(`浏览器后端：web-access（${backend.waDir}；强依赖仅针对浏览器后端）`);
} else {
  console.log(`浏览器后端：未检测到（桌面 app 直连不受影响；浏览器后端需安装 pp-ai-cli 或 web-access）`);
  console.error(missingWebAccessMessage());
}

const session = (() => { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return null; } })();
if (session && !session.endedAt) {
  const where = session.port ? ` @ 端口 ${session.port}` : session.proxy ? ` @ ${session.proxy}` : '';
  const b = session.backend ?? (session.port ? 'direct' : null);
  console.log(`活动会话：${session.mode}${where}${session.app ? `（app: ${session.app}${b ? `，后端 ${b}` : ''}）` : ''}`);
} else if (session?.endedAt) {
  console.log(`当前无活动会话（上一轮「${session.app ?? '未命名'}」已于 ${session.endedAt} 解绑，session.json 仅留档）——需要时先 cdpa.mjs use <app>，或 attach <端口> / launch <app>。`);
} else {
  console.log('当前无活动会话——需要时先 cdpa.mjs use <app>，或 attach <端口> / launch <app>。');
}
console.log(`配置目录：${CONFIG_DIR}（registry.json、session.json）`);
console.log(`本地 pattern：${PATTERNS_DIR}（app_* 与 site_* 前缀，同名优先于内置）`);
process.exit(0);
