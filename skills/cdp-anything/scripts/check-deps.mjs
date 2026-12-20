#!/usr/bin/env node
// check-deps.mjs — skill 前置检查：cdpa 装没装、版本对不对、会话/端口状态
// 退出码：0=可用；1=环境问题（stdout 有指引）；2=未安装。只检查，不安装、不实现任何 CDP 逻辑
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const MIN_NODE = 22;
const [major] = process.versions.node.split('.').map(Number);
if (major < MIN_NODE) {
  console.error(`Node 版本过低（${process.versions.node}）：需要 ${MIN_NODE}+。请升级 Node 后重试。`);
  process.exit(1);
}

const sessionFile = path.join(os.homedir(), '.cdpa', 'session.json');
const session = (() => { try { return JSON.parse(fs.readFileSync(sessionFile, 'utf8')); } catch { return null; } })();

function cdpaPath() {
  const r = spawnSync('which', ['cdpa'], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

const bin = cdpaPath();
if (!bin) {
  console.error('cdpa 未安装。安装方式见仓库 README：npm i -g cdp-anything');
  console.error('（本 skill 不自动安装——确认来源后再装。）');
  process.exit(2);
}

const ver = spawnSync('cdpa', ['--version'], { encoding: 'utf8' });
const version = ver.status === 0 ? ver.stdout.trim() : '(版本未知)';
console.log(`cdpa 可用：${bin}（${version}）`);
if (session) {
  console.log(`活动会话：${session.mode} @ 端口 ${session.port}${session.app ? `（app: ${session.app}）` : ''}`);
} else {
  console.log('当前无活动会话——需要时先 cdpa attach <端口> 或 cdpa launch <app>。');
}
console.log('site-patterns 对应：~/.cdpa/patterns/（app_* 与 site_* 前缀）。');
process.exit(0);
