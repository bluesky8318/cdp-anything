#!/usr/bin/env node
// cli.mjs — cdpa 命令入口。零依赖：手写参数解析。所有命令 fail loudly（错误带原因与下一步指引）
import { listTargets, pickTarget, withTarget, evalJs, screenshotToFile, Cdp } from './cdp.mjs';
import { attach, launch, stop, readSession, clearSession } from './lifecycle.mjs';
import { loadPattern, listPatterns } from './pattern.mjs';
import { appsWithStatus, registerApp, unregisterApp } from './registry.mjs';
import { runDoctor } from './doctor.mjs';
import { runDiscover } from './discover.mjs';

const VERSION = '0.1.0';
const HELP = `cdpa v${VERSION} — 经 CDP 操作一切 Chromium 内核软件

用法：
  cdpa apps [--json]                     列出全部已注册软件：端口、在线状态、pattern 来源
  cdpa register <app> [--port <n>]       注册本地探索好的 pattern（须先 discover 验证）
  cdpa unregister <app>                  从用户注册表移除
  cdpa attach <端口> [--app <名称>]      连接已开调试端口的实例（浏览器/已注入的 app）
  cdpa launch <app> [--yes]              智能启动：端口在线转 attach；未运行则代为启动；
                                         在跑无端口则退出重启注入（attach_only 拒绝；从严确认）
  cdpa stop [<app>]                      结束 launch 实例并恢复正常启动
  cdpa targets [--json] [--port <端口>]  列 targets
  cdpa eval <js> [--target <ref>]        执行 JS（returnByValue）
  cdpa click <selector>                  JS 点击（el.click()）
  cdpa clickAt <selector>                真实手势点击（Input 域，可触发文件对话框）
  cdpa clickXY <x> <y>                   坐标真实点击（可跨 iframe）
  cdpa type <text>                       输入文本（Input.insertText）
  cdpa key <key> [--modifiers ctrl,alt]  按键（Input.dispatchKeyEvent）
  cdpa scroll <y|top|bottom>             滚动当前 target
  cdpa screenshot [-o <路径>]            截图当前 target（默认 /tmp/cdpa-shot.png）
  cdpa ax [--target <ref>]               无障碍树（canvas 类兜底感知）
  cdpa frames [--target <ref>]           列 frame（跨进程 iframe 采集前先看）
  cdpa pattern list|show <app>           列出/查看 pattern
  cdpa doctor <app> [--json]             跑 pattern 检查点（需已在会话中）
  cdpa discover <app>                    采集 pattern 草稿（拓扑/截图/DOM 概要）
  cdpa session                           查看当前会话

原则：CLI-first；launch 从严；fail loudly；验证输出。
一软件一固定端口（9300-9399 段，注册表登记）；注册表 = 内置 pattern + 用户注册（须先探索生成 pattern）。`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') flags.json = true;
    else if (a === '--yes') flags.yes = true;
    else if (a === '--target') flags.target = argv[++i];
    else if (a === '--port') flags.port = Number(argv[++i]);
    else if (a === '--app') flags.app = argv[++i];
    else if (a === '-o' || a === '--out') flags.out = argv[++i];
    else if (a === '--modifiers') flags.modifiers = argv[++i];
    else positional.push(a);
  }
  return { positional, flags };
}

function requireSession(portFlag) {
  const port = portFlag ?? readSession()?.port;
  if (!port) throw new Error('没有活动会话——先 cdpa attach <端口> 或 cdpa launch <app>（或用 --port 临时指定）。');
  return port;
}

