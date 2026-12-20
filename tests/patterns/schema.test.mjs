// schema.test.mjs — app 型 pattern 格式校验（CI 可跑；真机正确性由贡献者的 doctor 输出保证）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter, parseChecks, typeOf, loadFromDir, BUILTIN_DIR } from '../../src/pattern.mjs';

export function validateAppPattern(file, { enforceName = true } = {}) {
  const errors = [];
  const raw = fs.readFileSync(file, 'utf8');
  if (enforceName && typeOf(path.basename(file)) !== 'app') errors.push('文件名前缀必须是 app_');
  const { meta, body } = parseFrontmatter(raw);
  for (const key of ['app', 'port', 'verified_app_version', 'updated', 'targets_topology']) {
    if (meta[key] === undefined) errors.push(`缺必填字段：${key}`);
  }
  if (meta.binary === undefined || typeof meta.binary !== 'object' || Object.keys(meta.binary).length === 0) {
    errors.push('缺 binary 平台候选');
  }
  const checks = parseChecks(body);
  if (checks.length === 0) errors.push('没有任何 check 检查点');
  for (const c of checks) if (!c.eval) errors.push(`检查点 ${c.name} 缺 eval`);
  return { ok: errors.length === 0, errors, meta, checks };
}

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
