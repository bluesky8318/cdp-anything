// schema.test.mjs — app 型 pattern 格式校验（CI 可跑；真机正确性由贡献者的 doctor 输出保证）
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFromDir, BUILTIN_DIR } from '../../src/pattern.mjs';
import { validateAppPattern } from '../../src/validate.mjs';

test('内置 patterns：全部 app 型通过 schema 校验', () => {
  const patterns = loadFromDir(BUILTIN_DIR, 'app');
  for (const p of patterns) {
    const r = validateAppPattern(p.file);
    assert.deepEqual(r.errors, [], `${p.file} 应通过校验：${r.errors.join('; ')}`);
  }
});

test('fixture：合法样例通过', () => {
  const r = validateAppPattern(new URL('./fixtures/valid.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.meta.port, 9301);
  assert.equal(r.checks.length, 1);
});

test('fixture：缺必填字段被检出', () => {
  const r = validateAppPattern(new URL('./fixtures/bad-frontmatter.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.startsWith('缺必填字段')));
});

test('fixture：无检查点被检出', () => {
  const r = validateAppPattern(new URL('./fixtures/no-checks.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('检查点')));
});
