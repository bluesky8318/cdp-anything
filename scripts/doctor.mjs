// doctor.mjs — 检查点执行：在指定 target 上逐个跑 pattern 的 check 块，输出 n/n passed
// 两种后端同一条判据（JSON 序列化相等）：direct = cdpa 自己连 CDP；web-access = 经 web-access proxy 的 /eval
// 前提：目标已可连（先 cdpa.mjs use / attach / launch）——doctor 不启动 app、不申请授权
import { readSession } from './lifecycle.mjs';
import { listTargets, pickTarget, withTarget, evalJs } from './cdp.mjs';
import * as wa from './webaccess.mjs';

// conn：{ backend: 'direct', port, app } 或 { backend: 'web-access', proxy, app }；不传则用当前会话
export async function runDoctor(pattern, { targetRef = null, jsonOut = false, conn = null } = {}) {
  let scope = conn;
  if (!scope) {
    const session = readSession();
    if (!session) throw new Error('没有活动会话——先 cdpa.mjs use <app>（或 cdpa.mjs attach <端口> / cdpa.mjs launch <app>），再 doctor。');
    if (pattern.name !== session.app && session.app) {
      // 会话属于别的 app：检查点语义可能不适用，明确拒绝
      throw new Error(`当前会话是「${session.app}」，不是「${pattern.name}」——检查点语义不通用。请先 cdpa.mjs use ${pattern.name} 或 attach/launch 目标。`);
    }
    scope = session.backend === 'web-access'
      ? { backend: 'web-access', proxy: session.proxy, app: session.app }
      : { backend: 'direct', port: session.port, app: session.app ?? null };
  }
  if (scope.backend === 'web-access') return runViaWebAccess(pattern, scope, { targetRef, jsonOut });
  const targets = await listTargets(scope.port);
  // 没给 --target 时用 pattern 的 default_target（多窗口 app 防止落到别的窗口），没写则第一个 page
  const declared = typeof pattern.meta.default_target === 'string' && pattern.meta.default_target ? pattern.meta.default_target : null;
  const target = pickTarget(targets, targetRef ?? declared);
  return executeChecks(pattern, {
    backend: 'direct',
    name: target.title || target.id,
    evalIn: (expr) => withTarget(target, (cdp) => evalJs(cdp, expr)),
  }, jsonOut);
}

// 浏览器后端：给了 --target 就在那个 tab 上跑；没给则自建一个临时 about:blank tab（跑完即关，不动用户的 tab）
async function runViaWebAccess(pattern, scope, { targetRef, jsonOut }) {
  const { proxy } = scope;
  const tabs = await wa.listTabs({ proxy });
  let targetId = null;
  let name = '';
  let tempTab = null;
  if (targetRef) {
    const t = pickTarget(tabs, targetRef);
    targetId = t.id;
    name = t.title || t.id;
  } else {
    tempTab = await wa.newTab('about:blank', { proxy });
    targetId = tempTab;
    name = '(临时 about:blank tab)';
  }
  try {
    return await executeChecks(pattern, { backend: 'web-access', name, evalIn: (expr) => wa.evalIn(targetId, expr, { proxy }) }, jsonOut);
  } finally {
    if (tempTab) { try { await wa.closeTab(tempTab, { proxy }); } catch { /* 关不掉不影响检查结论 */ } }
  }
}

export async function executeChecks(pattern, { backend, name, evalIn }, jsonOut) {
  const results = [];
  for (const check of pattern.checks) {
    try {
      const value = await evalIn(check.eval);
      results.push({ name: check.name, eval: check.eval, expected: check.expect, actual: value, pass: JSON.stringify(value) === JSON.stringify(check.expect) });
    } catch (e) {
      results.push({ name: check.name, eval: check.eval, expected: check.expect, actual: `ERROR: ${e.message}`, pass: false });
    }
  }

  const passed = results.filter((r) => r.pass).length;
  const report = {
    app: pattern.name,
    backend,
    target: name,
    passed,
    total: results.length,
    allGreen: results.length > 0 && passed === results.length,
    results,
  };
  if (jsonOut) {
    // --json：报告整份打到 stdout（agent 自己解析）；退出码仍由调用方按 allGreen 设置
    console.log(JSON.stringify(report, null, 2));
    return report;
  }
  {
    console.log(`cdpa.mjs doctor — ${report.app}（后端 ${backend}，target: ${report.target}）`);
    for (const r of results) {
      const mark = r.pass ? '✓' : '✗';
      console.log(`${mark} ${r.name}`);
      if (!r.pass) console.log(`   eval: ${r.eval}\n   期望: ${JSON.stringify(r.expected)}  实际: ${JSON.stringify(r.actual)}`);
    }
    console.log(`\n${passed}/${results.length} passed${report.allGreen ? ' ✅' : ' ❌'}`);
  }
  return report;
}
