// doctor.test.mjs — 浏览器后端的 doctor：临时 tab 上跑检查点、跑完即关、判据与 direct 相同
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { runDoctor } from '../../scripts/doctor.mjs';

test('runDoctor（web-access）：自建临时 about:blank tab → 逐条 eval → 关闭；失败项计入且 allGreen=false', async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      seen.push(`${req.method} ${u.pathname}`);
      let json = {};
      if (u.pathname === '/targets') json = [{ targetId: 'USER1', title: 'user tab', url: 'https://u.test' }];
      else if (u.pathname === '/new') json = { targetId: 'TMP1' };
      else if (u.pathname === '/eval') json = body === '2 + 2' ? { value: 4 } : { error: 'ReferenceError: x' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const proxy = `http://127.0.0.1:${server.address().port}`;
  const pattern = { name: 'chrome', checks: [
    { name: 'four', eval: '2 + 2', expect: 4 },
    { name: 'broken', eval: 'x.y', expect: true },
  ] };
  const report = await runDoctor(pattern, { conn: { backend: 'web-access', proxy, app: 'chrome' } });
  assert.equal(report.backend, 'web-access');
  assert.equal(report.total, 2);
  assert.equal(report.passed, 1);
  assert.equal(report.allGreen, false);
  assert.match(report.results[1].actual, /^ERROR: eval失败：ReferenceError: x$/);
  // 只动了自建的临时 tab，没碰用户已有的 tab
  assert.ok(seen.includes('POST /new') && seen.includes('GET /close'), `应新建并关闭临时 tab：${seen}`);
  assert.ok(!seen.some((s) => s.includes('USER1')), '不得在用户的 tab 上执行');
});

test('runDoctor（web-access）：全绿时 allGreen=true', async (t) => {
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const p = new URL(req.url, 'http://x').pathname;
      const json = p === '/targets' ? [] : p === '/new' ? { targetId: 'TMP1' } : p === '/eval' ? { value: JSON.parse(body === 'true' ? 'true' : 'null') } : {};
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => server.close(r)));
  const report = await runDoctor({ name: 'chrome', checks: [{ name: 'ok', eval: 'true', expect: true }] }, { conn: { backend: 'web-access', proxy: `http://127.0.0.1:${server.address().port}`, app: 'chrome' } });
  assert.equal(report.allGreen, true);
});
