import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 守卫 .github/workflows/ci.yml 的重试条件。
// 2026-12-26 run 51926086237：macOS 那一项排队满 15 分钟被平台放弃时，needs.<job>.result 是 abandoned（job 结论在 API 里显示 cancelled）；
// 用 timeout-minutes 制造的取消是 cancelled。第一版条件只认 cancelled（白名单），真实场景里重试一次都没排上。
// 所以条件只能是「这一轮既不是 success 也不是 failure」——没见过的取值也按「没跑完」处理。

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n'); // Windows 检出可能是 CRLF
const ci = read('../../.github/workflows/ci.yml');
const JOB_HEAD = /^ {2}[a-z0-9-]+:$/m;

/** ci.yml 里某个 job 的文本块（job 名两格缩进；到下一个 job 名或文件末尾为止） */
function jobBlock(name) {
  const m = new RegExp(`^ {2}${name}:$`, 'm').exec(ci);
  assert.ok(m, `ci.yml 里没有 job「${name}」`);
  const rest = ci.slice(m.index + m[0].length);
  const next = JOB_HEAD.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

/** job 块里 if: 的表达式 */
function condition(name) {
  const m = /^ {4}if: (.+)$/m.exec(jobBlock(name));
  assert.ok(m, `job「${name}」没有 if:`);
  return m[1].trim();
}

/** 断言一份条件「在 result 为 <job> 的这一轮没跑完时放行」：不认 success、不认 failure，也不是白名单 */
function assertRetriesUnlessFinished(expr, job, ref) {
  for (const outcome of ['success', 'failure']) {
    const part = `${ref}.result != '${outcome}'`;
    assert.ok(expr.includes(part), `重试条件缺「${part}」（${job} 这一轮${outcome === 'success' ? '通过' : '真实失败'}时不该重排，其余情况都要排）：${expr}`);
  }
  assert.ok(!/== '[a-z]+'/.test(expr), `别改回白名单：真实排队超时的 result 是 abandoned，只认 cancelled 会让重试一次都排不上（见 ci.yml 头注释）：${expr}`);
}

test('ci.yml：重试 1 在首轮没跑完时重排，手动取消整个 run 时不排', () => {
  const c = condition('test-retry-1');
  assert.equal(jobBlock('test-retry-1').match(/^ {4}needs: (.+)$/m)?.[1], 'test-matrix');
  assert.ok(c.startsWith('always() && !cancelled()'), c);
  assertRetriesUnlessFinished(c, '首轮', 'needs.test-matrix');
});

test('ci.yml：重试 2 要求首轮与重试 1 都没跑完', () => {
  const c = condition('test-retry-2');
  assert.equal(jobBlock('test-retry-2').match(/^ {4}needs: (.+)$/m)?.[1], '[test-matrix, test-retry-1]');
  assert.ok(c.startsWith('always() && !cancelled()'), c);
  // 只看这一轮是 success / failure 之外就放行；重试 1 被跳过（skipped）时靠「首轮也没跑完」那一半挡住
  assertRetriesUnlessFinished(c, '首轮', 'needs.test-matrix');
  assertRetriesUnlessFinished(c, '重试 1', "needs['test-retry-1']");
});

test('ci.yml：聚合检查 test 看齐三轮，整个 run 被手动取消时不跑', () => {
  const block = jobBlock('test');
  assert.equal(block.match(/^ {4}needs: (.+)$/m)?.[1], '[test-matrix, test-retry-1, test-retry-2]');
  assert.equal(condition('test'), 'always() && !cancelled()');
});
