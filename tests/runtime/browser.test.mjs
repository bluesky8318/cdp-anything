// browser.test.mjs — 浏览器注册前置流程的纯逻辑：数据目录、端口文件、web-access 目录发现、授权等待（全部注入，不碰真浏览器）
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { browserBackend, CDPA_WEB_ACCESS_DIRS, detectRemoteDebugging, ensureConnected, expandHome, findPpAiCli, findWebAccessDir, platformKey, resolveDataDir } from '../../scripts/browser.mjs';

test('platformKey：win32 → win，其余原样', () => {
  assert.equal(platformKey('darwin'), 'darwin');
  assert.equal(platformKey('win32'), 'win');
  assert.equal(platformKey('linux'), 'linux');
});

test('expandHome：展开 ~ 与 %LOCALAPPDATA% / %APPDATA% 等 %VAR%（大小写不敏感；未定义保留原样）', () => {
  assert.equal(expandHome('~/Library/X', { home: '/Users/t' }), '/Users/t/Library/X');
  assert.equal(expandHome('%LOCALAPPDATA%\\Google', { localAppData: 'C:\\u\\AppData\\Local' }), ['C:\\u\\AppData\\Local', 'Google'].join(path.sep));
  assert.equal(expandHome('%APPDATA%/小豆芽', { env: { APPDATA: 'D:\\Roaming' } }), ['D:\\Roaming', '小豆芽'].join(path.sep));
  assert.equal(expandHome('%appdata%/X', { env: { APPDATA: 'D:\\Roaming' } }), ['D:\\Roaming', 'X'].join(path.sep));
  assert.equal(expandHome('%CDPA_NOPE%/X', { env: {} }), '%CDPA_NOPE%/X'); // 未定义：原样保留 → 路径自然找不到
  assert.equal(expandHome('/abs/p', {}), '/abs/p');
});

const chromeMeta = { app: 'chrome', data_dir: { darwin: '~/Library/Application Support/Fixture', linux: '~/.config/fixture', win: '%LOCALAPPDATA%/Fixture' } };

test('resolveDataDir：当前平台有声明且含 Local State → 绝对路径', () => {
  const dir = resolveDataDir(chromeMeta, { home: '/Users/t', localAppData: 'C:\\L', exists: (p) => p.endsWith('Local State') });
  assert.equal(path.isAbsolute(dir), true);
  assert.ok(dir.startsWith(path.resolve('/Users/t')) || dir.startsWith('C:'));
});

test('resolveDataDir：缺当前平台声明 / 目录不含 Local State → 明确报错（未检测到）', () => {
  assert.throws(() => resolveDataDir({ app: 'x', data_dir: {} }, {}), /没有声明 \w+ 平台的 data_dir/);
  assert.throws(() => resolveDataDir(chromeMeta, { home: '/Users/t', exists: () => false }), /未检测到 chrome：数据目录不存在或不含 Local State/);
});

test('detectRemoteDebugging：端口文件存在且端口在监听才算开启', async () => {
  assert.deepEqual(await detectRemoteDebugging('/d', { readPort: () => 9222, taken: async () => true }), { port: 9222 });
  assert.equal(await detectRemoteDebugging('/d', { readPort: () => 9222, taken: async () => false }), null); // 文件残留、浏览器已退出
  assert.equal(await detectRemoteDebugging('/d', { readPort: () => null, taken: async () => true }), null);
});

test('findWebAccessDir：CDPA_WEB_ACCESS_DIR 优先；找不到返回 null（不猜）', () => {
  // 实现探测用原始拼接路径、返回值走 path.resolve——Windows 上 /wa 会被 resolve 成当前盘根，两种形态都要认
  const probeFor = (base) => {
    const raw = path.join(base, 'scripts', 'check-deps.mjs');
    const res = path.join(path.resolve(base), 'scripts', 'check-deps.mjs');
    return (p) => p === raw || p === res;
  };
  const wa = path.resolve('/wa');
  const cand = path.resolve(path.join('/home/t', '.agents', 'skills', 'web-access'));
  assert.equal(findWebAccessDir({ env: { CDPA_WEB_ACCESS_DIR: '/wa' }, home: '/home/t', exists: probeFor('/wa') }), wa);
  assert.equal(findWebAccessDir({ env: {}, home: '/home/t', exists: probeFor('/home/t/.agents/skills/web-access') }), cand);
  assert.equal(findWebAccessDir({ env: {}, home: '/home/t', exists: () => false }), null);
  assert.match(CDPA_WEB_ACCESS_DIRS, /CDPA_WEB_ACCESS_DIR/);
});

