// pattern.test.mjs — pattern.mjs 单元测试（合成数据，无外部依赖）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, parseChecks, typeOf, findBinary, findDataDir } from '../../scripts/pattern.mjs';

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

// ---- 方案四：binary / data_dir 存在性探测（findBinary / findDataDir）----

test('findBinary：存在且是文件的候选命中；目录不算；全不存在 → null；字符串候选按单元素数组处理', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-fb-'));
  const bin = dir + '/tool';
  fs.writeFileSync(bin, '#!/bin/sh\n');
  const KEY = process.platform === 'win32' ? 'win' : process.platform; // pattern 的平台键走 platformKey 映射（win32→win），别用原始 process.platform 当键
  assert.equal(findBinary({ binary: { [KEY]: [bin, '/no/such/a'] } }), bin); // 首个命中的返回
  assert.equal(findBinary({ binary: { [KEY]: dir } }), null); // 目录不是可执行文件
  assert.equal(findBinary({ binary: { [KEY]: ['/no/such/a'] } }), null);
  assert.equal(findBinary({}), null); // 没声明
  assert.equal(findBinary({ binary: { [KEY]: bin } }), bin); // 字符串候选 = 单元素数组
  fs.rmSync(dir, { recursive: true, force: true });
});

test('findDataDir：存在的目录命中（不要求 Local State——桌面 app 的数据目录多数没有）；~ 按 home 展开；不存在 → null', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-fd-'));
  const dd = home + '/Application Support/DemoApp';
  fs.mkdirSync(dd, { recursive: true }); // 空目录也算（卸载残留也是「装过」的证据）
  const KEY = process.platform === 'win32' ? 'win' : process.platform; // platformKey 映射（win32→win）
  assert.equal(findDataDir({ data_dir: { [KEY]: [dd] } }, { home }), path.resolve(dd)); // 实现返回 path.resolve 后的规范路径（win 上混斜杠会被归一化）
  assert.equal(findDataDir({ data_dir: { [KEY]: '~/Application Support/DemoApp' } }, { home }), path.resolve(dd)); // ~ 展开
  assert.equal(findDataDir({ data_dir: { [KEY]: ['/no/such/dir'] } }, { home }), null);
  assert.equal(findDataDir({}, { home }), null);
  fs.rmSync(home, { recursive: true, force: true });
});

test('findBinary / findDataDir：候选里的 %VAR% 占位符按平台展开（Windows 的 %LOCALAPPDATA% / %APPDATA%）；未定义变量保留原样 → 不命中', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-winpath-'));
  const exe = path.join(dir, 'App.exe');
  fs.writeFileSync(exe, 'MZ');
  const dataDir = path.join(dir, 'User Data');
  fs.mkdirSync(dataDir);
  const env = { CDPA_TEST_DIR: dir };
  // 用自定义变量名 + 宿主真实临时目录：在任意宿主上都能验证「展开后再 stat」这条链路
  assert.equal(findBinary({ binary: { win: ['%CDPA_TEST_DIR%/App.exe'] } }, { platform: 'win32', env }), dir + path.sep + 'App.exe');
  assert.equal(findBinary({ binary: { win: ['%CDPA_TEST_DIR%/missing.exe'] } }, { platform: 'win32', env }), null);
  assert.equal(findBinary({ binary: { win: ['%CDPA_UNDEFINED_VAR%/App.exe'] } }, { platform: 'win32', env }), null);
  assert.equal(findDataDir({ data_dir: { win: '%CDPA_TEST_DIR%/User Data' } }, { platform: 'win32', env }), path.resolve(dataDir));
  assert.equal(findDataDir({ data_dir: { win: '%CDPA_TEST_DIR%/Missing Dir' } }, { platform: 'win32', env }), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
