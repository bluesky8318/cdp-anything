// pattern.test.mjs — pattern.mjs 单元测试（合成数据，无外部依赖）
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter, parseChecks, typeOf } from '../../scripts/pattern.mjs';

test('frontmatter：标量、布尔、inline 数组', () => {
  const { meta } = parseFrontmatter('---\napp: obsidian\nattach_only: false\nport: 9301\n---\n正文');
  assert.equal(meta.app, 'obsidian');
  assert.equal(meta.attach_only, false);
  assert.equal(meta.port, 9301);
});

test('frontmatter：嵌套 binary 平台候选数组', () => {
  const { meta } = parseFrontmatter('---\nbinary:\n  darwin: ["/Applications/Obsidian.app/Contents/MacOS/Obsidian"]\n  linux: ["/usr/bin/obsidian"]\n---\n');
  assert.deepEqual(meta.binary.darwin, ['/Applications/Obsidian.app/Contents/MacOS/Obsidian']);
  assert.deepEqual(meta.binary.linux, ['/usr/bin/obsidian']);
});

test('frontmatter：多行块（targets_topology |）', () => {
  const { meta } = parseFrontmatter('---\ntargets_topology: |\n  主窗口 = title 含「Obsidian」\n  弹窗是独立 target\n---\n');
  assert.equal(meta.targets_topology, '主窗口 = title 含「Obsidian」\n弹窗是独立 target');
});

test('frontmatter：缺失时 body 为原文', () => {
  const { meta, body } = parseFrontmatter('没有 frontmatter 的正文');
  assert.deepEqual(meta, {});
  assert.equal(body, '没有 frontmatter 的正文');
});

test('check 块解析：eval + expect（JSON 布尔）', () => {
  const checks = parseChecks('前文\n```check\neval: !!document.querySelector(".workspace")\nexpect: true\n```\n后文');
  assert.equal(checks.length, 1);
  assert.equal(checks[0].eval, '!!document.querySelector(".workspace")');
  assert.equal(checks[0].expect, true);
  assert.equal(checks[0].name, 'check-1');
});

test('check 块解析：具名 + 多块', () => {
  const checks = parseChecks('```check\nname: a\neval: 1\nexpect: 1\n```\n中间\n```check\nname: b\neval: 2\nexpect: 2\n```');
  assert.deepEqual(checks.map((c) => c.name), ['a', 'b']);
});

test('typeOf：前缀即型别，非法前缀返回 null', () => {
  assert.equal(typeOf('app_obsidian.md'), 'app');
  assert.equal(typeOf('site_github.com.md'), 'site');
  assert.equal(typeOf('obsidian.md'), null);
  assert.equal(typeOf('readme.md'), null);
});

test('check 块解析：没有 name: 时取围栏上方最近的标题作检查点名', () => {
  const body = [
    '## 检查点',
    '',
    '### browser-identity',
    '```check',
    'eval: navigator.userAgent.includes("Chrome/")',
    'expect: true',
    '```',
    '',
    '### 主窗口已加载',
    '```check',
    'eval: document.title',
    'expect: "小豆芽"',
    '```',
    '',
  ].join('\n');
  const checks = parseChecks(body);
  assert.deepEqual(checks.map((c) => c.name), ['browser-identity', '主窗口已加载']);
  assert.equal(checks[1].expect, '小豆芽');
});

test('check 块解析：name: 优先于标题；同一标题下挂多个检查点时不共用标题名', () => {
  const body = [
    '## 检查点',
    '```check',
    'name: explicit',
    'eval: 1',
    'expect: 1',
    '```',
    '```check',
    'eval: 2',
    'expect: 2',
    '```',
  ].join('\n');
  assert.deepEqual(parseChecks(body).map((c) => c.name), ['explicit', 'check-2']);
});
