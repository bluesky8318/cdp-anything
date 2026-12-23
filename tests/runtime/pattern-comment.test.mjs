// pattern-comment.test.mjs — frontmatter 行尾注释与 # 字符的边界（parseScalar）
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontmatter } from '../../scripts/pattern.mjs';

test('frontmatter：行尾注释被截断，布尔/数字不再被解析成字符串', () => {
  const { meta } = parseFrontmatter('---\napp: chrome\nattach_only: true  # 浏览器必标\nport: 9301 # 端口\nenabled: false\n---\n');
  assert.equal(meta.attach_only, true);
  assert.equal(meta.port, 9301);
  assert.equal(meta.enabled, false);
  assert.equal(meta.app, 'chrome');
});

test('frontmatter：URL 里的 # 与引号内的 # 不受影响', () => {
  const { meta } = parseFrontmatter('---\ninspect_url: chrome://inspect/#remote-debugging\nnote: "a # b"\n---\n');
  assert.equal(meta.inspect_url, 'chrome://inspect/#remote-debugging');
  assert.equal(meta.note, 'a # b');
});
