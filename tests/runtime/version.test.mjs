// version.test.mjs — 版本号只有一个真源（scripts/version.mjs）：SKILL.md 的 metadata.version 与 CHANGELOG 的最新小节必须跟它一致
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { VERSION } from '../../scripts/version.mjs';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows 检出是 CRLF，按内容匹配

test('VERSION 是语义化版本号', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});

test('SKILL.md 的 metadata.version 与 scripts/version.mjs 一致', () => {
  const fm = read('../../SKILL.md').match(/^---\n[\s\S]*?\n---\n/);
  assert.ok(fm, 'SKILL.md 开头要有 frontmatter');
  const v = fm[0].match(/^\s+version:\s*"?(\d+\.\d+\.\d+)"?\s*$/m);
  assert.ok(v, 'SKILL.md 的 frontmatter 里要有 metadata.version');
  assert.equal(v[1], VERSION);
});

test('CHANGELOG.md 里有当前版本的小节（发版时别漏了更新日志）', () => {
  const headings = [...read('../../CHANGELOG.md').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
  assert.equal(headings[0], VERSION, 'CHANGELOG 里最新的版本小节应该是当前版本');
});
