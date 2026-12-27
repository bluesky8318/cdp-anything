import test from 'node:test';
import assert from 'node:assert/strict';
import { absolutizeLinks, checkGuard, compareVersion, extractChangelogSection, hasChangelogSection, parseVersion, RELEASE_SOURCE_RE } from '../../.github/scripts/release-lib.mjs';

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

test('absolutizeLinks：仓库内相对链接改成指向 tag 的完整网址（行内链接与图片）', () => {
  const src = '- 口径见 [ADR-0004](docs/adr/0004-release-process-main-develop.md)，用法见 [README](./README.md#安装)，截图 ![示例](docs/img/a.png)。';
  assert.equal(
    absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }),
    '- 口径见 [ADR-0004](https://github.com/o/r/blob/v1.0.0/docs/adr/0004-release-process-main-develop.md)，用法见 [README](https://github.com/o/r/blob/v1.0.0/README.md#安装)，截图 ![示例](https://github.com/o/r/blob/v1.0.0/docs/img/a.png)。',
  );
});

test('absolutizeLinks：已经是完整网址、mailto、页内锚点、协议相对的都不动；带标题的保留标题', () => {
  const src = ['- [issue](https://github.com/o/r/issues/10)、[邮件](mailto:a@b.c)、[锚](#变更)、[协议相对](//example.com/x)、[本地](file:///tmp/a.md)', '- [带标题](docs/a.md "标题")、[根路径](/docs/b.md)'].join('\n');
  assert.equal(
    absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }),
    ['- [issue](https://github.com/o/r/issues/10)、[邮件](mailto:a@b.c)、[锚](#变更)、[协议相对](//example.com/x)、[本地](file:///tmp/a.md)', '- [带标题](https://github.com/o/r/blob/v1.0.0/docs/a.md "标题")、[根路径](https://github.com/o/r/blob/v1.0.0/docs/b.md)'].join('\n'),
  );
});

test('absolutizeLinks：行首的引用式定义也改；正文里的 [文字][标签] 与目标带空格的不动', () => {
  const src = '见 [ADR-0004][adr4]。\n\n[adr4]: docs/adr/0004-x.md\n[abs]: https://example.com/x\n- 中间出现的 [不是定义]: docs/y.md\n- [带空格](<docs/y z.md>)';
  assert.equal(
    absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }),
    '见 [ADR-0004][adr4]。\n\n[adr4]: https://github.com/o/r/blob/v1.0.0/docs/adr/0004-x.md\n[abs]: https://example.com/x\n- 中间出现的 [不是定义]: docs/y.md\n- [带空格](<docs/y z.md>)',
  );
});

test('absolutizeLinks：接到发版链路上——CHANGELOG 小节抽取后整体改写', () => {
  const changelog = '## [Unreleased]\n\n## [0.7.0] - 2026-12-27\n\n### 变更\n\n- 流程见 [ADR-0004](docs/adr/0004-release-process-main-develop.md)。\n\n## [0.6.0] - 2026-12-26\n\n- 旧版';
  assert.equal(absolutizeLinks(extractChangelogSection(changelog, v('0.7.0')), { repository: 'o/r', ref: 'v0.7.0' }), '### 变更\n\n- 流程见 [ADR-0004](https://github.com/o/r/blob/v0.7.0/docs/adr/0004-release-process-main-develop.md)。');
});

test('absolutizeLinks：行内代码里的不动，同一行代码外面的照改', () => {
  const src = '- 把 CHANGELOG 小节里指向仓库内文件的相对链接（如 `[ADR-0004](docs/adr/…)`）改写成完整网址，口径见 [ADR-0004](docs/adr/0004-x.md)。';
  assert.equal(
    absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }),
    '- 把 CHANGELOG 小节里指向仓库内文件的相对链接（如 `[ADR-0004](docs/adr/…)`）改写成完整网址，口径见 [ADR-0004](https://github.com/o/r/blob/v1.0.0/docs/adr/0004-x.md)。',
  );
});

test('absolutizeLinks：行内代码按 CommonMark 配对——双反引号里的单反引号算内容，没闭合的到行尾都不动', () => {
  const src = [
    '- ``a `[x](docs/a.md)` b``，而 [y](docs/b.md) 在代码外',
    '- 没闭合的 `[z](docs/c.md) 到行尾 [w](docs/d.md)',
    '- 下一行照常 [v](docs/e.md)',
  ].join('\n');
  const want = [
    '- ``a `[x](docs/a.md)` b``，而 [y](https://github.com/o/r/blob/v1.0.0/docs/b.md) 在代码外',
    '- 没闭合的 `[z](docs/c.md) 到行尾 [w](docs/d.md)',
    '- 下一行照常 [v](https://github.com/o/r/blob/v1.0.0/docs/e.md)',
  ].join('\n');
  assert.equal(absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }), want);
});

test('absolutizeLinks：引用式定义只在行首才算——行首是代码的不动，代码后面的照改', () => {
  const src = '`[标签]`: docs/t.md，而 [u](docs/u.md) 照改\n[adr4]: docs/adr/0004-x.md';
  assert.equal(absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }), '`[标签]`: docs/t.md，而 [u](https://github.com/o/r/blob/v1.0.0/docs/u.md) 照改\n[adr4]: https://github.com/o/r/blob/v1.0.0/docs/adr/0004-x.md');
});

test('absolutizeLinks：围栏代码块（``` 与 ~~~）里整块不动，块前块后的照改', () => {
  const src = [
    '改写前：[a](docs/a.md)',
    '```md',
    '[b](docs/b.md)',
    '[def]: docs/c.md',
    '```',
    '中间：[d](docs/d.md)',
    '~~~',
    '```', // 围栏里的另一种围栏符只是内容，不闭合
    '[e](docs/e.md)',
    '~~~',
    '改写后：[f](docs/f.md)',
  ].join('\n');
  const want = [
    '改写前：[a](https://github.com/o/r/blob/v1.0.0/docs/a.md)',
    '```md',
    '[b](docs/b.md)',
    '[def]: docs/c.md',
    '```',
    '中间：[d](https://github.com/o/r/blob/v1.0.0/docs/d.md)',
    '~~~',
    '```',
    '[e](docs/e.md)',
    '~~~',
    '改写后：[f](https://github.com/o/r/blob/v1.0.0/docs/f.md)',
  ].join('\n');
  assert.equal(absolutizeLinks(src, { repository: 'o/r', ref: 'v1.0.0' }), want);
});
test('absolutizeLinks：缺 repository 或 ref 直接报错，不发出坏链接', () => {
  assert.throws(() => absolutizeLinks('[a](docs/a.md)', { ref: 'v1' }), /repository/);
  assert.throws(() => absolutizeLinks('[a](docs/a.md)', { repository: 'o/r' }), /ref/);
});
