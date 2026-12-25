#!/usr/bin/env node
// cdpa.mjs — cdp-anything 的命令入口（skill 脚本，不是全局命令）：node <skill>/scripts/cdpa.mjs <命令> …
// 零依赖：手写参数解析。所有命令 fail loudly（错误带原因与下一步指引）。只面向 agent
// 名称路由：命令用 --app <名字> 或当前会话（cdpa.mjs use <app>）定位目标，agent 与 skill 不碰端口（docs/adr/0001）
import { listTargets, pickTargetRanked, withTarget, evalJs, screenshotToFile } from './cdp.mjs';
import { attach, launch, detach, appendJournal, readJournal, readSession, writeSession } from './lifecycle.mjs';
import { loadPattern, listPatterns } from './pattern.mjs';
import { allEntries, appsWithStatus, registerApp, unregisterApp, unsupportedApps } from './registry.mjs';
import { resolveApp } from './resolve.mjs';
import * as wa from './webaccess.mjs';
import { runDoctor } from './doctor.mjs';
import { runDiscover } from './discover.mjs';
import { bootstrapCommand, browserBackend, NO_BROWSER_BACKEND } from './browser.mjs';
import { VERSION } from './version.mjs';
import { describeKey, parseModifiers } from './keys.mjs';
import { isTextSelector, jsClickByText, locateExpression, textOf } from './selectors.mjs';


const HELP = `cdpa v${VERSION} — 经 CDP 操作一切 Chromium 内核软件（skill 脚本，不是全局命令）

用法：node <skill>/scripts/cdpa.mjs <命令> …   （<skill> = 本 skill 目录；下表省略这个前缀）
  cdpa.mjs apps [--json]                     列出全部已注册软件：端口/后端、在线状态、pattern 来源
  cdpa.mjs register <app> [--port <n>] [--binary <路径>]   注册 pattern（须先 discover 验证）；--binary 录入本机实测可执行文件路径（安装位置非默认的软件）；浏览器（如 chrome）= 申请授权 + 连接
  cdpa.mjs unregister <app>                  从用户注册表移除
  cdpa.mjs use <app>                         按名字切到已注册软件（之后命令默认作用于它，不碰端口）
  cdpa <命令> --app <app>                单次按名字指定目标（不写会话）
  cdpa.mjs attach <端口> [--app <名称>]      连接已开调试端口的实例（浏览器/已注入的 app）
  cdpa.mjs launch <app> [--yes]              智能启动：端口在线转 attach；未运行则代为启动；
                                          在跑无端口则退出重启注入（attach_only 拒绝；从严确认）
  cdpa.mjs detach [<app>]                    结束本轮使用：纯解绑——实例与调试口保持运行（常驻），下次直接复用；
                                          会话留痕到 sessions.jsonl（不退出 app、不还原环境）
  cdpa.mjs targets [--json] [--target <ref>] 列 targets（★ = 省略 --target 时的默认：pattern 的 default_target，
                                          没写则第一个 page；浏览器后端的操作都要 --target 指定 tab）
  cdpa.mjs eval <js> [--target <ref>]        执行 JS（returnByValue）
  cdpa.mjs click <selector|text=文本>        JS 点击（el.click()）；text= 按可见文本精确定位
  cdpa.mjs clickAt <selector|text=文本>      真实手势点击（Input 域，可触发文件对话框；浏览器后端不支持 text=）
  cdpa.mjs clickXY <x> <y>                   坐标真实点击（可跨 iframe）
  cdpa.mjs type <text>                       输入文本（Input.insertText）
  cdpa.mjs key <key> [--modifiers ctrl,alt]  按键（Backspace/Enter/Escape/Tab/ArrowLeft…/F5/a；浏览器后端不支持）
  cdpa.mjs scroll <y|top|bottom>             滚动当前 target
  cdpa.mjs screenshot [-o <路径>]            截图当前 target（默认 /tmp/cdpa-shot.png）
  cdpa.mjs wake [--wait-until <js>] [--timeout <ms>] [--hold <ms>] [-o <路径>]
                                           让后台 / 被遮挡窗口里的页面按可见、聚焦运行（只在页面可见时才推进的加载、
                                           rAF、动画需要它）；保持到条件满足，超时 exit 1；浏览器后端不支持
  cdpa.mjs ax [--target <ref>]               无障碍树（canvas 类兜底感知；浏览器后端不支持）
  cdpa.mjs frames [--target <ref>]           列 frame（跨进程 iframe 采集前先看）
  cdpa.mjs pattern list|show <app>           列出/查看 pattern
  cdpa.mjs doctor <app> [--json]             跑 pattern 检查点（按名字解析；未注册的用当前会话）
  cdpa.mjs discover <app>                    采集 pattern 草稿（拓扑/截图/DOM 概要）
  cdpa.mjs session [--history]               查看当前会话；--history 看最近 20 条会话留痕

两种后端（docs/adr/0001-routing-proxy-vs-direct.md）：
  direct      桌面 app（Electron）：本脚本自己连 CDP 端口，逐命令建连、用完即断
  web-access  浏览器（chrome 等）：经本机浏览器 CDP proxy（由 web-access skill 或 pp-ai-cli 提供）的 HTTP API 操作——一条长连接只授权一次；
              proxy 不在/未连接时命令直接报错，不回退直连

浏览器后端：桌面 app（direct）的命令不需要任何 proxy。浏览器型的命令需要一个浏览器 CDP proxy——web-access skill 或 pp-ai-cli，
  本机已装哪个用哪个；一个都没有时这些命令 exit 2 并打印安装指引（agent：原样转述给用户，不自己装、不绕过）。先跑 scripts/check-deps.mjs 看本机是哪种。

原则：只面向 agent；launch 从严；fail loudly；验证输出。
桌面 app 一软件一固定端口（9300-9399 段，注册表登记）；注册表 = 内置 pattern + 用户注册。`;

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
    else if (a === '--wait-until') flags['wait-until'] = argv[++i];
    else if (a === '--timeout') flags.timeout = Number(argv[++i]);
   else if (a === '--hold') flags.hold = Number(argv[++i]);
    else if (a === '--history') flags.history = true;
    else if (a === '--binary') flags.binary = argv[++i];
    else positional.push(a);
  }
  return { positional, flags };
}

