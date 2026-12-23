// register.test.mjs — 回归（真软件冒烟发现）：显式 --port 在 9300-9399 段外 → 按原样登记为外部固定端口（不顺延、不谎报「被占」）；
// binary 解析不到就登记 null（以前会把目录 / 或文件名写进去）。注册表与本地 pattern 都放在临时 CDPA_HOME 下：
// 必须在 import 任何 src 模块之前设置环境变量（paths.mjs 在加载时读取）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-register-'));
process.env.CDPA_HOME = home;
const KEY = process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win' : 'linux';
const { registerApp, allEntries, reservedPorts } = await import('../../scripts/registry.mjs');

// 外部固定端口选一个内置 registry 没登记的：内置 pattern 会随版本增加，写死端口迟早撞车（9223 已是小豆芽的）
const EXT = [9227, 9228, 9229, 9230, 9231].find((p) => !reservedPorts().has(p));
assert.ok(EXT, '备用外部端口全被内置 registry 占了，换一批');
const localPattern = (app) => [
  '---',
  `app: ${app}`,
  'binary:',
  `  ${KEY}: [/nonexistent/Demo.app/Contents/MacOS/Demo]`,
  `port: ${EXT}`,
  'attach_only: true',
  'verified_app_version: 0.0.0-test',
  'updated: 2026-12-22',
  'targets_topology: |',
  '  测试用',
  '---',
  '',
  '```check',
  'eval: true',
  'expect: true',
  '```',
].join('\n');
fs.mkdirSync(path.join(home, 'patterns'), { recursive: true });
fs.writeFileSync(path.join(home, 'patterns', 'app_demoext.md'), localPattern('demoext'));
fs.writeFileSync(path.join(home, 'patterns', 'app_demoext2.md'), localPattern('demoext2'));

test('registerApp：--port 段外（CLI 传字符串）→ 原样登记、external: true、attach_only 随 pattern 登记、不顺延；binary 解析不到登记 null', async () => {
  const r = await registerApp('demoext', { port: String(EXT) });
  assert.equal(r.port, EXT);
  assert.equal(r.external, true);
  assert.equal(r.drifted, false);
  const e = allEntries().find((x) => x.name === 'demoext');
  assert.equal(Number(e.port), EXT);
  assert.equal(e.external, true);
  assert.equal(e.attach_only, true); // 登记进注册表：离线提示才知道该提示「手动启动」而不是「带参数启动」
  assert.equal(e.binary, null);
  assert.match(e.portNote, new RegExp(`外部固定端口 ${EXT}`));
});

test('registerApp：另一个 app 想登记同一个外部端口 → 拒绝并点名端口归属，不落盘（两个 app 不能共用一个调试端口）', async () => {
  await assert.rejects(
    registerApp('demoext2', { port: String(EXT) }),
    (e) => /已登记给「demoext」/.test(e.message) && /直接 cdpa\.mjs use demoext/.test(e.message) && !/换一个/.test(e.message),
  );
  assert.equal(allEntries().some((x) => x.name === 'demoext2'), false);
});

test('registerApp：不指定端口 → 段内自动分配（覆盖旧条目，不再带 external）；非法端口直接报错', async () => {
  const r = await registerApp('demoext', {});
  assert.ok(r.port >= 9300 && r.port <= 9399);
  assert.equal(r.external, false);
  const e = allEntries().find((x) => x.name === 'demoext');
  assert.equal(e.external, undefined);
  assert.equal(e.attach_only, true); // pattern 仍是 attach_only，换端口不该丢
  await assert.rejects(registerApp('demoext', { port: '70000' }), /--port 必须是 1-65535 的整数/);
});

test.after(() => fs.rmSync(home, { recursive: true, force: true }));
