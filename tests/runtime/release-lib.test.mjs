import test from 'node:test';
import assert from 'node:assert/strict';
import { checkGuard, compareVersion, extractChangelogSection, hasChangelogSection, parseVersion, RELEASE_SOURCE_RE } from '../../.github/scripts/release-lib.mjs';

const v = (raw) => ({ raw, major: Number(raw.split('.')[0]), minor: Number(raw.split('.')[1]), patch: Number(raw.split('.')[2]) });
const CHANGELOG = [
  '# 更新日志',
  '',
  '## [Unreleased]',
  '',
  '### 新增',
  '',
  '- 还没发的东西',
  '',
  '## [0.6.0] - 2026-12-26',
  '',
  '### 新增',
  '',
  '- 这版的正文',
  '',
  '### 修复',
  '',
  '- 修了一个',
  '',
  '## [0.5.0] - 2025-12-25',
  '',
  '### 新增',
  '',
  '- 上一版',
  '',
].join('\n');
const ok = { headRef: 'release/v0.6.0', mainIsAncestor: true, headVersion: v('0.6.0'), baseVersion: v('0.5.0'), tagExists: false, changelogHasSection: true, mainHeadTagged: true };

test('parseVersion：只认 x.y.z，读不到返回 null', () => {
  assert.deepEqual(parseVersion("export const VERSION = '0.6.0';"), v('0.6.0'));
  assert.deepEqual(parseVersion('// 注释\nexport const VERSION = "1.2.3"; // 尾注'), v('1.2.3'));
  assert.equal(parseVersion("export const VERSION = '0.6.0-beta.1';"), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(undefined), null);
});

test('compareVersion：按 major / minor / patch 比', () => {
  assert.equal(compareVersion(v('0.6.0'), v('0.5.9')), 1);
  assert.equal(compareVersion(v('0.6.0'), v('0.6.0')), 0);
  assert.equal(compareVersion(v('0.6.0'), v('0.6.1')), -1);
  assert.equal(compareVersion(v('1.0.0'), v('0.99.99')), 1);
});

test('CHANGELOG 小节：有没有一眼可判，正文到下一节为止', () => {
  assert.equal(hasChangelogSection(CHANGELOG, v('0.6.0')), true);
  assert.equal(hasChangelogSection(CHANGELOG, v('0.6.1')), false);
  assert.equal(extractChangelogSection(CHANGELOG, v('0.6.0')), '### 新增\n\n- 这版的正文\n\n### 修复\n\n- 修了一个');
  assert.equal(extractChangelogSection(CHANGELOG, v('0.5.0')), '### 新增\n\n- 上一版');
  assert.equal(extractChangelogSection(CHANGELOG, v('0.7.0')), null);
  assert.equal(hasChangelogSection('## [0.6.0]\n- 无日期', v('0.6.0')), true);
  assert.equal(hasChangelogSection('## [0.6.0] - 2026-12-26', v('0.6.01')), false);
});

test('发版来源：develop、release/*、hotfix/* 之外一律不是', () => {
  for (const ref of ['develop', 'release/v0.6.0', 'hotfix/v0.5.1']) assert.equal(RELEASE_SOURCE_RE.test(ref), true, ref);
  for (const ref of ['', 'feature/x', 'main', 'release/', 'hotfix/', 'docs/release-process']) assert.equal(RELEASE_SOURCE_RE.test(ref), false, ref);
});

test('闸门放行：main 干净时 develop 直连、release/*、hotfix/* 都可以', () => {
  assert.deepEqual(checkGuard(ok), []);
  assert.deepEqual(checkGuard({ ...ok, headRef: 'develop' }), []);
  assert.deepEqual(checkGuard({ ...ok, headRef: 'hotfix/v0.5.1', headVersion: v('0.5.1') }), []);
});

test('闸门放行：main 的 HEAD 还没有 tag 时（流程刚迁移），只放行 release/* 与 hotfix/*', () => {
  assert.deepEqual(checkGuard({ ...ok, mainHeadTagged: false }), []);
  const failures = checkGuard({ ...ok, mainHeadTagged: false, headRef: 'develop' });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /还没有 tag/);
});

test('闸门拦截：每条前置条件各拦各的，文案点名怎么修', () => {
  const cases = [
    [{ headRef: 'feature/x' }, /不是发版来源.*--base develop/],
    [{ mainIsAncestor: false }, /不含 main 的最新提交/],
    [{ headVersion: null }, /读不到版本号/],
    [{ headVersion: v('0.5.0') }, /0\.5\.0 没有高于 main 当前的 0\.5\.0/],
    [{ tagExists: true }, /v0\.6\.0 这个 tag 已经存在/],
    [{ changelogHasSection: false }, /CHANGELOG\.md 里没有「## \[0\.6\.0\]」/],
    [{ baseVersion: null }, /main 的 scripts\/version\.mjs 里读不到版本号/],
  ];
  for (const [patch, re] of cases) {
    const failures = checkGuard({ ...ok, ...patch });
    assert.equal(failures.length, 1, JSON.stringify(patch));
    assert.match(failures[0], re);
  }
});

test('闸门拦截：功能分支直接提到 main，几条一起报', () => {
  const failures = checkGuard({ ...ok, headRef: 'feature/x', mainIsAncestor: false, mainHeadTagged: false, changelogHasSection: false });
  assert.equal(failures.length, 4);
});