test('ensureConnected：已有连接直接复用，不跑前置检查（不弹窗）', async () => {
  let ran = 0;
  const r = await ensureConnected({ proxy: 'http://p', health: async () => ({ status: 'ok', connected: true, browser: { label: 'Chrome' } }), run: async () => { ran++; }, log: () => {} });
  assert.equal(r.reused, true);
  assert.equal(r.browser, 'Chrome');
  assert.equal(ran, 0);
});

test('findPpAiCli / browserBackend：pp-ai-cli 优先，其次 web-access，均无返回 null', () => {
  const waCheck = path.join('/wa', 'scripts', 'check-deps.mjs');
  const exists = (p) => p === '/opt/pp-ai-cli' || p === waCheck || p === '/wa/scripts/check-deps.mjs';
  assert.equal(findPpAiCli({ env: { CDPA_PP_AI_CLI: '/opt/pp-ai-cli', PATH: '' }, home: '/home/t', exists }), path.resolve('/opt/pp-ai-cli'));
  assert.equal(findPpAiCli({ env: { PATH: '' }, home: '/home/t', exists }), null);
  const both = browserBackend({ env: { CDPA_PP_AI_CLI: '/opt/pp-ai-cli', CDPA_WEB_ACCESS_DIR: '/wa', PATH: '' }, home: '/home/t', exists });
  assert.equal(both.provider, 'pp-ai-cli');
  assert.equal(both.waDir, path.resolve('/wa'));
  const waOnly = browserBackend({ env: { CDPA_WEB_ACCESS_DIR: '/wa', PATH: '' }, home: '/home/t', exists });
  assert.equal(waOnly.provider, 'web-access');
  assert.equal(waOnly.waDir, path.resolve('/wa'));
  assert.equal(browserBackend({ env: { PATH: '' }, home: '/home/t', exists: () => false }).provider, null);
});

test('ensureConnected：未连接且无后端 → 报错写明 pp-ai-cli / web-access 与出路', async () => {
  await assert.rejects(
    () => ensureConnected({ proxy: 'http://p', health: async () => { throw new Error('down'); }, waDir: null, ppCli: null, run: async () => {}, log: () => {} }),
    /未检测到浏览器 CDP proxy[\s\S]*pp-ai-cli[\s\S]*CDPA_WEB_ACCESS_DIR/,
  );
});

test('ensureConnected：有 pp-ai-cli 时经 pp-ai-cli web ensure 拉起', async () => {
  const calls = [];
  let polls = 0;
  const health = async () => { polls++; return polls < 2 ? { status: 'ok', connected: false } : { status: 'ok', connected: true, browser: { label: 'Chrome' } }; };
  const r = await ensureConnected({ proxy: 'http://p', waDir: null, ppCli: '/opt/pp-ai-cli', health, run: async (target, dd, provider) => { calls.push([target, provider]); }, log: () => {}, waitMs: 5000 });
  assert.deepEqual(calls, [['/opt/pp-ai-cli', 'pp-ai-cli']]);
  assert.equal(r.reused, false);
});

test('ensureConnected：未连接 → 跑前置检查申请授权 → 等 /health 变 connected', async () => {
  const calls = [];
  let polls = 0;
  const health = async () => { polls++; return polls < 3 ? { status: 'ok', connected: false, connectionState: 'connecting' } : { status: 'ok', connected: true, browser: { label: 'Chrome' } }; };
  const r = await ensureConnected({ proxy: 'http://p', dataDir: '/dd', waDir: '/wa', ppCli: null, health, run: async (dir, dd) => { calls.push([dir, dd]); }, log: () => {}, waitMs: 5000 });
  assert.deepEqual(calls, [['/wa', '/dd']]);
  assert.equal(r.reused, false);
  assert.equal(r.usable, true);
});

test('ensureConnected：一直连不上 → 超时报错并点名常见原因', async () => {
  await assert.rejects(
    () => ensureConnected({ proxy: 'http://p', dataDir: '/dd', waDir: '/wa', ppCli: null, health: async () => ({ status: 'ok', connected: false, connectionState: 'disconnected' }), run: async () => {}, log: () => {}, waitMs: 300 }),
    /仍未连接[\s\S]*授权窗没有点允许[\s\S]*chrome:\/\/inspect\/#remote-debugging/,
  );
});
