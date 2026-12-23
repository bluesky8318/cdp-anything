// schema.test.mjs — app 型 pattern 格式校验（CI 可跑；真机正确性由贡献者的 doctor 输出保证）
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFromDir, BUILTIN_DIR } from '../../scripts/pattern.mjs';
import { validateAppPattern } from '../../scripts/validate.mjs';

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

test('fixture：浏览器型（backend: web-access）无端口、无可执行文件也合法', () => {
  const r = validateAppPattern(new URL('./fixtures/browser-valid.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.meta.backend, 'web-access');
  assert.equal(r.meta.attach_only, true, '行尾注释不得把 true 变成字符串');
  assert.equal(r.meta.inspect_url, 'chrome://inspect/#remote-debugging');
});

test('fixture：浏览器型缺 inspect_url 被检出；桌面型缺端口/缺 binary 被检出', () => {
  const b = validateAppPattern(new URL('./fixtures/browser-no-inspect.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.equal(b.ok, false);
  assert.ok(b.errors.some((e) => e.includes('inspect_url')), b.errors.join('; '));
  const d = validateAppPattern(new URL('./fixtures/valid.fixture.md', import.meta.url).pathname, { enforceName: false });
  assert.deepEqual(d.errors, []);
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
