// browser.test.mjs — 浏览器注册前置流程的纯逻辑：数据目录、端口文件、provider 发现（web-access / pp-ai-cli）、拉起与授权等待（全部注入，不碰真浏览器、不碰真 proxy）
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { CDPA_WEB_ACCESS_DIRS, NO_BROWSER_BACKEND, PROVIDER_ORDER, bootstrapCommand, browserBackend, defaultHome, detectRemoteDebugging, ensureConnected, expandHome, findPpAiCli, findWebAccessDir, noBackendError, pickProvider, platformKey, resolveDataDir } from '../../scripts/browser.mjs';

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

// 实现探测用原始拼接路径、返回值走 path.resolve——Windows 上 /x 会被 resolve 成当前盘根，两种形态都要认
const either = (base, ...rest) => {
  const raw = path.join(base, ...rest);
  const res = path.join(path.resolve(base), ...rest);
  return (p) => p === raw || p === res;
};
const union = (...fns) => (p) => fns.some((f) => f(p));
// 环境变量原样传入（实现先 exists(原值)）：Windows 上 path.resolve 会换成另一种形态，两种都算存在
const file = (p) => (q) => q === p || q === path.resolve(p);

test('defaultHome：Windows 看 USERPROFILE，其余看 HOME，都没设才退回 os.homedir()', () => {
  assert.equal(defaultHome({ USERPROFILE: 'C:\\u', HOME: '/h' }), 'C:\\u');
  assert.equal(defaultHome({ HOME: '/h' }), '/h');
  assert.equal(defaultHome({}), os.homedir());
});

test('findWebAccessDir：CDPA_WEB_ACCESS_DIR 优先；找不到返回 null（不猜）', () => {
  const wa = path.resolve('/wa');
  const cand = path.resolve(path.join('/home/t', '.agents', 'skills', 'web-access'));
  assert.equal(findWebAccessDir({ env: { CDPA_WEB_ACCESS_DIR: '/wa' }, home: '/home/t', exists: either('/wa', 'scripts', 'check-deps.mjs') }), wa);
  assert.equal(findWebAccessDir({ env: {}, home: '/home/t', exists: either('/home/t/.agents/skills/web-access', 'scripts', 'check-deps.mjs') }), cand);
  assert.equal(findWebAccessDir({ env: {}, home: '/home/t', exists: () => false }), null);
  assert.match(CDPA_WEB_ACCESS_DIRS, /CDPA_WEB_ACCESS_DIR/);
});

test('findPpAiCli：CDPA_PP_AI_CLI（可执行文件，或含它的目录）> PATH > ~/.bun/bin；找不到返回 null（不猜）', () => {
  const hit = union(file('/opt/pp-ai-cli'), either('/bin', 'pp-ai-cli'), either('/cli-dir', 'pp-ai-cli'), either('/home/t/.bun/bin', 'pp-ai-cli'));
  assert.equal(findPpAiCli({ env: { CDPA_PP_AI_CLI: '/opt/pp-ai-cli' }, exists: hit }), path.resolve('/opt/pp-ai-cli'));
  assert.equal(findPpAiCli({ env: { CDPA_PP_AI_CLI: '/cli-dir' }, exists: hit }), path.resolve('/cli-dir/pp-ai-cli'));
  assert.equal(findPpAiCli({ env: { PATH: ['/x', '/bin'].join(path.delimiter) }, home: '/home/t', exists: hit }), path.resolve('/bin/pp-ai-cli'));
  assert.equal(findPpAiCli({ env: {}, home: '/home/t', exists: hit }), path.resolve('/home/t/.bun/bin/pp-ai-cli'));
  assert.equal(findPpAiCli({ env: { CDPA_PP_AI_CLI: '', PATH: '' }, home: '/home/t', exists: () => false }), null);
  // PATH 里目录本身存在不算命中：必须含可执行文件
  assert.equal(findPpAiCli({ env: { PATH: '/bin' }, home: '/home/t', exists: (p) => p === '/bin' || path.resolve(p) === path.resolve('/bin') }), null);
  // Windows 认 .exe / .cmd / 无扩展名三种名字
  assert.equal(findPpAiCli({ env: { PATH: '/bin' }, platform: 'win32', exists: (p) => path.basename(p) === 'pp-ai-cli.exe' }), path.resolve('/bin/pp-ai-cli.exe'));
});

test('pickProvider：按 PROVIDER_ORDER 挑（pp-ai-cli 在就先用它）；都没有 → null', () => {
  assert.deepEqual(PROVIDER_ORDER, ['pp-ai-cli', 'web-access']);
  assert.deepEqual(pickProvider({ ppCli: '/p', waDir: '/w' }), { provider: 'pp-ai-cli' });
  assert.deepEqual(pickProvider({ waDir: '/w' }), { provider: 'web-access' });
  assert.deepEqual(pickProvider({ ppCli: '/p' }), { provider: 'pp-ai-cli' });
  assert.deepEqual(pickProvider({}), { provider: null });
});

