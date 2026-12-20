// doctor.mjs — 检查点执行：连会话中的 target 逐个跑 pattern 的 check 块，输出 n/n passed
// 前提：目标已在会话中（先 cdpa attach / launch）——doctor 不擅自启动 app
import { readSession } from './lifecycle.mjs';
import { listTargets, pickTarget, withTarget, evalJs } from './cdp.mjs';

export async function runDoctor(pattern, { targetRef = null, jsonOut = false } = {}) {
  const session = readSession();
  if (!session) throw new Error('没有活动会话——先 cdpa attach <端口> 或 cdpa launch <app>，再 doctor。');
  if (pattern.name !== session.app && session.app) {
    // 会话属于别的 app：检查点语义可能不适用，明确拒绝
    throw new Error(`当前会话是「${session.app}」，不是「${pattern.name}」——检查点语义不通用。请先 attach/launch 目标。`);
  }
  const targets = await listTargets(session.port);
  const target = pickTarget(targets, targetRef);

  const results = [];
  await withTarget(target, async (cdp) => {
    for (const check of pattern.checks) {
      try {
        const value = await evalJs(cdp, check.eval);
        results.push({ name: check.name, eval: check.eval, expected: check.expect, actual: value, pass: JSON.stringify(value) === JSON.stringify(check.expect) });
      } catch (e) {
        results.push({ name: check.name, eval: check.eval, expected: check.expect, actual: `ERROR: ${e.message}`, pass: false });
      }
    }
  });

  const passed = results.filter((r) => r.pass).length;
  const report = {
    app: pattern.name,
    target: target.title || target.id,
    passed,
    total: results.length,
    allGreen: results.length > 0 && passed === results.length,
    results,
  };
  if (!jsonOut) {
    console.log(`cdpa doctor — ${report.app}（target: ${report.target}）`);
    for (const r of results) {
      const mark = r.pass ? '✓' : '✗';
      console.log(`${mark} ${r.name}`);
      if (!r.pass) console.log(`   eval: ${r.eval}\n   期望: ${JSON.stringify(r.expected)}  实际: ${JSON.stringify(r.actual)}`);
    }
    console.log(`\n${passed}/${results.length} passed${report.allGreen ? ' ✅' : ' ❌'}`);
  }
  return report;
}
