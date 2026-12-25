// registry.test.mjs — 端口分配、注册表合并与 apps 三态（探测注入 / 假 pattern，无真机依赖）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// paths.mjs 在 import 时读 CDPA_HOME：先设好再动态 import（直接 import 会读到真实 ~/.cdp-anything，既不隔离也可能随机器状态漂移）
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-reg-'));
process.env.CDPA_HOME = HOME;
const { pickPort, PORT_MIN, PORT_MAX, builtinEntries, allEntries, appsWithStatus, installSignal, registerApp, USER_REGISTRY_FILE } = await import('../../scripts/registry.mjs'); // USER_REGISTRY_FILE = REGISTRY_FILE 的别名
const { LOCAL_DIR } = await import('../../scripts/pattern.mjs');

test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const noneTaken = async () => false;

test('pickPort：首选端口空闲 → 直接用，无漂移', async () => {
  const r = await pickPort(9301, { reserved: new Set(), isTaken: noneTaken });
  assert.deepEqual(r, { port: 9301, drifted: false });
});

test('pickPort：首选被占 → 顺延到段内下一个空闲端口', async () => {
  const taken = async (p) => p === 9301;
  const r = await pickPort(9301, { reserved: new Set(), isTaken: taken });
  assert.deepEqual(r, { port: 9302, drifted: true });
});

test('pickPort：跳过其他 app 的预留端口', async () => {
  const r = await pickPort(9301, { reserved: new Set([9302]), isTaken: async (p) => p === 9301 });
  assert.equal(r.port, 9303);
  assert.equal(r.drifted, true);
});

test('pickPort：preferred 不在段内（未注册 pattern）→ 从段首分配', async () => {
  const r = await pickPort(undefined, { reserved: new Set(), isTaken: noneTaken });
  assert.equal(r.port, PORT_MIN);
  assert.equal(r.drifted, true);
});

test('pickPort：段内全部被占 → 抛错（fail loudly）', async () => {
  const taken = async () => true;
  await assert.rejects(() => pickPort(9301, { reserved: new Set(), isTaken: taken }), /没有可用端口/);
});

test('pickPort：段尾边界——preferred=PORT_MAX 被占时向前找不到空位则报错', async () => {
  const taken = async () => true;
  await assert.rejects(() => pickPort(PORT_MAX, { reserved: new Set(), isTaken: taken }), /没有可用端口/);
});

test('builtinEntries：内置 registry 合法（M0 为空数组也通过）', () => {
  const entries = builtinEntries();
  const ports = entries.map((e) => e.port);
  assert.equal(new Set(ports).size, ports.length);
});

test('allEntries：返回合并视图（含 source 标记）', () => {
  for (const e of allEntries()) assert.ok(['user', 'builtin'].includes(e.source));
});

// ---- apps 三态（● 可连接 / ○ 已安装未运行 / ✗ 未安装）----

// 假 pattern：binary 候选块按 style 给（inline = 内联数组不带引号；list = 列表项）——两种写法都要能解析
const makePattern = (name, block, field = 'binary') => {
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_DIR, `app_${name}.md`),
    ['---', `app: ${name}`, 'port: 9390', 'verified_app_version: 1.0.0', 'updated: 2026-12-25', 'targets_topology: one', `${field}:`, block, '---', ''].join('\n'));
};
const writeUserReg = (apps) => {
  fs.mkdirSync(path.dirname(USER_REGISTRY_FILE), { recursive: true });
  fs.writeFileSync(USER_REGISTRY_FILE, JSON.stringify({ apps }));
};

test('appsWithStatus 三态：候选命中 → installed=true；候选全不存在 → installed=false；没有 pattern → installed=null。注册表 binary 字段是名称路由 slug，不能当路径探测（回归：曾因此全部误判 ✗）', async () => {
  const bin = path.join(HOME, 'Demo.app', 'Contents', 'MacOS', 'demo');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, '#!/bin/sh\n'); // 可执行文件必须真实存在（resolveBinary 只认「存在且是文件」）
  makePattern('zz-installed', `  darwin: [${bin}]\n  linux: [${bin}]\n  win: [${bin}]`); // 内联数组、路径不带引号（JSON.parse 会炸的写法）；三平台都给，CI 矩阵每个 runner 都应命中
  makePattern('zz-missing', '  darwin:\n    - /no/such/cdpa-demo\n  linux:\n    - /no/such/cdpa-demo\n  win:\n    - C:\\no\\such\\cdpa-demo'); // 列表项写法，三平台都无此文件
  writeUserReg({
    'zz-installed': { port: 9390, binary: 'zz-installed' }, // binary 存的是名称路由 slug，不是路径
    'zz-missing': { port: 9391, binary: 'zz-missing' },
    'zz-nopat': { port: 9392, binary: 'zz-nopat' }, // 没有 pattern 文件 → 无从判断
  });
  const rows = await appsWithStatus({ timeoutMs: 300 });
  const a = rows.find((r) => r.name === 'zz-installed');
  assert.equal(a.installed, true);
  assert.equal(a.installSrc, 'pattern'); // 惯例候选命中
  assert.equal(a.binary, bin);
  assert.equal(a.status, 'offline'); // 探测的假端口没人听
  const m = rows.find((r) => r.name === 'zz-missing');
  assert.equal(m.installed, false);
  assert.equal(m.binary, null);
  const n = rows.find((r) => r.name === 'zz-nopat');
  assert.equal(n.installed, null);
});