// 当前命令作用于谁：--port > --app > 会话（cdpa.mjs use 写入）
// 返回 { backend: 'direct', port, app }（Electron：cdpa 自己连 CDP）或 { backend: 'web-access', proxy, app }（浏览器：经 web-access proxy）
async function requireConn(flags) {
  if (flags.port) return { backend: 'direct', port: Number(flags.port), app: flags.app ?? null };
  if (flags.app) return resolveApp(flags.app);
  const s = readSession();
  if (s?.endedAt) throw new Error(`上一轮会话（${s.app ?? '未命名'}）已于 ${s.endedAt} 解绑——实例保持运行，可直接复用。先 cdpa.mjs use <app> / attach <端口> / launch <app> 重新连上。`);
  if (s?.backend === 'web-access' && s.app) return resolveApp(s.app);
  const port = s?.port;
  if (!port) throw new Error('没有活动会话——先 cdpa.mjs use <app>（按名字）或 cdpa.mjs attach <端口> / cdpa.mjs launch <app>；也可用 --app <app> / --port <端口> 临时指定。');
  return { backend: 'direct', port, app: s.app ?? null };
}

// 列出操作对象、选定一个，再以统一操作面执行 fn（调用方不关心后端）
// direct：默认第一个 page；web-access：必须 --target 显式指定 tab（不替用户挑浏览器里的 tab）
async function withOps(conn, flags, fn) {
  const targets = conn.backend === 'web-access' ? await wa.listTabs({ proxy: conn.proxy }) : await listTargets(conn.port);
  const target = await pick(conn, targets, flags.target);
  if (conn.backend === 'web-access') return fn(webAccessOps(conn, target));
  return withTarget(target, (cdp) => fn(directOps(cdp)));
}

// direct 后端省略 --target 时用哪个：pattern 声明的 default_target（title / url / id，规则同 --target：精确优先、歧义报错、包含匹配须唯一）> 第一个 page。
// 多窗口 app 在 pattern 里写 default_target，防止默认落到别的窗口；声明的 target 不在就报错，不悄悄换窗口
function defaultRef(conn) {
  if (conn.backend !== 'direct' || !conn.app) return null;
  const pattern = loadPattern(conn.app);
  const ref = pattern?.meta?.default_target;
  return typeof ref === 'string' && ref ? ref : null;
}

// pattern 声明的歧义决胜规则：target_tiebreak: viewport = ref 命中多个时取视口面积最大的可见 page。
// 壳窗口 + 多个内容视图、光看 title / url 分不开主视图和弹出窗口的 app 用（如 Figma）；没声明 → null，歧义照旧报错
function tiebreakOf(conn) {
  if (conn.backend !== 'direct' || !conn.app) return null;
  return loadPattern(conn.app)?.meta?.target_tiebreak === 'viewport' ? 'viewport' : null;
}

