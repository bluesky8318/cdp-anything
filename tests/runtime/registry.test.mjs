// registry.test.mjs — 端口分配与注册表合并逻辑（纯函数注入探测，无真机依赖）
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickPort, PORT_MIN, PORT_MAX, builtinEntries, allEntries } from '../../scripts/registry.mjs';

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
