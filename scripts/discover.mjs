// discover.mjs — 阶段 3/4 骨架采集：targets 拓扑 + 截图 + DOM 概要 → pattern 草稿
// 产物写到 ~/.cdp-anything/discover/<app>/，人工（或 agent）在此基础上按 DISCOVER.md 完成 pattern
import fs from 'node:fs';
import path from 'node:path';
import { readSession } from './lifecycle.mjs';
import { listTargets, withTarget, evalJs, screenshotToFile } from './cdp.mjs';
import { DISCOVER_DIR } from './paths.mjs';

// 递归穿透 shadow DOM 的容器概要（深度受限，输出 tag#id.class 摘要行）
const DOM_PROBE_FN = `(function probe(el, depth, out) {
  if (depth > 4 || !el || out.length > 120) return out;
  for (const child of el.children) {
    const cls = (typeof child.className === 'string' && child.className) ? '.' + child.className.trim().split(/\\s+/).slice(0, 2).join('.') : '';
    out.push('  '.repeat(depth) + child.tagName.toLowerCase() + (child.id ? '#' + child.id : '') + cls);
    probe(child, depth + 1, out);
    if (child.shadowRoot) { out.push('  '.repeat(depth + 1) + '>> shadowRoot'); probe(child.shadowRoot, depth + 2, out); }
  }
  return out;
})(document.body, 0, []).join('\\n')`;

export async function runDiscover(appName, { outDir = null } = {}) {
  const session = readSession();
  if (!session) throw new Error('没有活动会话——先 cdpa.mjs attach <端口> 或 cdpa.mjs launch <app>，再 discover。');
  const dir = outDir ?? path.join(DISCOVER_DIR, appName);
  fs.mkdirSync(dir, { recursive: true });

  const targets = await listTargets(session.port);
  const lines = [`# discover 草稿 — ${appName}`, ``, `会话：${session.mode} @ 端口 ${session.port}（${session.startedAt}）`, ``, `## 阶段 3 · 拓扑`, ``];
  for (const t of targets) {
    lines.push(`- **${t.title || '(无标题)'}** | type=${t.type} | id=${t.id} | url=${t.url}`);
  }
  lines.push('', '## 阶段 4 · DOM 概要与截图（逐 target）', '');
  let i = 0;
  for (const t of targets.filter((x) => x.type === 'page')) {
    i += 1;
    const shot = path.join(dir, `target-${i}.png`);
    try {
      await withTarget(t, async (cdp) => {
        const dom = await evalJs(cdp, DOM_PROBE_FN);
        await screenshotToFile(cdp, shot);
        lines.push(`### target ${i}: ${t.title || t.id}`, '', '```', dom ?? '(空)', '```', '', `截图：${shot}`, '');
      });
    } catch (e) {
      lines.push(`### target ${i}: ${t.title || t.id}`, '', `采集失败：${e.message}`, '');
    }
  }
  lines.push('## 后续（按 DISCOVER.md 人工/agent 完成）', '',
    '- 阶段 1 识别：binary 平台候选、版本、单实例锁', '- 阶段 5 试错：目标驱动的语义操作（只写验证过的）',
    '- 阶段 6 固化：关键前提写成 check 检查点', '- 阶段 7 验收：doctor 全绿 + ≥3 语义操作端到端');
  const draft = path.join(dir, 'DRAFT.md');
  fs.writeFileSync(draft, lines.join('\n'));
  return { dir, draft, targets: targets.length };
}
