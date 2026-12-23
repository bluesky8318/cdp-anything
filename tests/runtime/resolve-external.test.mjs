// resolve-external.test.mjs — 回归：外部固定端口的 app 离线时，提示指向「以该端口启动 / attach」，而不是盲目指向 launch
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApp } from '../../scripts/resolve.mjs';

const entry = { name: 'demoext', port: 9223, external: true, source: 'user' };
const base = { entries: [entry], pattern: null, health: async () => ({}), waDir: null };

test('resolveApp（direct，外部固定端口）：在线 → 端口与 external 透传', async () => {
  const r = await resolveApp('demoext', { ...base, probe: async () => ({ Browser: 'Chrome/138.0.0.0' }) });
  assert.equal(r.backend, 'direct');
  assert.equal(r.port, 9223);
  assert.equal(r.external, true);
});

test('resolveApp（direct，外部固定端口）：离线 → 点名外部端口与两条出路，不提 launch', async () => {
  await assert.rejects(
    resolveApp('demoext', { ...base, probe: async () => { throw new Error('ECONNREFUSED'); } }),
    (e) => /外部固定端口/.test(e.message) && /--remote-debugging-port=9223/.test(e.message) && /cdpa\.mjs attach/.test(e.message) && !/cdpa(\.mjs)? launch/.test(e.message),
  );
});

test('resolveApp（direct，外部固定端口 + attach_only）：离线 → 提示手动启动 app（调试口它自己开），不提 --remote-debugging-port 与 launch', async () => {
  const own = { name: 'selfport', port: 9223, external: true, attach_only: true, source: 'builtin' };
  await assert.rejects(
    resolveApp('selfport', { ...base, entries: [own], probe: async () => { throw new Error('ECONNREFUSED'); } }),
    (e) => /请手动启动 selfport/.test(e.message) && /9223/.test(e.message) && /cdpa 永不 launch/.test(e.message) && !/--remote-debugging-port/.test(e.message) && !/cdpa(\.mjs)? launch/.test(e.message),
  );
});

test('resolveApp（direct，段内端口 + attach_only）：离线 → 同样提示手动启动，不指向 cdpa launch', async () => {
  const own = { name: 'selfin', port: 9305, attach_only: true, source: 'user' };
  await assert.rejects(
    resolveApp('selfin', { ...base, entries: [own], probe: async () => { throw new Error('ECONNREFUSED'); } }),
    (e) => /请手动启动 selfin/.test(e.message) && /9305/.test(e.message) && !/cdpa(\.mjs)? launch/.test(e.message),
  );
});
