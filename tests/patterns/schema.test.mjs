import { fileURLToPath } from "node:url";
// schema.test.mjs — app 型 pattern 格式校验（CI 可跑；真机正确性由贡献者的 doctor 输出保证）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadFromDir, BUILTIN_DIR, parseFrontmatter } from '../../scripts/pattern.mjs';
import { validateAppPattern, launchExtraEnv } from '../../scripts/validate.mjs';

// ---------- launch_env（只在特定环境变量下才保留调试开关的 app，如 WorkBuddy 国内版 5.14.0） ----------

const LAUNCH_ENV_OK = ['launch_env:', '  NODE_ENV: development', '  WORKBUDDY_REMOTE_DEBUGGING_PORT: "9334"'];

test('launch_env：映射声明合法并原样读出；数字不加引号会被 JSON 解析成数字，按「必须是非空字符串」检出', (t) => {
  const r = validateAppPattern(writePattern(t, LAUNCH_ENV_OK), { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.meta.launch_env, { NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' });
  assert.deepEqual(launchExtraEnv(r.meta), { NODE_ENV: 'development', WORKBUDDY_REMOTE_DEBUGGING_PORT: '9334' });
  assert.deepEqual(launchExtraEnv({}), {});
  const numeric = validateAppPattern(writePattern(t, ['launch_env:', '  A: 1']), { enforceName: false });
  assert.ok(numeric.errors.some((e) => e.includes('launch_env.A 的值必须是非空字符串')), numeric.errors.join('; '));
});

test('launch_env：空映射、非法键、ELECTRON_RUN_AS_NODE / NODE_OPTIONS、与 attach_only 同写 → 都检出', (t) => {
  const empty = validateAppPattern(writePattern(t, ['launch_env: {}']), { enforceName: false });
  assert.ok(empty.errors.some((e) => e.includes('launch_env 若声明必须是非空映射')), empty.errors.join('; '));
  const badKey = validateAppPattern(writePattern(t, ['launch_env:', '  A-B: x']), { enforceName: false });
  assert.ok(badKey.errors.some((e) => e.includes('launch_env 的键不是合法的环境变量名：A-B')), badKey.errors.join('; '));
  for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) {
    const r = validateAppPattern(writePattern(t, ['launch_env:', `  ${key}: "1"`]), { enforceName: false });
    assert.ok(r.errors.some((e) => e.includes(`launch_env 不能设置 ${key}`)), r.errors.join('; '));
  }
  const attachOnly = validateAppPattern(writePattern(t, ['attach_only: true', ...LAUNCH_ENV_OK]), { enforceName: false });
  assert.ok(attachOnly.errors.some((e) => e.includes('不该声明 launch_env')), attachOnly.errors.join('; '));
});

test('内置 patterns：全部 app 型通过 schema 校验', () => {
  const patterns = loadFromDir(BUILTIN_DIR, 'app');
  for (const p of patterns) {
    const r = validateAppPattern(p.file);
    assert.deepEqual(r.errors, [], `${p.file} 应通过校验：${r.errors.join('; ')}`);
  }
});

test('fixture：合法样例通过', () => {
  const r = validateAppPattern(fileURLToPath(new URL('./fixtures/valid.fixture.md', import.meta.url)), { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.meta.port, 9301);
  assert.equal(r.checks.length, 1);
});

test('fixture：浏览器型（backend: web-access）无端口、无可执行文件也合法', () => {
  const r = validateAppPattern(fileURLToPath(new URL('./fixtures/browser-valid.fixture.md', import.meta.url)), { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.meta.backend, 'web-access');
  assert.equal(r.meta.attach_only, true, '行尾注释不得把 true 变成字符串');
  assert.equal(r.meta.inspect_url, 'chrome://inspect/#remote-debugging');
});

test('fixture：浏览器型缺 inspect_url 被检出；桌面型缺端口/缺 binary 被检出', () => {
  const b = validateAppPattern(fileURLToPath(new URL('./fixtures/browser-no-inspect.fixture.md', import.meta.url)), { enforceName: false });
  assert.equal(b.ok, false);
  assert.ok(b.errors.some((e) => e.includes('inspect_url')), b.errors.join('; '));
  const d = validateAppPattern(fileURLToPath(new URL('./fixtures/valid.fixture.md', import.meta.url)), { enforceName: false });
  assert.deepEqual(d.errors, []);
});

test('fixture：缺必填字段被检出', () => {
  const r = validateAppPattern(fileURLToPath(new URL('./fixtures/bad-frontmatter.fixture.md', import.meta.url)), { enforceName: false });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.startsWith('缺必填字段')));
});

test('fixture：无检查点被检出', () => {
  const r = validateAppPattern(fileURLToPath(new URL('./fixtures/no-checks.fixture.md', import.meta.url)), { enforceName: false });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('检查点')));
});


