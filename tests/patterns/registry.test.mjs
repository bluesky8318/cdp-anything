// registry.test.mjs — registry.json 一致性：端口唯一、在段内、条目与 app_*.md 文件一一对应
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_DIR } from '../../scripts/pattern.mjs';

const registry = JSON.parse(fs.readFileSync(path.join(BUILTIN_DIR, 'registry.json'), 'utf8'));
const patternFiles = fs.readdirSync(BUILTIN_DIR).filter((f) => /^app_.+\.md$/.test(f));

test('registry：端口全局唯一（浏览器型条目无端口，不参与）', () => {
  const ports = registry.clis.filter((c) => c.port != null).map((c) => c.port);
  assert.equal(new Set(ports).size, ports.length, `端口重复：${ports.join(', ')}`);
});

// 两类端口：cdpa 分配的 9300-9399 段内端口；external: true = app 自己固定开的调试口（主进程写死 --remote-debugging-port），按实际值登记且必须 attach_only
test('registry：端口在 9300-9399 段内；external 条目必须在段外、端口合法且 attach_only', () => {
  for (const c of registry.clis.filter((c) => c.port != null)) {
    if (c.external === true) {
      assert.ok(Number.isInteger(c.port) && c.port >= 1 && c.port <= 65535, `${c.name} 的外部端口 ${c.port} 不合法`);
      assert.ok(c.port < 9300 || c.port > 9399, `${c.name} 标了 external 但端口 ${c.port} 在段内——段内端口不该标 external`);
      assert.equal(c.attach_only, true, `${c.name} 自己开调试口，必须 attach_only: true（cdpa 不替它加参数重启）`);
      continue;
    }
    assert.ok(c.port >= 9300 && c.port <= 9399, `${c.name} 的端口 ${c.port} 不在 9300-9399`);
  }
});

test('registry：浏览器型条目（backend: web-access）不设端口、必须 attach_only', () => {
  for (const c of registry.clis.filter((c) => c.backend === 'web-access')) {
    assert.equal(c.port, undefined, `${c.name} 是浏览器型，不应有固定端口`);
    assert.equal(c.attach_only, true, `${c.name} 浏览器型必须 attach_only: true`);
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

// 已知不支持的软件（打不开调试口；本项目只走 CDP，不换通道）——字段齐全，agent 才能按名字对上并说出原因
test('registry：unsupported 条目字段齐全、日期合法、slug 不与已注册软件重名', () => {
  const names = new Set(registry.clis.map((c) => c.name));
  for (const u of registry.unsupported ?? []) {
    for (const k of ['name', 'slug', 'bundle_id', 'tested_app_version', 'checked', 'reason']) {
      assert.ok(typeof u[k] === 'string' && u[k].length > 0, `unsupported.${u.slug ?? '?'} 缺 ${k}`);
    }
    assert.match(u.checked, /^\d{4}-\d{2}-\d{2}$/, `${u.slug} 的 checked 不是日期`);
    assert.ok(!names.has(u.slug), `不支持的软件 ${u.slug} 不能同时是已注册软件`);
  }
});