async function pick(conn, targets, ref) {
  if (conn.backend === 'web-access' && !ref) {
    throw new Error(`浏览器后端必须用 --target <id|url|title> 指定 tab（不替你挑浏览器里的 tab）。现有 ${targets.length} 个，cdpa.mjs targets --app ${conn.app} 查看。`);
  }
  return pickTargetRanked(targets, ref ?? defaultRef(conn), {
    tiebreak: tiebreakOf(conn),
    // 过滤器只对 pattern 的 default_target 生效：显式 --target 是调用方的明确选择，不再过滤
    filter: ref ? null : filterOf(conn),
  });
}

// pattern 的 default_target_filter：在匹配 default_target 的每个 target 里求值的 JS 表达式，只有 true 的才可能成为默认 target
// （同一个 url 下有多种视图的 app 用它指明默认视图，如 Figma 的首页视图）；没声明 → null
function filterOf(conn) {
  if (conn.backend !== 'direct' || !conn.app) return null;
  const filter = loadPattern(conn.app)?.meta?.default_target_filter;
  return typeof filter === 'string' && filter.trim() ? filter : null;
}

// 给一个 promise 设上限；用完清掉计时器（留着的计时器会让进程在命令结束后多挂一会儿才退出）
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function unsupported(what) {
  throw new Error(`浏览器后端（web-access）不支持 ${what}——浏览器后端的 HTTP API（以 web-access 的为准）不提供（见 docs/adr/0001-routing-proxy-vs-direct.md）。按键与可访问性树请走提供 proxy 的那个工具（web-access skill / pp-ai-cli）自己的流程，或对桌面 app 用直连后端。`);
}

// direct 后端的操作面：同一条 CDP 连接上的原子操作
function directOps(cdp) {
  return {
    eval: (expr) => evalJs(cdp, expr),
    clickAt: async (sel) => {
      const box = await evalJs(cdp, locateExpression(sel));
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
      }
      return box;
    },
    clickXY: async (x, y) => {
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
    },
    type: (text) => cdp.send('Input.insertText', { text }),
    key: (desc) => cdp.send('Input.dispatchKeyEvent', desc.down)
      .then(() => cdp.send('Input.dispatchKeyEvent', desc.up)),
    scroll: (expr) => evalJs(cdp, expr),
    screenshot: (file) => screenshotToFile(cdp, file),
  };
}

// web-access 后端的操作面：全部是 proxy 的 HTTP 调用，cdpa 不持有浏览器连接
function webAccessOps(conn, target) {
  const t = target.id;
  const o = { proxy: conn.proxy };
  return {
    eval: (expr) => wa.evalIn(t, expr, o),
    clickAt: (sel) => {
      if (isTextSelector(sel)) unsupported('按文本定位的真实点击（text=）');
      return wa.clickSelectorAt(t, sel, o);
    },
    clickXY: (x, y) => wa.clickXY(t, x, y, o),
    // 没有原生输入事件端点：向当前聚焦的可输入元素写值（eval + insertText）
    type: (text) => wa.evalIn(t, typeIntoFocused(text), o),
    key: () => unsupported('key'),
    scroll: (_expr, arg) => (Number.isFinite(Number(arg)) && arg !== 'top' && arg !== 'bottom'
      ? wa.scrollPage(t, { y: Number(arg) }, o)
      : wa.scrollPage(t, { direction: arg }, o)),
    screenshot: (file) => wa.screenshotTo(t, file, o),
  };
}

function typeIntoFocused(text) {
  return `(() => { const el = document.activeElement; const editable = el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)); if (!editable) throw new Error('没有聚焦的可输入元素——浏览器后端的 type 只能向当前聚焦的输入框写入；先用 eval 聚焦目标元素'); if (!document.execCommand('insertText', false, ${JSON.stringify(text)})) throw new Error('insertText 失败（元素可能只读）'); return true; })()`;
}