// ---------- default_target_filter / target_tiebreak（同一域名下多种视图的 app 用，如 Figma） ----------

function writePattern(t, frontmatterExtra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-schema-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'app_x.md');
  const text = [
    '---',
    'app: x',
    'port: 9390',
    'binary:',
    '  darwin: [/usr/bin/true]',
    ...frontmatterExtra,
    'verified_app_version: 1.0.0',
    'updated: 2026-12-24',
    'targets_topology: |',
    '  测试用',
    '---',
    '',
    '```check',
    'eval: 1',
    'expect: 1',
    '```',
    '',
  ].join('\n');
  fs.writeFileSync(file, text);
  return file;
}

const FILTER_OK = [
  'default_target: www.figma.com',
  'default_target_filter: |',
  "  !!document.querySelector('[data-testid=file-browser-desktop-header]')",
  'target_tiebreak: viewport',
];

test('default_target_filter + target_tiebreak：与 default_target 一起声明 → 合法，表达式原样读出', (t) => {
  const r = validateAppPattern(writePattern(t, FILTER_OK), { enforceName: false });
  assert.deepEqual(r.errors, []);
  assert.equal(r.meta.default_target, 'www.figma.com');
  assert.equal(r.meta.target_tiebreak, 'viewport');
  assert.equal(r.meta.default_target_filter, "!!document.querySelector('[data-testid=file-browser-desktop-header]')");
});

test('default_target_filter：缺 default_target、不是合法 JS 表达式 → 都检出', (t) => {
  const noDefault = validateAppPattern(writePattern(t, FILTER_OK.slice(1)), { enforceName: false });
  assert.ok(noDefault.errors.some((e) => e.includes('声明了 default_target_filter 就必须声明 default_target')), noDefault.errors.join('; '));
  const badJs = validateAppPattern(writePattern(t, ['default_target: www.figma.com', 'default_target_filter: |', '  document.querySelector(']), { enforceName: false });
  assert.ok(badJs.errors.some((e) => e.startsWith('default_target_filter 不是合法的 JS 表达式')), badJs.errors.join('; '));
  const empty = validateAppPattern(writePattern(t, ['default_target: www.figma.com', 'default_target_filter: "  "']), { enforceName: false });
  assert.ok(empty.errors.some((e) => e.includes('default_target_filter 若声明必须是非空字符串')), empty.errors.join('; '));
});

test('target_tiebreak：只认 viewport；default_target 仍须是非空字符串', (t) => {
  const bad = validateAppPattern(writePattern(t, ['default_target: www.figma.com', 'target_tiebreak: largest']), { enforceName: false });
  assert.ok(bad.errors.some((e) => e.startsWith('target_tiebreak 若声明必须是 viewport')), bad.errors.join('; '));
  const emptyDefault = validateAppPattern(writePattern(t, ['default_target: ""']), { enforceName: false });
  assert.ok(emptyDefault.errors.some((e) => e.startsWith('default_target 若声明必须是非空字符串')), emptyDefault.errors.join('; '));
});

test('parseFrontmatter：binary.<platform> 下的列表项写法与内联数组等价', () => {
  const list = `---
app: winprobe
binary:
  win:
    - C:/Program Files/Google/Chrome/Application/chrome.exe
    - C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe
targets_topology: |
  手动带调试口启动
---
`;
  const inline = `---
app: winprobe
binary:
  win: [C:/Program Files/Google/Chrome/Application/chrome.exe, C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe]
targets_topology: |
  手动带调试口启动
---
`;
  assert.deepEqual(parseFrontmatter(list).meta.binary, parseFrontmatter(inline).meta.binary);
  assert.deepEqual(parseFrontmatter(list).meta.binary.win, [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ]);
});
