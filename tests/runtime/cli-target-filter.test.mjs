import { fileURLToPath } from "node:url";
// cli-target-filter.test.mjs — 回归：pattern 的 default_target_filter 决定省略 --target 时落在哪个 target（真实 CLI + 假 CDP 服务端）。
// 形状照 Figma 126.13.7：弹出窗口与首页内容视图同域名、视口一样大也分不开，只有首页视图带 file-browser 头；显式 --target 是调用方的明确选择，不过滤
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fakeCdpServer } from './fixtures/fake-cdp-server.mjs';

const execFileP = promisify(execFile);
const CLI = fileURLToPath(new URL('../../scripts/cdpa.mjs', import.meta.url));
const PATTERN = "---\napp: fakefig\nbinary:\n  darwin: [/usr/bin/true]\nport: 9391\ndefault_target: fake.local\ndefault_target_filter: |\n  !!document.querySelector('[data-testid=home]')\ntarget_tiebreak: viewport\nverified_app_version: 0.0.0-test\nupdated: 2026-12-24\ntargets_topology: |\n  测试用：两个 page 同域名，只有首页视图过过滤器\n---\n\n```check\neval: 1\nexpect: 1\n```\n";
const POPUP = { id: 'F', type: 'page', title: 'Feed – Fake', url: 'https://fake.local/feed' };
const HOME = { id: 'H', type: 'page', title: 'Recents – Fake', url: 'https://fake.local/recents' };
const FILTER = "Boolean(!!document.querySelector('[data-testid=home]'))";
// 假页面：只有 H 有 home 头；两页视口故意一样大（视口决胜分不开）
const ANSWERS = { [FILTER]: (id) => id === 'H', 'innerWidth * innerHeight': () => 1400 * 862, 'document.title': (id) => (id === 'H' ? HOME.title : POPUP.title), '1': () => 1 };

function home(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-filter-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const waDir = path.join(dir, 'wa');
  fs.mkdirSync(path.join(waDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(waDir, 'scripts', 'check-deps.mjs'), '// fake web-access\n');
  fs.mkdirSync(path.join(dir, 'patterns'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'patterns', 'app_fakefig.md'), PATTERN);
  return { ...process.env, CDPA_HOME: dir, CDPA_WEB_ACCESS_DIR: waDir };
}

async function run(env, ...args) {
  try {
    const { stdout, stderr } = await execFileP(process.execPath, [CLI, ...args], { env, timeout: 20000 });
    return { code: 0, out: stdout + stderr };
  } catch (e) {
    return { code: e.code ?? 1, out: (e.stdout ?? '') + (e.stderr ?? '') };
  }
}

async function setup(t, pages) {
  const env = home(t);
  const srv = await fakeCdpServer({ targets: pages, evalResult: (expr, _params, id) => ANSWERS[expr]?.(id) });
  t.after(() => srv.close());
  const a = await run(env, 'attach', String(srv.port), '--app', 'fakefig');
  assert.equal(a.code, 0, a.out);
  return { env, srv };
}

test('省略 --target：落在过过滤器的首页视图（不是列表里更靠前的弹出窗口）', async (t) => {
  const { env } = await setup(t, [POPUP, HOME]);
  const e = await run(env, 'eval', 'document.title');
  assert.equal(e.code, 0, e.out);
  assert.match(e.out, /Recents – Fake/);
  const l = await run(env, 'targets');
  assert.equal(l.code, 0, l.out);
  const homeLine = l.out.split('\n').find((line) => line.includes('Recents – Fake'));
  const popupLine = l.out.split('\n').find((line) => line.includes('Feed – Fake'));
  assert.ok(homeLine?.includes('★'), l.out);
  assert.ok(popupLine && !popupLine.includes('★'), l.out);
});

test('显式 --target 是调用方的明确选择：不过滤，弹出窗口照样能操作', async (t) => {
  const { env } = await setup(t, [POPUP, HOME]);
  const e = await run(env, 'eval', 'document.title', '--target', 'F');
  assert.equal(e.code, 0, e.out);
  assert.match(e.out, /Feed – Fake/);
});

test('没有 target 过过滤器（首页还没加载出来）→ 报「默认 target 选不出来」并列候选，exit 1，不悄悄落到别的窗口', async (t) => {
  const { env } = await setup(t, [POPUP]);
  const e = await run(env, 'eval', 'document.title');
  assert.equal(e.code, 1, e.out);
  assert.match(e.out, /默认 target 选不出来：1 个 target 匹配「fake\.local」/);
  assert.match(e.out, /fake\.local\/feed/);
  const l = await run(env, 'targets');
  assert.equal(l.code, 0, l.out, '列表命令不因此失败');
  assert.match(l.out, /选不出来：不在列表里[^\n]*default_target_filter/);
});

test('doctor 也走同一条规则：检查点跑在首页视图上', async (t) => {
  const { env } = await setup(t, [POPUP, HOME]);
  const d = await run(env, 'doctor', 'fakefig');
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /target: Recents – Fake/);
  assert.match(d.out, /1\/1 passed/);
});