// doctor <app>：已注册的按名字解析（--port / --app 优先）；未注册的（探索期）退回当前会话
async function connForDoctor(name, flags) {
  if (flags.port) return { backend: 'direct', port: Number(flags.port), app: name };
  if (flags.app) return resolveApp(flags.app);
  if (allEntries().some((e) => e.name === name)) return resolveApp(name);
  // 退回会话前先核对归属：会话属于别的 app 就拒绝（检查点语义不通用），绝不把 A 的检查点跑到 B 上
  const session = readSession();
  if (session?.app && session.app !== name) {
    throw new Error(`当前会话是「${session.app}」，不是「${name}」——检查点语义不通用。请先 cdpa.mjs use ${name}（或加 --app ${name} / --port <端口>）再 doctor。`);
  }
  if (!session) {
    const isBrowser = loadPattern(name)?.meta?.backend === 'web-access';
    throw new Error(isBrowser
      ? `没有「${name}」的连接可检查：「${name}」是浏览器型（backend: web-access），须先 cdpa.mjs register ${name}（申请一次授权并完成验证）。`
      : `没有「${name}」的连接可检查：先 cdpa.mjs use ${name}（或 cdpa.mjs attach <端口> / cdpa.mjs launch ${name}）。`);
  }
  return requireConn(flags);
}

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
      // 已知不支持 CDP 的软件（打不开调试口）：列出原因，提醒 agent 不换通道（ADR-0003）
      const printUnsupported = () => {
        const list = unsupportedApps();
        if (list.length === 0) return;
        console.log(`已知不支持 CDP（${list.length}）——打不开调试口，cdpa 不换通道：`);
        for (const u of list) console.log(`✗ ${u.name}（${u.slug}）  实测 ${u.tested_app_version ?? '-'}  ${u.reason}（${u.checked ?? '-'} 核对）`);
      };
      if (apps.length === 0) {
        console.log('注册表为空（内置 pattern 迭代中，用户注册为 0）。');
        console.log('为本机软件产出 pattern：cdpa.mjs discover <app> → 验证 → cdpa.mjs register <app>');
        console.log('浏览器：cdpa.mjs register chrome（需要浏览器 CDP proxy：web-access 或 pp-ai-cli，见 docs/adr/0005）。');
        printUnsupported();
        return;
      }
      const mark = (a) => (a.status === 'online' ? '●' : a.installed === false ? '✗' : '○');
      console.log(`已注册软件（${apps.length}）：● 可连接 / ○ 已安装未运行 / ✗ 未安装（○ 后标注安装依据：注册表实测 / 惯例候选 / 数据目录·推断）`);
      for (const a of apps) {
        const src = a.source === 'user' ? 'user' : 'builtin';
        const verified = a.verified ? ` verified=${a.verified}` : '';
        if (a.backend === 'web-access') {
          console.log(`${mark(a)} ${a.name.padEnd(16)} 后端 web-access [${src}]${verified}  ${a.detail ?? ''}${a.browser ? `（${a.browser}）` : ''}`);
          if (a.status === 'online') console.log(`    → cdpa.mjs use ${a.name}；操作时用 --target <id|url|title> 指定 tab`);
          else if (a.detail !== 'proxy 未运行') console.log(`    → cdpa.mjs register ${a.name} 重新申请连接（浏览器弹一次授权窗）`);
          else {
            // proxy 不在：下一步按本机实际的 provider 给拉起命令；一个都没有就直说（只影响浏览器型，桌面 app 照常）
            const { provider, ppCli, waDir } = browserBackend();
            const cmd = bootstrapCommand(provider, { ppCli, waDir });
            console.log(cmd ? `    → 浏览器后端依赖本机 CDP proxy（本机 provider：${provider}）：先运行 ${cmd}`
              : '    → 浏览器后端依赖本机 CDP proxy，本机一个都没有（web-access 或 pp-ai-cli）：装好其一后重试——桌面 app 的命令不受影响');
          }
          continue;
        }
        // 离线行的安装来源标注（方案四）：user = register --binary 实测；pattern = 惯例候选命中；data = 数据目录推断（可能已卸载）
        const tag = a.installSrc === 'user' ? '  [binary: 注册表实测]'
          : a.installSrc === 'pattern' ? '  [binary: 惯例候选]'
          : a.installSrc === 'data' ? '  [data: 数据目录·推断，可能已卸载]' : '';
        console.log(`${mark(a)} ${a.name.padEnd(16)} 端口 ${String(a.port).padEnd(5)} [${src}]${verified}${tag}${a.status === 'online' && a.browser ? `  ${a.browser}` : ''}`);
       if (a.status === 'online') console.log(`    → cdpa.mjs use ${a.name}（按名字）或 cdpa.mjs attach ${a.port}`);
        else if (a.installed === false) console.log(`    → 未安装：本机没有 binary 候选，也没有 data_dir 数据目录。装在非默认位置时 cdpa.mjs register ${a.name} --binary <可执行文件路径> 录入实测路径，装好后 cdpa.mjs launch ${a.name}`);
        else {
          // 离线：attach_only 的只能用户自己启动；其余给出 launch 提示
          const meta = a.hasPattern ? loadPattern(a.name)?.meta : null;
          console.log(meta?.attach_only === true
            ? `    → 手动启动它（调试端口 ${a.port} 由它自己打开，cdpa 永不 launch），启动后 cdpa.mjs use ${a.name}`
            : `    → cdpa.mjs launch ${a.name}（执行前确认；它若已在运行，会先请它退出再带调试参数启动）`);
        }
      }
      printUnsupported();
      return;
    }

    case 'register': {
      const name = positional[0];
      if (!name) throw new Error('用法：cdpa.mjs register <app> [--port <n>] [--binary <可执行文件路径>]（桌面 app 须先 discover 验证并把 pattern 放到 ~/.cdp-anything/patterns/；浏览器如 chrome 需要浏览器 CDP proxy：web-access 或 pp-ai-cli）');
      const r = await registerApp(name, { port: flags.port ?? null, binaryPath: flags.binary ?? null });
      if (r.backend === 'web-access') {
        console.log(`✓ 已注册浏览器「${r.name}」（后端 web-access：${r.proxy}，${r.reused ? '复用已有连接' : '本次新授权'}；doctor ${r.report.passed}/${r.report.total} passed）`);
        console.log(`  之后：cdpa.mjs use ${r.name}，或任意命令加 --app ${r.name}；操作时用 --target 指定 tab。`);
        return;
      }
      console.log(`✓ 已注册「${r.name}」：端口 ${r.port}${r.external ? '（外部固定端口：不在 9300-9399 段内，按原样登记、不顺延）' : r.drifted && r.preferred ? `（指定端口 ${r.preferred} 被占，已顺延并回写注册表）` : r.drifted ? '（自动分配）' : ''}`);
        console.log(r.external
          ? `  之后：实例以端口 ${r.port} 启动后，cdpa.mjs use ${r.name}（外部固定端口不由 cdpa 分配，launch 不会改它）；cdpa.mjs apps 查看全部。`
          : `  之后：cdpa.mjs launch ${r.name} 智能启动，或 cdpa.mjs use ${r.name}；cdpa.mjs apps 查看全部。`);
      if (r.binaryPath) console.log(`  已记录本机实测可执行文件：${r.binaryPath}（apps/launch 的「确定装了」信号）。安装位置变了就重新 register --binary 更新。`);
      console.log(`  建议把端口 ${r.port} 回填到 pattern frontmatter 的 port 字段，保持两处一致。`);
      console.log('  💡 本地探索出的 pattern 欢迎贡献到本项目（提 issue 或按 CONTRIBUTING.md 提 PR），让更多人直接用。');
      return;
    }

    case 'unregister': {
      unregisterApp(positional[0]);
      console.log(`✓ 已从用户注册表移除「${positional[0]}」。`);
      return;
    }

    case 'use': {
      const name = positional[0];
      if (!name) throw new Error('用法：cdpa.mjs use <app>');
      const conn = await resolveApp(name);
      const session = { mode: 'attach', app: name, backend: conn.backend, port: conn.port ?? null, proxy: conn.proxy ?? null, pid: null, startedAt: new Date().toISOString(), browser: conn.browser ?? '' };
     writeSession(session);
      appendJournal({ event: 'use', app: name, backend: conn.backend, port: conn.port ?? null });
      console.log(conn.backend === 'web-access'
        ? `✓ 已切到浏览器「${name}」（后端 web-access：${conn.proxy}，${conn.browser || '浏览器'} 已连接）。后续命令默认作用于它；操作时用 --target 指定 tab。`
        : `✓ 已切到「${name}」（端口 ${conn.port}${conn.drifted ? '，非注册端口' : ''}${conn.browser ? `，${conn.browser}` : ''}）。后续命令默认作用于它。`);
      return;
    }

    case 'attach': {
      const port = Number(positional[0]);
      if (!port) throw new Error('用法：cdpa.mjs attach <端口>');
      const s = await attach(port, { appName: flags.app ?? null });
      console.log(`✓ 已连接端口 ${port}（${s.browser || '未知内核'}）${s.app ? `，app=${s.app}` : ''}`);
      return;
    }

    case 'launch': {
      const name = positional[0];
      const pattern = loadPattern(name);
      if (!pattern) throw new Error(`找不到 pattern「${name}」——patterns/ 里没有 app_${name}.md（本地 ~/.cdp-anything/patterns/ 优先）。`);
      const s = await launch(pattern, { yes: flags.yes });
      if (s.reused) {
        console.log(`✓ 「${s.app}」已在运行（端口 ${s.port}），已直接连接——无需重启。`);
        return;
      }
      console.log(`✓ 已启动「${s.app}」（pid=${s.pid ?? '?'}，端口 ${s.port}${s.drifted ? '，注册端口被占已顺延' : ''}${s.transport === 'pipe' ? '，经管道桥接进程' : ''}${s.launch_env ? `，已注入 ${Object.keys(s.launch_env).join('、')}（pattern 的 launch_env）` : ''}）。实例保持运行：用完 cdpa.mjs detach ${s.app} 解绑（不要退出它，下次 launch / use 直接复用）。`);
      if (s.targetReady === false) console.error('⚠ 调试端口已就绪，但 10 秒内没看到 pattern 的 default_target——页面可能还在加载，或这个窗口没开。用 cdpa.mjs targets 查看。');
      return;
    }

    case 'detach': {
      const s = readSession();
      if (!s) { console.log('没有活动会话。'); return; }
      if (positional[0] && s.app && positional[0] !== s.app) throw new Error(`当前会话是「${s.app}」，不是「${positional[0]}」。`);
      const r = await detach(s);
      console.log(`✓ 已解绑「${r.app ?? '未命名'}」——实例保持运行（pid ${r.pid ?? '-'}，调试口 ${r.port ?? '-'} 不变），下次 cdpa.mjs launch / use 直接复用。已留痕（~/.cdp-anything/sessions.jsonl）。`);
      return;
    }

   case 'session': {
      if (flags.history) {
        const rows = readJournal({ last: 20 });
        if (rows.length === 0) { console.log('还没有留痕——launch / attach / use / detach 会追加到 ~/.cdp-anything/sessions.jsonl。'); return; }
        for (const r of rows) console.log(`${r.at ?? '?'}  ${String(r.event ?? '?').padEnd(7)}${String(r.app ?? '-').padEnd(17)}端口 ${r.port ?? '-'}${r.pid != null ? `  pid ${r.pid}` : ''}`);
        return;
      }
     const s = readSession();
     console.log(s ? JSON.stringify(s, null, 2) : '没有活动会话。');
     return;
   }

    case 'targets': {
      const conn = await requireConn(flags);
      const all = conn.backend === 'web-access' ? await wa.listTabs({ proxy: conn.proxy }) : await listTargets(conn.port);
      // 给了 --target 就只看那一个：匹配规则与操作命令一致（精确优先、歧义报错、包含匹配须唯一），可用来确认某个 tab 在不在
      const targets = flags.target ? [await pickTargetRanked(all, flags.target, { tiebreak: tiebreakOf(conn) })] : all;
      if (flags.json) { console.log(JSON.stringify(targets, null, 2)); return; }
      const pages = targets.filter((t) => t.type === 'page');
      const def = defaultRef(conn);
      // ★ 与操作命令同一条规则（default_target + 决胜规则）。列表命令不因为选不出默认 target 而失败（窗口可能被关了），只是不打 ★ 并说明
      let star = pages[0];
      if (def) {
        try { star = await pick(conn, targets, null); } catch { star = null; }
      }
      console.log(flags.target ? `targets（--target ${flags.target} 命中 ${targets.length} 个）：` : `targets（${targets.length}，其中 page ${pages.length}）：`);
      for (const t of targets) {
        const mark = conn.backend === 'web-access' ? '·' : (t.type === 'page' && star === t ? '★' : (t.type === 'page' ? '·' : ' '));
        console.log(`${mark} [${t.type}] ${t.title || '(无标题)'}  id=${t.id}`);
        console.log(`    ${t.url}`);
      }
      if (conn.backend === 'web-access' && !flags.target) console.log('（浏览器后端没有默认 tab：操作都要 --target <id|url|title> 指定；加 --target 可只看指定的那个）');
      if (conn.backend !== 'web-access' && !flags.target && def) {
        console.log(star
          ? `（★ = 默认 target，来自 pattern 的 default_target「${def}」；省略 --target 的命令都作用于它）`
          : `（pattern 声明的默认 target「${def}」选不出来：不在列表里（该窗口可能已关闭）、都不满足 default_target_filter（默认视图还没加载出来），或匹配到的都不可见；省略 --target 的操作命令会报错，不会落到别的窗口）`);
      }
      return;
    }

    case 'eval': {
      const conn = await requireConn(flags);
      const out = await withOps(conn, flags, (o) => o.eval(positional.join(' ')));
      console.log(flags.json || typeof out !== 'string' ? JSON.stringify(out, null, 2) : out);
      return;
    }

    case 'click': {
      const conn = await requireConn(flags);
      const sel = positional[0];
      if (!sel) throw new Error('用法：cdpa.mjs click <selector|text=文本>');
      if (isTextSelector(sel)) {
        const hit = await withOps(conn, flags, (o) => o.eval(jsClickByText(sel)));
        console.log(`✓ 已点击文本「${textOf(sel)}」（命中 ${hit.matches} 个，取第一个可见的；${hit.tag}）`);
      } else {
        const value = await withOps(conn, flags, (o) => o.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error(${JSON.stringify(`选择器未命中: ${sel}`)}); el.click(); return true; })()`));
        console.log(value === true ? `✓ 已点击 ${sel}` : JSON.stringify(value));
      }
      return;
    }

    case 'clickAt': {
      const conn = await requireConn(flags);
      const sel = positional[0];
      if (!sel) throw new Error('用法：cdpa.mjs clickAt <selector|text=文本>');
      const box = await withOps(conn, flags, (o) => o.clickAt(sel));
      console.log(isTextSelector(sel)
        ? `✓ 已真实点击文本「${textOf(sel)}」（命中 ${box.matches} 个，取第一个可见的；${box.tag}）`
        : `✓ 已真实点击 ${sel}`);
      return;
    }

    case 'clickXY': {
      const conn = await requireConn(flags);
      const [x, y] = positional.map(Number);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('用法：cdpa.mjs clickXY <x> <y>');
      await withOps(conn, flags, (o) => o.clickXY(x, y));
      console.log(`✓ 已在 (${x}, ${y}) 真实点击`);
      return;
    }

    case 'type': {
      const conn = await requireConn(flags);
      const text = positional.join(' ');
      await withOps(conn, flags, (o) => o.type(text));
      console.log(`✓ 已输入 ${text.length} 字符`);
      return;
    }

    case 'key': {
      const conn = await requireConn(flags);
      const key = positional[0];
      if (!key) throw new Error('用法：cdpa.mjs key <key> [--modifiers ctrl,shift]');
      if (conn.backend === 'web-access') unsupported('key');
      const mods = parseModifiers(flags.modifiers ?? '');
      const desc = describeKey(key, mods.mask);
      await withOps(conn, flags, (o) => o.key(desc));
      console.log(`✓ 已按键 ${key}${mods.labels.length ? `（${mods.labels.join('+')}）` : ''}`);
      return;
    }

    case 'scroll': {
      const conn = await requireConn(flags);
      const arg = positional[0] ?? '300';
      const expr = arg === 'top' ? 'window.scrollTo(0,0)'
        : arg === 'bottom' ? 'window.scrollTo(0, document.body.scrollHeight)'
        : `window.scrollBy(0, ${Number(arg) || 300})`;
      await withOps(conn, flags, (o) => o.scroll(expr, arg));
      console.log(`✓ 已滚动 ${arg}`);
      return;
    }

    case 'screenshot': {
      const conn = await requireConn(flags);
      const out = flags.out ?? `/tmp/cdpa-shot-${Date.now()}.png`;
      await withOps(conn, flags, (o) => o.screenshot(out));
      console.log(`✓ 截图已存：${out}`);
      return;
    }


    // wake：把页面当作可见、聚焦来运行。被遮挡 / 后台的 Electron 窗口里 document.visibilityState 是 hidden、requestAnimationFrame 不触发，
    // 有的页面（实测 Figma 126.13.7 的文件编辑器）因此永远停在加载页。CDP 的焦点模拟 + lifecycle active 能让页面按可见运行，
    // 但只在 DevTools 会话挂着时有效——所以这条命令保持连接直到条件满足（或超时），不碰系统窗口、不抢焦点
    case 'wake': {
      const conn = await requireConn(flags);
      if (conn.backend === 'web-access') unsupported('wake');
      const until = flags['wait-until'] ?? null;
      const timeoutMs = flags.timeout ?? 20000;
      const holdMs = flags.hold ?? 0;
      if (!Number.isFinite(timeoutMs) || timeoutMs < 0) throw new Error('--timeout 必须是非负的毫秒数');
      if (!Number.isFinite(holdMs) || holdMs < 0) throw new Error('--hold 必须是非负的毫秒数');
      const targets = await listTargets(conn.port);
      await withTarget(await pick(conn, targets, flags.target), async (cdp) => {
        // 这两条没有回包就是页面卡死了：设上限，别让调用方永远等
        // 计时器用完就清：留着的 setTimeout 会让进程在命令结束后多挂几秒才退出
        const DEAD = (what) => `${what} 5 秒没有回包——这个 target 可能已经卡死；用 cdpa.mjs targets 换一个（--target）`;
        await withTimeout(cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }), 5000, DEAD('Emulation.setFocusEmulationEnabled'));
        await withTimeout(cdp.send('Page.setWebLifecycleState', { state: 'active' }), 5000, DEAD('Page.setWebLifecycleState'));
        const t0 = Date.now();
        let ok = true;
        let last = '（还没求值）';
        if (until) {
          ok = false;
          while (Date.now() - t0 < timeoutMs) {
            const left = timeoutMs - (Date.now() - t0);
            try {
              const value = await withTimeout(evalJs(cdp, until), Math.max(left, 1), '求值超时');
              last = JSON.stringify(value) ?? String(value);
              if (value) { ok = true; break; }
            } catch (err) {
              last = `求值出错：${err.message}`;
            }
            await new Promise((r) => setTimeout(r, Math.min(250, Math.max(timeoutMs - (Date.now() - t0), 0))));
          }
        }
        const elapsed = Date.now() - t0;
        if (!ok) {
          console.log(`✗ 页面已按可见、聚焦运行 ${elapsed} ms，但条件在 ${timeoutMs} ms 内没有满足：${until}（最后一次取值 ${last}）`);
          process.exitCode = 1;
        } else {
          console.log(`${until ? '✓ 页面已按可见、聚焦运行，条件满足' : '✓ 页面已按可见、聚焦运行'}（${elapsed} ms）——会话断开后恢复原状`);
        }
        if (ok && holdMs > 0) await new Promise((r) => setTimeout(r, holdMs));
        if (flags.out) {
          await screenshotToFile(cdp, flags.out);
          console.log(`✓ 截图已存：${flags.out}`);
        }
      });
      return;
    }

    case 'ax': {
      const conn = await requireConn(flags);
      if (conn.backend === 'web-access') unsupported('ax');
      const targets = await listTargets(conn.port);
      await withTarget(await pick(conn, targets, flags.target), async (cdp) => {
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
      const conn = await requireConn(flags);
      if (conn.backend === 'web-access') {
        const tabs = await wa.listTabs({ proxy: conn.proxy });
        const target = await pick(conn, tabs, flags.target);
        const list = await wa.listFrames(target.id, { proxy: conn.proxy });
        if (flags.json) { console.log(JSON.stringify(list, null, 2)); return; }
        const items = Array.isArray(list) ? list : [];
        console.log(`frames（${items.length}，主文档里的直接 iframe）：`);
        for (const f of items) {
          console.log(`  [${f.index}] frameId=${f.frameId ?? '-'} crossProcess=${f.crossProcess ?? false} id=${f.id ?? '-'} name=${f.name ?? '-'}`);
          console.log(`    ${f.url ?? ''}`);
        }
        return;
      }
      const targets = await listTargets(conn.port);
      await withTarget(await pick(conn, targets, flags.target), async (cdp) => {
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
      throw new Error('用法：cdpa.mjs pattern list | cdpa.mjs pattern show <app>');
    }

    case 'doctor': {
      const name = positional[0];
      if (!name) throw new Error('用法：cdpa.mjs doctor <app> [--json] [--target <ref>]');
      const pattern = loadPattern(name);
      if (!pattern) throw new Error(`找不到 pattern「${name}」。`);
      const conn = await connForDoctor(name, flags);
      const report = await runDoctor(pattern, { targetRef: flags.target, jsonOut: flags.json, conn });
      // 不信 exit 0 的另一面：失败必须体现在退出码上（--json 也一样）
      if (!report.allGreen) process.exitCode = 1;
      else if (!flags.json && pattern.source === 'local') console.log('\n💡 若你修复/增强了这份本地 pattern（选择器更新、新语义操作），欢迎贡献到本项目：提 issue 或按 CONTRIBUTING.md 提 PR。');
      return;
    }

    case 'discover': {
      const r = await runDiscover(positional[0]);
      console.log(`✓ 草稿已生成：${r.draft}（采集 ${r.targets} 个 target）`);
      console.log('\n下一步（按 DISCOVER.md 完成 pattern 后）：');
      console.log(`  1. 把写好的 pattern 放到 ~/.cdp-anything/patterns/app_${positional[0]}.md`);
      console.log(`  2. cdpa.mjs attach/launch 后 cdpa.mjs doctor ${positional[0]}，全绿后 cdpa.mjs register ${positional[0]}`);
      console.log('  3. 💡 探索出的新 pattern 或对已有 pattern 的增强，欢迎贡献：提 issue（app wishlist）或按 CONTRIBUTING.md 提 PR');
      return;
    }

    default:
      throw new Error(`未知命令「${cmd}」。\n${HELP}`);
  }
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  // 缺浏览器后端（浏览器型命令、本机一个 provider 都没有）：exit 2，与普通失败（1）区分——agent 转述指引、请用户安装，不绕过
  process.exit(e.code === NO_BROWSER_BACKEND ? 2 : 1);
});
