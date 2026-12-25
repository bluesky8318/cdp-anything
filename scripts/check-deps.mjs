#!/usr/bin/env node
// check-deps.mjs — skill 前置检查：Node 版本、浏览器 CDP proxy 的 provider（web-access / pp-ai-cli）、配置目录与当前会话
// 退出码：0=检查完成（没有浏览器后端也算完成——它只影响浏览器型软件，输出里写明；桌面 app 直连 CDP 不需要）；1=Node 版本过低等环境问题
// 只检查：不安装、不连接、不实现任何 CDP 逻辑。看到「浏览器后端：未检测到」的 agent：要操作浏览器型软件时，把指引原样转述给用户、请其安装后重试——不要自己装、不要绕过
import fs from 'node:fs';
import { bootstrapCommand, browserBackend, missingBrowserBackendMessage } from './browser.mjs';
import { CONFIG_DIR, PATTERNS_DIR, SESSION_FILE } from './paths.mjs';
import { VERSION } from './version.mjs';

const MIN_NODE = 22;
const [major] = process.versions.node.split('.').map(Number);
if (major < MIN_NODE) {
  console.error(`Node 版本过低（${process.versions.node}）：需要 ${MIN_NODE}+。请升级 Node 后重试。`);
  process.exit(1);
}

console.log(`cdp-anything skill v${VERSION}（Node ${process.versions.node}）`);

// 浏览器后端：只影响浏览器型软件（chrome 等）。有 provider → 写明是谁、怎么拉起；没有 → 不算失败，但指引要给足（那些命令会 exit 2）
const { provider, ppCli, waDir } = browserBackend();
if (provider === 'pp-ai-cli') {
  console.log(`浏览器后端：pp-ai-cli（${ppCli}；内置浏览器 CDP proxy，浏览器型软件经它的 HTTP API 操作；拉起：${bootstrapCommand(provider, { ppCli })}）`);
} else if (provider === 'web-access') {
  console.log(`浏览器后端：web-access（${waDir}；浏览器型软件经它的 proxy 操作；拉起：${bootstrapCommand(provider, { waDir })}）`);
} else {
  console.log('浏览器后端：未检测到（不影响桌面 app——它们由本 skill 直连 CDP；浏览器型软件的命令会 exit 2 并打印下面这段指引）');
  console.error(missingBrowserBackendMessage());
}

const session = (() => { try { return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')); } catch { return null; } })();
// detach 后 session.json 不清、只补 endedAt（留档可回溯）——这种记录不是活动会话
if (session && !session.endedAt) {
  const where = session.port ? ` @ 端口 ${session.port}` : session.proxy ? ` @ ${session.proxy}` : '';
  const backend = session.backend ?? (session.port ? 'direct' : null); // 旧记录没有 backend 字段：按端口推断
  console.log(`活动会话：${session.mode}${where}${session.app ? `（app: ${session.app}${backend ? `，后端 ${backend}` : ''}）` : ''}`);
} else if (session?.endedAt) {
  console.log(`当前无活动会话（上一轮「${session.app ?? '未命名'}」已于 ${session.endedAt} 解绑，实例保持运行、session.json 仅留档）——需要时先 cdpa.mjs use <app>，或 attach <端口> / launch <app>。`);
} else {
  console.log('当前无活动会话——需要时先 cdpa.mjs use <app>，或 attach <端口> / launch <app>。');
}
console.log(`配置目录：${CONFIG_DIR}（registry.json、session.json）`);
console.log(`本地 pattern：${PATTERNS_DIR}（app_* 与 site_* 前缀，同名优先于内置）`);
process.exit(0);
