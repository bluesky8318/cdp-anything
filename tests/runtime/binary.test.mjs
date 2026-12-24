// binary.test.mjs — 回归（真软件冒烟发现）：规范示例的无引号候选数组必须解析成数组；resolveBinary 只认「存在且是文件」
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontmatter, resolveBinary } from '../../scripts/pattern.mjs';

const KEY = process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win' : 'linux';

test('frontmatter：无引号数组（规范示例写法）→ 数组；单元素也是数组，不是字符串', () => {
  const { meta } = parseFrontmatter([
    '---',
    'app: demo',
    'binary:',
    // 解析与宿主平台无关：键名写死 darwin，在 linux 宿主上才不会和下一行的 linux: 重名
    '  darwin: [/Applications/Demo.app/Contents/MacOS/Demo]',
    '  linux: [/opt/demo/demo, /usr/bin/demo]',
    '---',
  ].join('\n'));
  assert.deepEqual(meta.binary.darwin, ['/Applications/Demo.app/Contents/MacOS/Demo']);
  assert.deepEqual(meta.binary.linux, ['/opt/demo/demo', '/usr/bin/demo']);
});

test('resolveBinary：只有「存在且是文件」的候选才算命中；目录（/）与裸字符串都不算', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdpa-bin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'demo-bin');
  fs.writeFileSync(file, '#!/bin/sh\n');
  assert.equal(resolveBinary({ app: 'demo', binary: { [KEY]: [dir, file] } }), file);
  assert.throws(() => resolveBinary({ app: 'demo', binary: { [KEY]: ['/'] } }), /找不到 demo 的可执行文件/);
  assert.throws(() => resolveBinary({ app: 'demo', binary: { [KEY]: '/' } }), /找不到 demo 的可执行文件/);
  assert.throws(() => resolveBinary({ app: 'demo', binary: {} }), /找不到 demo 的可执行文件/);
});
