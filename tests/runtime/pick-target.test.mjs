// pick-target.test.mjs — 回归：--target / default_target 的匹配规则（精确优先、歧义报错、包含匹配须唯一）
// 背景：小米云服务的「云相册」与「设置」两个 webview 的 title 都是 Xiaomi Cloud——按 title 取 target 会静默落到设置页
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTarget } from '../../scripts/cdp.mjs';

const ASAR = 'file:///x/app.asar/entries/';
const PAGE = { id: 'P1', type: 'page', title: '小米云服务', url: ASAR + 'index.html' };
const GALLERY = { id: 'G1', type: 'webview', title: 'Xiaomi Cloud', url: ASAR + 'gallery.html#/photos' };
const SETTINGS = { id: 'S1', type: 'webview', title: 'Xiaomi Cloud', url: ASAR + 'settings.html#/' };

test('精确匹配：id 命中 1 个 → 用它', () => {
  assert.equal(pickTarget([GALLERY, PAGE, SETTINGS], 'G1'), GALLERY);
});

test('精确匹配：完整 url 命中 1 个 → 用它', () => {
  assert.equal(pickTarget([GALLERY, PAGE], ASAR + 'gallery.html#/photos'), GALLERY);
});

test('精确匹配：title 只有一个 target 用 → 用它', () => {
  assert.equal(pickTarget([GALLERY, PAGE], 'Xiaomi Cloud'), GALLERY);
});

test('歧义：title 被两个 target 共用（设置 + 云相册）→ 报错并列出两个候选，不会落到设置页', () => {
  assert.throws(
    () => pickTarget([SETTINGS, PAGE, GALLERY], 'Xiaomi Cloud'),
    (e) => {
      assert.match(e.message, /有歧义：2 个 target/);
      assert.match(e.message, /settings\.html/);
      assert.match(e.message, /gallery\.html/);
      return true;
    },
  );
});

test('包含匹配：url 片段唯一（不受 hash 变化影响）→ 用它，即使 title 有歧义', () => {
  assert.equal(pickTarget([SETTINGS, PAGE, GALLERY], 'entries/gallery.html'), GALLERY);
  assert.equal(pickTarget([SETTINGS, PAGE, { ...GALLERY, url: ASAR + 'gallery.html#/album/1' }], 'entries/gallery.html').id, 'G1');
});

test('包含匹配：片段命中多个 → 报歧义并列出候选', () => {
  assert.throws(
    () => pickTarget([SETTINGS, PAGE, GALLERY], 'entries/'),
    (e) => {
      assert.match(e.message, /有歧义：3 个 target/);
      return true;
    },
  );
});

test('都没有 → 报「找不到 target：<ref>」', () => {
  assert.throws(() => pickTarget([GALLERY, PAGE], 'nope'), /找不到 target：nope/);
});

test('省略 ref → 第一个 page（原有行为不变）', () => {
  assert.equal(pickTarget([GALLERY, PAGE, SETTINGS], undefined), PAGE);
  assert.throws(() => pickTarget([GALLERY], undefined), /没有 type=page 的 target/);
});