// ---- 方案四：安装信号四级链 ----

test('installSignal：注册表实测 binaryPath 最优先；实测路径失效则落到 pattern 候选；全无 → false；无可判断 → null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-sig-'));
  const bin = path.join(dir, 'tool');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  // ② 注册表实测路径（user）
  assert.deepEqual(installSignal({ binaryPath: bin }, {}), { installed: true, src: 'user' });
  // 实测路径失效 → 落到 ③ pattern 候选
  const decl = { binary: { [process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win' : 'linux']: [bin] } };
  assert.deepEqual(installSignal({ binaryPath: '/no/such/tool' }, decl), { installed: true, src: 'pattern' });
  // ④ 只有 data_dir 命中 → data（推断）；键用当前平台（CI 矩阵每个 runner 都要命中，别写死 darwin）
  const KEY = process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win' : 'linux';
  assert.deepEqual(installSignal(null, { data_dir: { [KEY]: dir } }), { installed: true, src: 'data' });
  // ⑤ 声明了候选但全不存在 → false
  assert.deepEqual(installSignal(null, { binary: { darwin: ['/no/such/a'] } }), { installed: false, src: null });
  // 无声明 / 无 pattern → null（无从判断，不冤枉）
  assert.deepEqual(installSignal(null, {}), { installed: null, src: null });
  assert.deepEqual(installSignal(null, null), { installed: null, src: null });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('registerApp --binary：录入本机实测路径（binaryPath 存进注册表）；路径不存在则拒绝；浏览器型拒收', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-regbin-'));
  const bin = path.join(dir, 'Demo');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  // 本文件自己的假 pattern：binary 候选全不存在（e.binary=null，正好隔离出 binaryPath 的贡献）。
  // registerApp 走 validateAppPattern，比 makePattern 多要求 check 围栏，所以这里直接写完整文件
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_DIR, 'app_demoext.md'), ['---', 'app: demoext', 'port: 9390', 'verified_app_version: 1.0.0', 'updated: 2026-12-25', 'targets_topology: one', 'binary:',
    '  darwin: [/no/such/cdpa-demoext]', '  linux: [/no/such/cdpa-demoext]', '  win: [C:\\no\\such\\cdpa-demoext]', '---', '## 用', '### 探活', '```check', 'name: 探活', 'eval: 1 + 1', 'expect: 2', '```', ''].join('\n'));
  const r = await registerApp('demoext', { binaryPath: bin });
  assert.equal(r.binaryPath, bin);
  const e = allEntries().find((x) => x.name === 'demoext');
  assert.equal(e.binaryPath, bin);
  await assert.rejects(registerApp('demoext', { binaryPath: '/no/such/Demo' }), /--binary 指向的路径不存在或不是文件/);
  // 浏览器型（chrome 走内置 pattern，backend: web-access）拒收 --binary
  await assert.rejects(registerApp('chrome', { binaryPath: bin }), /--binary 只用于桌面 app/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('appsWithStatus 方案四链：实测路径命中 [user]；只有 data_dir 命中 [data]（可能已卸载）；binary 与 data_dir 都不在 → ✗', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-apps-'));
  const bin = path.join(dir, 'user-bin');
  fs.writeFileSync(bin, '#!/bin/sh\n');
  const dd = path.join(dir, 'userdata');
  fs.mkdirSync(dd);
  // 两个假 pattern：zz-user 的 binary 候选全不存在（逼出 binaryPath 的贡献）；zz-data 只声明 data_dir
  makePattern('zz-user', '  darwin: [/no/such/zz-user]\n  linux: [/no/such/zz-user]\n  win: [C:\\no\\such\\zz-user]');
  makePattern('zz-data', `  darwin: [${dd}]\n  linux: [${dd}]\n  win: [${dd}]`, 'data_dir'); // 只声明 data_dir：目录存在即「装过/用过」推断
  writeUserReg({
    'zz-user': { port: 9393, binary: 'zz-user', binaryPath: bin },
    'zz-data': { port: 9394, binary: 'zz-data' },
  });
  const rows = await appsWithStatus({ timeoutMs: 300 });
  const u = rows.find((r) => r.name === 'zz-user');
  assert.equal(u.installed, true);
  assert.equal(u.installSrc, 'user');
  assert.equal(u.binary, bin);
  const d = rows.find((r) => r.name === 'zz-data');
  assert.equal(d.installed, true);
  assert.equal(d.installSrc, 'data');
  assert.equal(d.binary, null); // data 命中说明不了可执行文件在哪
  fs.rmSync(dir, { recursive: true, force: true });
});
