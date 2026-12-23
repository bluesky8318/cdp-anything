// webaccess.test.mjs — 浏览器后端适配层：用本地假 proxy 校验请求形状与错误映射（不连真浏览器、不碰真 web-access）
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  DEFAULT_PROXY, classifyHealth, clickSelectorAt, clickXY, closeTab, evalIn, getHealth, listTabs, newTab, scrollPage, screenshotTo,
} from '../../scripts/webaccess.mjs';

// 假 proxy：记录每个请求的 method/path/query/body，按 handler 回包
async function startFakeProxy(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const hit = { method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body };
      seen.push(hit);
      const r = handler(hit);
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' });
      res.end(r.raw ?? JSON.stringify(r.json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { proxy: `http://127.0.0.1:${server.address().port}`, seen, close: () => new Promise((r) => server.close(r)) };
}

test('classifyHealth：只认 status ok + connected true（服务在跑 ≠ 连接有效）', () => {
  assert.deepEqual(classifyHealth({ status: 'ok', connected: true, browser: { label: 'Chrome' } }), { usable: true, state: 'connected', browser: 'Chrome', detail: '已连接' });
  const off = classifyHealth({ status: 'ok', connected: false, connectionState: 'disconnected' });
  assert.equal(off.usable, false);
  assert.equal(off.detail, '未连接浏览器');
  assert.equal(classifyHealth({ status: 'ok', connected: false, connectionState: 'connecting' }).detail, '正在连接（connecting）');
  assert.equal(classifyHealth({ status: 'maintenance' }).usable, false);
  assert.equal(classifyHealth(null).usable, false);
});

test('listTabs：归一成 cdpa 的 target 形状（id/type/title/url）', async (t) => {
  const p = await startFakeProxy(() => ({ json: [{ targetId: 'T1', title: 'A', url: 'https://a.test' }] }));
  t.after(() => p.close());
  assert.deepEqual(await listTabs({ proxy: p.proxy }), [{ id: 'T1', type: 'page', title: 'A', url: 'https://a.test' }]);
  assert.equal(p.seen[0].path, '/targets');
});

test('listTabs：非数组响应直接报错（不信 200）', async (t) => {
  const p = await startFakeProxy(() => ({ json: { error: 'x' } }));
  t.after(() => p.close());
  await assert.rejects(() => listTabs({ proxy: p.proxy }), /返回了非数组/);
});

test('动词翻译：eval / clickAt / clickXY / scroll / screenshot / new / close 的请求形状', async (t) => {
  const p = await startFakeProxy((h) => ({ json: h.path === '/eval' ? { value: 42 } : h.path === '/new' ? { targetId: 'NEW1' } : { clicked: true } }));
  t.after(() => p.close());
  assert.equal(await evalIn('T1', 'document.title', { proxy: `${p.proxy}/` }), 42); // 末尾斜杠也接受
  await clickSelectorAt('T1', '#go', { proxy: p.proxy });
  await clickXY('T1', 120, 90, { proxy: p.proxy });
  await scrollPage('T1', { y: 500 }, { proxy: p.proxy });
  await scrollPage('T1', { direction: 'bottom' }, { proxy: p.proxy });
  await scrollPage('T1', {}, { proxy: p.proxy });
  await screenshotTo('T1', '/tmp/a b.png', { proxy: p.proxy });
  assert.equal(await newTab('https://x.test', { proxy: p.proxy }), 'NEW1');
  await closeTab('T1', { proxy: p.proxy });
  const shape = p.seen.map((h) => `${h.method} ${h.path} ${JSON.stringify(h.query)} body=${h.body}`);
  assert.deepEqual(shape, [
    'POST /eval {"target":"T1"} body=document.title',
    'POST /clickAt {"target":"T1"} body=#go',
    'GET /clickXY {"target":"T1","x":"120","y":"90"} body=',
    'GET /scroll {"target":"T1","y":"500"} body=',
    'GET /scroll {"target":"T1","direction":"bottom"} body=',
    'GET /scroll {"target":"T1","y":"300"} body=',
    'GET /screenshot {"target":"T1","file":"/tmp/a b.png"} body=',
    'POST /new {} body=https://x.test',
    'GET /close {"target":"T1"} body=',
  ]);
});

test('端点回 200 + { error }：翻成异常（web-access 多数端点出错仍是 200）', async (t) => {
  const p = await startFakeProxy(() => ({ json: { error: '未找到元素: #nope' } }));
  t.after(() => p.close());
  await assert.rejects(() => evalIn('T1', 'x', { proxy: p.proxy }), /eval失败：未找到元素: #nope/);
  await assert.rejects(() => clickSelectorAt('T1', '#nope', { proxy: p.proxy }), /真实点击失败：/);
});

test('HTTP 非 2xx：报状态码（不信 200 以外的东西）', async (t) => {
  const p = await startFakeProxy(() => ({ status: 500, json: { error: 'boom' } }));
  t.after(() => p.close());
  await assert.rejects(() => getHealth({ proxy: p.proxy }), /web-access 返回 500（GET http:\/\/127\.0\.0\.1:\d+\/health）/);
});

test('proxy 未运行：不可达错误带原因（ECONNREFUSED），默认地址 127.0.0.1:3456', async () => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  await new Promise((r) => server.close(r));
  await assert.rejects(() => getHealth({ proxy: `http://127.0.0.1:${port}`, timeoutMs: 800 }), /web-access proxy 不可达（http:\/\/127\.0\.0\.1:\d+\/health）：ECONNREFUSED/);
  assert.equal(DEFAULT_PROXY, 'http://127.0.0.1:3456');
});