const MODIFIERS = { ctrl: 2, control: 2, alt: 1, shift: 8, meta: 4, cmd: 4, command: 4 };

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseArgs(rest);

  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;

    case '--version':
    case 'version':
      console.log(`cdpa v${VERSION}`);
      return;

    case 'apps': {
      const apps = await appsWithStatus();
      if (flags.json) { console.log(JSON.stringify(apps, null, 2)); return; }
      if (apps.length === 0) {
        console.log('注册表为空（内置 pattern 迭代中，用户注册为 0）。');
        console.log('为本机软件产出 pattern：cdpa discover <app> → 验证 → cdpa register <app>');
        return;
      }
      const mark = (s) => (s === 'online' ? '●' : '○');
      console.log(`已注册软件（${apps.length}）：● 可连接 / ○ 未运行`);
      for (const a of apps) {
        const src = a.source === 'user' ? 'user' : 'builtin';
        console.log(`${mark(a.status)} ${a.name.padEnd(16)} 端口 ${String(a.port).padEnd(5)} [${src}]${a.verified ? ` verified=${a.verified}` : ''}${a.status === 'online' && a.browser ? `  ${a.browser}` : ''}`);
        if (a.status === 'online') console.log(`    → cdpa attach ${a.port} 直接使用`);
      }
      return;
    }

    case 'register': {
      const name = positional[0];
      if (!name) throw new Error('用法：cdpa register <app> [--port <n>]（前提：~/.cdpa/patterns/app_<app>.md 已探索生成并通过 doctor 验证）');
      const r = await registerApp(name, { port: flags.port ?? null });
      console.log(`✓ 已注册「${r.name}」：端口 ${r.port}${r.drifted && r.preferred ? `（指定端口 ${r.preferred} 被占，已顺延并回写注册表）` : r.drifted ? '（自动分配）' : ''}`);
      console.log(`  之后：cdpa launch ${r.name} 智能启动；cdpa apps 查看全部。`);
      console.log(`  建议把端口 ${r.port} 回填到 pattern frontmatter 的 port 字段，保持两处一致。`);
      console.log('  💡 本地探索出的 pattern 欢迎贡献到本项目（提 issue 或按 CONTRIBUTING.md 提 PR），让更多人直接用。');
      return;
    }

    case 'unregister': {
      unregisterApp(positional[0]);
      console.log(`✓ 已从用户注册表移除「${positional[0]}」。`);
      return;
    }

    case 'attach': {
      const port = Number(positional[0]);
      if (!port) throw new Error('用法：cdpa attach <端口>');
      const s = await attach(port, { appName: flags.app ?? null });
      console.log(`✓ 已连接端口 ${port}（${s.browser || '未知内核'}）${s.app ? `，app=${s.app}` : ''}`);
      return;
    }

    case 'launch': {
      const name = positional[0];
      const pattern = loadPattern(name);
      if (!pattern) throw new Error(`找不到 pattern「${name}」——patterns/ 里没有 app_${name}.md（本地 ~/.cdpa/patterns/ 优先）。`);
      const s = await launch(pattern, { yes: flags.yes });
      if (s.reused) {
        console.log(`✓ 「${s.app}」已在运行（端口 ${s.port}），已直接连接——无需重启。`);
        return;
      }
      console.log(`✓ 已启动「${s.app}」（pid=${s.pid ?? '?'}，端口 ${s.port}${s.drifted ? '，注册端口被占已顺延' : ''}）。用完 cdpa stop ${s.app} 还原。`);
      return;
    }

    case 'stop': {
      const s = readSession();
      if (!s) { console.log('没有活动会话。'); return; }
      if (positional[0] && s.app && positional[0] !== s.app) throw new Error(`当前会话是「${s.app}」，不是「${positional[0]}」。`);
      const r = await stop(s);
      console.log(r.stopped
        ? `✓ 已结束调试实例${r.relaunched ? '并恢复正常启动' : ''}，会话已清。`
        : `✓ ${r.note ?? '会话已清。'}`);
      return;
    }

    case 'session': {
      const s = readSession();
      console.log(s ? JSON.stringify(s, null, 2) : '没有活动会话。');
      return;
    }

    case 'targets': {
      const port = requireSession(flags.port);
      const targets = await listTargets(port);
      if (flags.json) { console.log(JSON.stringify(targets, null, 2)); return; }
      const pages = targets.filter((t) => t.type === 'page');
      console.log(`targets（${targets.length}，其中 page ${pages.length}）：`);
      for (const t of targets) {
        const mark = t.type === 'page' ? (pages[0] === t ? '★' : '·') : ' ';
        console.log(`${mark} [${t.type}] ${t.title || '(无标题)'}  id=${t.id}`);
        console.log(`    ${t.url}`);
      }
      return;
    }

    case 'eval': {
      const port = requireSession(flags.port);
      const targets = await listTargets(port);
      const out = await withTarget(pickTarget(targets, flags.target), (cdp) => evalJs(cdp, positional.join(' ')));
      console.log(flags.json || typeof out !== 'string' ? JSON.stringify(out, null, 2) : out);
      return;
    }

    case 'click': {
      const port = requireSession(flags.port);
      const sel = positional[0];
      if (!sel) throw new Error('用法：cdpa click <selector>');
      const targets = await listTargets(port);
      const value = await withTarget(pickTarget(targets, flags.target), (cdp) =>
        evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('选择器未命中: ${sel}'); el.click(); return true; })()`));
      console.log(value === true ? `✓ 已点击 ${sel}` : JSON.stringify(value));
      return;
    }

    case 'clickAt': {
      const port = requireSession(flags.port);
      const sel = positional[0];
      if (!sel) throw new Error('用法：cdpa clickAt <selector>');
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), async (cdp) => {
        const box = await evalJs(cdp, `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('选择器未命中: ${sel}'); el.scrollIntoView({block:'center'}); const r = el.getBoundingClientRect(); return {x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2)}; })()`);
        for (const type of ['mousePressed', 'mouseReleased']) {
          await cdp.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
        }
      });
      console.log(`✓ 已真实点击 ${sel}`);
      return;
    }

    case 'clickXY': {
      const port = requireSession(flags.port);
      const [x, y] = positional.map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('用法：cdpa clickXY <x> <y>');
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), async (cdp) => {
        for (const type of ['mousePressed', 'mouseReleased']) {
          await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
        }
      });
      console.log(`✓ 已在 (${x}, ${y}) 真实点击`);
      return;
    }

    case 'type': {
      const port = requireSession(flags.port);
      const text = positional.join(' ');
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), (cdp) => cdp.send('Input.insertText', { text }));
      console.log(`✓ 已输入 ${text.length} 字符`);
      return;
    }

    case 'key': {
      const port = requireSession(flags.port);
      const key = positional[0];
      if (!key) throw new Error('用法：cdpa key <key> [--modifiers ctrl,shift]');
      const mods = (flags.modifiers ?? '').split(',').filter(Boolean).reduce((acc, m) => acc | (MODIFIERS[m.toLowerCase()] ?? 0), 0);
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), (cdp) =>
        cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, modifiers: mods })
          .then(() => cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, modifiers: mods })));
      console.log(`✓ 已按键 ${key}${mods ? `（modifiers=${mods}）` : ''}`);
      return;
    }

    case 'scroll': {
      const port = requireSession(flags.port);
      const arg = positional[0] ?? '300';
      const expr = arg === 'top' ? 'window.scrollTo(0,0)'
        : arg === 'bottom' ? 'window.scrollTo(0, document.body.scrollHeight)'
        : `window.scrollBy(0, ${Number(arg) || 300})`;
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), (cdp) => evalJs(cdp, expr));
      console.log(`✓ 已滚动 ${arg}`);
      return;
    }

    case 'screenshot': {
      const port = requireSession(flags.port);
      const out = flags.out ?? `/tmp/cdpa-shot-${Date.now()}.png`;
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), (cdp) => screenshotToFile(cdp, out));
      console.log(`✓ 截图已存：${out}`);
      return;
    }

    case 'ax': {
      const port = requireSession(flags.port);
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), async (cdp) => {
        const tree = await cdp.send('Accessibility.getFullAXTree', {});
        if (flags.json) { console.log(JSON.stringify(tree.nodes ?? [], null, 2)); return; }
        for (const n of (tree.nodes ?? []).slice(0, 200)) {
          const name = n.name?.value ? ` "${n.name.value}"` : '';
          console.log(`${'  '.repeat(Math.min(n.depth ?? 0, 6))}[${n.role?.value}]${name}`);
        }
        if ((tree.nodes ?? []).length > 200) console.log(`…（共 ${tree.nodes.length} 节点，截断显示）`);
      });
      return;
    }

    case 'frames': {
      const port = requireSession(flags.port);
      const targets = await listTargets(port);
      await withTarget(pickTarget(targets, flags.target), async (cdp) => {
        const tree = await cdp.send('Page.getFrameTree', {});
        const walk = (f, depth = 0) => {
          console.log(`${'  '.repeat(depth)}frameId=${f.frame.id} url=${f.frame.url ?? ''}`);
          (f.childFrames ?? []).forEach((c) => walk(c, depth + 1));
        };
        walk(tree.frameTree);
      });
      return;
    }

    case 'pattern': {
      const sub = positional[0];
      if (sub === 'list') {
        const all = listPatterns();
        if (all.length === 0) { console.log('还没有任何 pattern（patterns/ 为空）——按 DISCOVER.md 产出第一个吧。'); return; }
        for (const p of all) console.log(`${p.name.padEnd(16)} [${p.source}] port=${p.port ?? '-'} verified=${p.verified ?? '-'}`);
        return;
      }
      if (sub === 'show') {
        const p = loadPattern(positional[1]);
        if (!p) throw new Error(`找不到 pattern「${positional[1]}」。`);
        console.log(`来源：${p.source}（${p.file}）\n`);
        console.log(p.body);
        return;
      }
      throw new Error('用法：cdpa pattern list | cdpa pattern show <app>');
    }

    case 'doctor': {
      const name = positional[0];
      const pattern = loadPattern(name);
      if (!pattern) throw new Error(`找不到 pattern「${name}」。`);
      const report = await runDoctor(pattern, { targetRef: flags.target, jsonOut: flags.json });
      if (flags.json) console.log(JSON.stringify(report, null, 2));
      else {
        if (!report.allGreen) process.exitCode = 1;
        else if (pattern.source === 'local') console.log('\n💡 若你修复/增强了这份本地 pattern（选择器更新、新语义操作），欢迎贡献到本项目：提 issue 或按 CONTRIBUTING.md 提 PR。');
      }
      return;
    }

    case 'discover': {
      const r = await runDiscover(positional[0]);
      console.log(`✓ 草稿已生成：${r.draft}（采集 ${r.targets} 个 target）`);
      console.log('\n下一步（按 DISCOVER.md 完成 pattern 后）：');
      console.log(`  1. 把写好的 pattern 放到 ~/.cdpa/patterns/app_${positional[0]}.md`);
      console.log(`  2. cdpa attach/launch 后 cdpa doctor ${positional[0]}，全绿后 cdpa register ${positional[0]}`);
      console.log('  3. 💡 探索出的新 pattern 或对已有 pattern 的增强，欢迎贡献：提 issue（app wishlist）或按 CONTRIBUTING.md 提 PR');
      return;
    }

    default:
      throw new Error(`未知命令「${cmd}」。\n${HELP}`);
  }
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