test('browserBackend：本机有什么就报什么（选中的 provider + 两个路径，找不到的为 null）', () => {
  const exists = union(file('/opt/pp-ai-cli'), either('/wa', 'scripts', 'check-deps.mjs'));
  assert.deepEqual(browserBackend({ env: { CDPA_PP_AI_CLI: '/opt/pp-ai-cli', CDPA_WEB_ACCESS_DIR: '/wa' }, exists }), { provider: 'pp-ai-cli', ppCli: path.resolve('/opt/pp-ai-cli'), waDir: path.resolve('/wa') });
  assert.deepEqual(browserBackend({ env: { CDPA_WEB_ACCESS_DIR: '/wa' }, exists }), { provider: 'web-access', ppCli: null, waDir: path.resolve('/wa') });
  assert.deepEqual(browserBackend({ env: { CDPA_PP_AI_CLI: '/opt/pp-ai-cli' }, exists }), { provider: 'pp-ai-cli', ppCli: path.resolve('/opt/pp-ai-cli'), waDir: null });
  assert.deepEqual(browserBackend({ env: {}, exists: () => false }), { provider: null, ppCli: null, waDir: null });
});

test('bootstrapCommand / noBackendError：按 provider 给拉起命令；没有 provider → 带专属 code 的缺依赖错误', () => {
  assert.equal(bootstrapCommand('pp-ai-cli', { ppCli: '/bin/pp-ai-cli' }), 'pp-ai-cli web ensure（/bin/pp-ai-cli）');
  assert.equal(bootstrapCommand('web-access', { waDir: '/wa', dataDir: '/dd' }), 'node /wa/scripts/check-deps.mjs --browser /dd');
  assert.equal(bootstrapCommand('web-access', { waDir: '/wa' }), 'node /wa/scripts/check-deps.mjs');
  assert.equal(bootstrapCommand(null, {}), null);
  const e = noBackendError('proxy 未运行。');
  assert.equal(e.code, NO_BROWSER_BACKEND);
  assert.match(e.message, /^proxy 未运行。\n未检测到浏览器 CDP proxy[\s\S]*npx skills add eze-is\/web-access -g[\s\S]*CDPA_PP_AI_CLI/);
});

test('ensureConnected：已有连接直接复用，不跑前置检查（不弹窗）', async () => {
  let ran = 0;
  const r = await ensureConnected({ proxy: 'http://p', health: async () => ({ status: 'ok', connected: true, browser: { label: 'Chrome' } }), run: async () => { ran++; }, log: () => {} });
  assert.equal(r.reused, true);
  assert.equal(r.browser, 'Chrome');
  assert.equal(ran, 0);
});

test('ensureConnected：未连接且一个 provider 都没有 → 缺依赖错误（exit 2 的那个 code），写明只影响浏览器型与两条出路', async () => {
  await assert.rejects(
    () => ensureConnected({ proxy: 'http://p', ppCli: null, waDir: null, health: async () => { throw new Error('down'); }, run: async () => { assert.fail('没有 provider 不该跑前置检查'); }, log: () => {} }),
    (e) => e.code === NO_BROWSER_BACKEND && /浏览器 CDP proxy 未运行。[\s\S]*未检测到浏览器 CDP proxy[\s\S]*npx skills add eze-is\/web-access -g[\s\S]*CDPA_PP_AI_CLI/.test(e.message),
  );
});

test('ensureConnected（web-access）：未连接 → 跑它的前置检查申请授权 → 等 /health 变 connected', async () => {
  const calls = [];
  const logs = [];
  let polls = 0;
  const health = async () => { polls++; return polls < 3 ? { status: 'ok', connected: false, connectionState: 'connecting' } : { status: 'ok', connected: true, browser: { label: 'Chrome' } }; };
  const r = await ensureConnected({ proxy: 'http://p', dataDir: '/dd', ppCli: null, waDir: '/wa', health, run: async (target, dd, provider) => { calls.push([target, dd, provider]); }, log: (m) => logs.push(m), waitMs: 5000 });
  assert.deepEqual(calls, [['/wa', '/dd', 'web-access']]);
  assert.match(logs.join('\n'), /node \/wa\/scripts\/check-deps\.mjs --browser \/dd[\s\S]*授权窗/);
  assert.equal(r.reused, false);
  assert.equal(r.usable, true);
});

test('ensureConnected（pp-ai-cli）：本机有它时优先经 pp-ai-cli web ensure 拉起，不跑 web-access 的前置检查', async () => {
  const calls = [];
  let polls = 0;
  const health = async () => { polls++; return polls < 2 ? { status: 'ok', connected: false, connectionState: 'connecting' } : { status: 'ok', connected: true, browser: { label: 'Chrome' } }; };
  const r = await ensureConnected({ proxy: 'http://p', dataDir: '/dd', ppCli: '/opt/pp-ai-cli', waDir: '/wa', health, run: async (target, dd, provider) => { calls.push([target, dd, provider]); }, log: () => {}, waitMs: 5000 });
  assert.deepEqual(calls, [['/opt/pp-ai-cli', '/dd', 'pp-ai-cli']]);
  assert.equal(r.reused, false);
});

test('ensureConnected：一直连不上 → 超时报错并点名常见原因', async () => {
  await assert.rejects(
    () => ensureConnected({ proxy: 'http://p', dataDir: '/dd', ppCli: null, waDir: '/wa', health: async () => ({ status: 'ok', connected: false, connectionState: 'disconnected' }), run: async () => {}, log: () => {}, waitMs: 300 }),
    /仍未连接[\s\S]*授权窗没有点允许[\s\S]*chrome:\/\/inspect\/#remote-debugging/,
  );
});
