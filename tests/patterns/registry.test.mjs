// registry.test.mjs — registry.json 一致性：端口唯一、在段内、条目与 app_*.md 文件一一对应
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_DIR } from '../../src/pattern.mjs';

const registry = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, 'registry.json'), 'utf8'));
const patternFiles = fs.readdirSync(BUILTIN_DIR).filter((f) => /^app_.+\.md$/.test(f));

test('registry：端口全局唯一', () => {
  const ports = registry.clis.map((c) => c.port);
  assert.equal(new Set(ports).size, ports.length, `端口重复：${ports.join(', ')}`);
});

test('registry：端口都在 9300-9399 段', () => {
  for (const c of registry.clis) {
    assert.ok(c.port >= 9300 && c.port <= 9399, `${c.name} 的端口 ${c.port} 不在 9300-9399`);
  }
});

test('registry：每个条目都有对应 pattern 文件', () => {
  for (const c of registry.clis) {
    assert.ok(patternFiles.includes(`app_${c.name}.md`), `${c.name} 缺 patterns/app_${c.name}.md`);
  }
});

test('registry：每个 app_*.md 都已登记', () => {
  for (const f of patternFiles) {
    const name = f.replace(/^app_/, '').replace(/\.md$/, '');
    assert.ok(registry.clis.some((c) => c.name === name), `文件 ${f} 未在 registry.json 登记`);
  }
});
