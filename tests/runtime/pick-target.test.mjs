// pick-target.test.mjs — 回归：--target / default_target 的匹配规则（精确优先、歧义报错、包含匹配须唯一）
// 背景：小米云服务的「云相册」与「设置」两个 webview 的 title 都是 Xiaomi Cloud——按 title 取 target 会静默落到设置页
// 另两组：pattern 声明的后续规则——default_target_filter（表达式为 true 的才是默认 target）、target_tiebreak: viewport（歧义时取视口最大的可见 page），
// 以及 probeTarget / measureViewport 的超时行为。背景：Figma 126.13.7 桌面端 = 壳窗口标签条 + 首页内容视图 + 弹出窗口 + 文件标签 + 预加载页，
// 都挂在同一个域名下、文件标签与首页视图的视口一样大（光看 title / url / 视口分不开），且它有一个 Runtime.evaluate 永不返回的 target——每一步都必须有超时
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { pickTarget, pickTargetRanked, probeTarget, measureViewport } from '../../scripts/cdp.mjs';
import { fakeCdpServer, NO_REPLY } from './fixtures/fake-cdp-server.mjs';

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

test('包含匹配：片段命中多个 → 报歧义并列出候选；错误带 code 与候选', () => {
  assert.throws(
    () => pickTarget([SETTINGS, PAGE, GALLERY], 'entries/'),
    (e) => {
      assert.match(e.message, /有歧义：3 个 target/);
      assert.equal(e.code, 'AMBIGUOUS_TARGET');
      assert.equal(e.candidates.length, 3);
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

// ---------- target_tiebreak: viewport ----------

const FIGMA = 'https://www.figma.com';
// 形状照 Figma 126.13.7 启动态：弹出窗口、首页内容视图、隐藏的预加载页都挂在 www.figma.com 下；壳窗口的标签条是 file://
const POPUP = { id: 'F', type: 'page', title: 'Feed – Figma', url: `${FIGMA}/files/1/feed?fuid=2`, webSocketDebuggerUrl: 'ws://x/F' };
const HOME = { id: 'H', type: 'page', title: 'Recents – Figma', url: `${FIGMA}/files/1/recents-and-sharing/recently-viewed?fuid=2`, webSocketDebuggerUrl: 'ws://x/H' };
const PRELOAD = { id: 'N', type: 'page', title: 'New File – Figma', url: `${FIGMA}/desktop_new_tab?fuid=2`, webSocketDebuggerUrl: 'ws://x/N' };
const SHELL = { id: 'S', type: 'page', title: 'Figma', url: 'file:///x/app.asar/shell.html' };
const AREA = { F: 400 * 600, H: 1400 * 862, N: 0 };

test('tiebreak viewport：片段命中弹出窗口 / 首页 / 预加载页 → 取视口最大的首页视图；没命中的 target 不去量', async () => {
  const measured = [];
  const measure = async (t) => { measured.push(t.id); return AREA[t.id] ?? -1; };
  const picked = await pickTargetRanked([SHELL, POPUP, HOME, PRELOAD], 'www.figma.com', { tiebreak: 'viewport', measure });
  assert.equal(picked, HOME);
  assert.deepEqual(measured.sort(), ['F', 'H', 'N']);
});

test('tiebreak viewport：title 完全相同的多个 target（精确匹配歧义）也能决胜', async () => {
  const a = { id: 'A', type: 'webview', title: 'Xiaomi Cloud', url: ASAR + 'settings.html', webSocketDebuggerUrl: 'ws://x/A' };
  const b = { id: 'B', type: 'webview', title: 'Xiaomi Cloud', url: ASAR + 'gallery.html', webSocketDebuggerUrl: 'ws://x/B' };
  const picked = await pickTargetRanked([a, b], 'Xiaomi Cloud', { tiebreak: 'viewport', measure: async (t) => (t.id === 'B' ? 900 : 300) });
  assert.equal(picked, b);
});

test('没声明 tiebreak → 歧义照旧报错（错误原样抛出）', async () => {
  let measured = 0;
  await assert.rejects(
    pickTargetRanked([POPUP, HOME], 'www.figma.com', { measure: async () => { measured += 1; return 1; } }),
    (e) => e.code === 'AMBIGUOUS_TARGET' && /有歧义/.test(e.message),
  );
  assert.equal(measured, 0);
});

test('tiebreak 只接手歧义：找不到 target 的错误原样抛出', async () => {
  await assert.rejects(pickTargetRanked([POPUP], 'nope', { tiebreak: 'viewport', measure: async () => 1 }), /找不到 target：nope/);
});

test('唯一命中 → 直接用，不去量视口', async () => {
  const picked = await pickTargetRanked([SHELL, HOME], 'www.figma.com', { tiebreak: 'viewport', measure: async () => { throw new Error('不该调用'); } });
  assert.equal(picked, HOME);
});

test('匹配到的都不可见（0×0 / 不回应）→ 报错并列出候选，不悄悄选一个', async () => {
  await assert.rejects(
    pickTargetRanked([POPUP, PRELOAD], 'www.figma.com', { tiebreak: 'viewport', measure: async (t) => (t.id === 'N' ? 0 : -1) }),
    (e) => /没有一个可见/.test(e.message) && /desktop_new_tab/.test(e.message) && /\/feed\?fuid=2/.test(e.message),
  );
});

test('可见的几个视口一样大 → 报歧义并列出它们', async () => {
  await assert.rejects(
    pickTargetRanked([POPUP, HOME], 'www.figma.com', { tiebreak: 'viewport', measure: async () => 500 }),
    (e) => /视口一样大（500）/.test(e.message) && /2 个可见/.test(e.message),
  );
});

test('不认识的 tiebreak 值 → 当没声明', async () => {
  await assert.rejects(pickTargetRanked([POPUP, HOME], 'www.figma.com', { tiebreak: 'largest', measure: async () => 1 }), (e) => e.code === 'AMBIGUOUS_TARGET');
});

// ---------- default_target_filter ----------

const FILTER = "!!document.querySelector('[data-testid=file-browser-desktop-header]')";

test('filter：表达式为 true 的才可能是默认 target（首页视图留下，弹出窗口 / 预加载页排除），不去量视口', async () => {
  const probed = [];
  const probe = async (t, expr) => { probed.push([t.id, expr]); return t.id === 'H'; };
  const picked = await pickTargetRanked([SHELL, POPUP, HOME, PRELOAD], 'www.figma.com', { filter: FILTER, tiebreak: 'viewport', probe, measure: async () => { throw new Error('只剩一个，不该量视口'); } });
  assert.equal(picked, HOME);
  assert.deepEqual(probed.map((p) => p[0]).sort(), ['F', 'H', 'N'], '命中的三个都要过过滤器，没命中的不碰');
  assert.ok(probed.every((p) => p[1] === FILTER));
});

test('filter + 视口决胜都分不开（文件标签与首页视图视口一样大）→ 不靠视口，靠过滤器', async () => {
  // 这是 Figma 打开文件后的真实形状：/design/ 文件标签与首页视图都是 1400×862，只有首页视图有 file-browser 头
  const FILE = { id: 'D', type: 'page', title: 'Figma basics – Figma', url: `${FIGMA}/design/KEY/Figma-basics`, webSocketDebuggerUrl: 'ws://x/D' };
  const picked = await pickTargetRanked([HOME, FILE], 'www.figma.com', { filter: FILTER, tiebreak: 'viewport', probe: async (t) => t.id === 'H', measure: async () => 1400 * 862 });
  assert.equal(picked, HOME);
});

test('filter：唯一命中的 target 也要过过滤器——不过就报「默认 target 选不出来」，不悄悄换窗口', async () => {
  let measured = 0;
  await assert.rejects(
    pickTargetRanked([PRELOAD], 'www.figma.com', { filter: FILTER, tiebreak: 'viewport', probe: async () => false, measure: async () => { measured += 1; return 1; } }),
    (e) => /默认 target 选不出来：1 个 target 匹配「www\.figma\.com」/.test(e.message) && /desktop_new_tab/.test(e.message),
  );
  assert.equal(measured, 0);
});

test('filter：命中多个但都不满足 → 报错并列出全部候选', async () => {
  await assert.rejects(
    pickTargetRanked([POPUP, PRELOAD], 'www.figma.com', { filter: FILTER, probe: async () => false }),
    (e) => /默认 target 选不出来：2 个 target 匹配/.test(e.message) && /\/feed\?fuid=2/.test(e.message) && /desktop_new_tab/.test(e.message),
  );
});

test('filter：没声明 filter → 行为同 pickTarget（不探测，歧义照旧）', async () => {
  await assert.rejects(pickTargetRanked([POPUP, HOME], 'www.figma.com', { probe: async () => { throw new Error('不该探测'); } }), (e) => e.code === 'AMBIGUOUS_TARGET');
});

test('filter：找不到 target 的错误原样抛出，不探测', async () => {
  await assert.rejects(pickTargetRanked([POPUP], 'nope', { filter: FILTER, probe: async () => true }), /找不到 target：nope/);
});

// ---------- probeTarget / measureViewport：真 WebSocket 路径 ----------

const settle = () => new Promise((r) => setTimeout(r, 150));

test('probeTarget：严格为 true 才通过（true / 1 / "x" / 0 / 抛错 / 不回应）', async (t) => {
  const srv = await fakeCdpServer({
    evalResult: (expr) => ({ 'Boolean(true)': true, 'Boolean(1)': 1, 'Boolean("x")': 'x', 'Boolean(0)': 0 })[expr],
    handlers: { 'Runtime.evaluate': (p) => (/boom/.test(p.expression) ? { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: boom is not defined' } } } : undefined) },
  });
  t.after(() => srv.close());
  const a = srv.target('A');
  assert.equal(await probeTarget(a, 'true'), true);
  assert.equal(await probeTarget(a, '1'), false, '1 不是严格 true');
  assert.equal(await probeTarget(a, '"x"'), false);
  assert.equal(await probeTarget(a, '0'), false);
  assert.equal(await probeTarget(a, 'boom'), false, '求值抛错 = 不通过');
});

test('probeTarget / measureViewport：target 收下不回 → 超时记 false / -1，不挂死，连接被关掉', async (t) => {
  const srv = await fakeCdpServer({ handlers: { 'Runtime.evaluate': () => NO_REPLY } });
  t.after(() => srv.close());
  const a = srv.target('A');
  const t0 = Date.now();
  assert.equal(await probeTarget(a, 'true', 300), false);
  assert.equal(await measureViewport(a, 300), -1);
  assert.ok(Date.now() - t0 < 2500, `耗时 ${Date.now() - t0}ms`);
  await settle();
  assert.equal(srv.sockets.size, 0, '超时后必须关掉这条连接');
});

test('measureViewport：正常回包 → 面积；量完就断开，不留连接', async (t) => {
  const srv = await fakeCdpServer({ evalResult: () => 1400 * 862 });
  t.after(() => srv.close());
  assert.equal(await measureViewport(srv.target('A'), 3000), 1400 * 862);
  await settle();
  assert.equal(srv.sockets.size, 0);
});

test('measureViewport：隐藏页回 0 → 0（与「拿不到」的 -1 区分）', async (t) => {
  const srv = await fakeCdpServer({ evalResult: () => 0 });
  t.after(() => srv.close());
  assert.equal(await measureViewport(srv.target('A'), 3000), 0);
});

test('measureViewport：握手完就被断开 → -1', async (t) => {
  const srv = await fakeCdpServer({ dropAfterHandshake: true });
  t.after(() => srv.close());
  assert.equal(await measureViewport(srv.target('A'), 3000), -1);
});

test('measureViewport：只接 TCP 不完成握手 → 到超时记 -1，不挂死', async () => {
  const srv = net.createServer((sock) => { sock.on('error', () => {}); sock.on('data', () => {}); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const t0 = Date.now();
    const target = { id: 'A', type: 'page', webSocketDebuggerUrl: `ws://127.0.0.1:${srv.address().port}/devtools/page/A` };
    assert.equal(await measureViewport(target, 300), -1);
    assert.ok(Date.now() - t0 < 2500, `耗时 ${Date.now() - t0}ms`);
  } finally {
    await new Promise((r) => srv.close(() => r()));
  }
});

test('probeTarget / measureViewport：没有 webSocketDebuggerUrl（worker）→ false / -1，不去连', async () => {
  assert.equal(await probeTarget({ id: 'W', type: 'worker' }, 'true'), false);
  assert.equal(await measureViewport({ id: 'W', type: 'worker' }), -1);
});
