// release-lib.mjs — 发版流程的纯函数：版本号解析与比较、CHANGELOG 小节、发版闸门的判定
// 给 release-guard.mjs（目标为 main 的 PR 的必需检查）、release-tag.mjs（main 有新提交就打 tag）
// 与 tests/runtime/release-lib.test.mjs 共用。只用 Node 标准库；不读环境、不碰 git——事实由调用方传入。

// 版本号的唯一出处是 scripts/version.mjs 里的 `export const VERSION = 'x.y.z';`（不带预发布后缀）
export function parseVersion(text) {
  const m = /\bVERSION\s*=\s*['"](\d+)\.(\d+)\.(\d+)['"]/.exec(String(text ?? ''));
  if (!m) return null;
  return { raw: `${m[1]}.${m[2]}.${m[3]}`, major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

// a < b 返回 -1，相等 0，a > b 返回 1
export function compareVersion(a, b) {
  for (const k of ['major', 'minor', 'patch']) {
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  }
  return 0;
}

// 「## [x.y.z]」小节所在行的下标（标题可带「 - 日期」）；没有返回 -1
function sectionIndex(text, version) {
  const head = `## [${version.raw}]`;
  return String(text ?? '').split(/\r?\n/).findIndex((line) => {
    const t = line.trim();
    return t === head || t.startsWith(`${head} - `);
  });
}

export function hasChangelogSection(text, version) {
  return sectionIndex(text, version) >= 0;
}

// 「## [x.y.z]」小节的正文（到下一个「## [」为止），作 release 正文；没有这一节返回 null
export function extractChangelogSection(text, version) {
  const lines = String(text ?? '').split(/\r?\n/);
  const start = sectionIndex(lines.join('\n'), version);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && line.trim().startsWith('## ['));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

// release 正文里指向仓库内文件的相对链接（docs/…、README.md#…）在 release 页面上是坏的：release 没有「当前目录」，
// 浏览器会把它们解析到 github.com/<owner>/<repo>/releases/download/… 下面。这里改成指向这次 tag 的完整网址，点开就是发版时的那份文件。
//   改的只有 Markdown 的链接目标：行内链接与图片 [文字](目标)（可带 "标题"），以及行首的引用式定义 [标签]: 目标。
//   不动的：已经是完整网址的（http: https: 等）、mailto:、页内锚点（#…）、协议相对（//…）；目标带空格或用 <…> 包起来的也不动；
//   代码一律不动——行内代码（反引号，按行配对）与围栏代码块（``` 或 ~~~）里的原样保留：CHANGELOG 常拿 `[文字](目标)` 举例说明
//   「改写前长什么样」，把例子也改成完整网址，那句话就自相矛盾了。
//   repository 是 GITHUB_REPOSITORY（owner/name），ref 是 tag 名——缺哪个都报错：宁可这次发版失败，不发出坏链接。
export function absolutizeLinks(text, { repository, ref } = {}) {
  if (!repository || !ref) throw new TypeError('absolutizeLinks 需要 repository（owner/name）与 ref（tag 名）');
  const base = `https://github.com/${repository}/blob/${ref}/`;
  const resolve = (target) => (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target) ? target : base + target.replace(/^\.\//, '').replace(/^\/+/, ''));
  const inline = (s) => s.replace(/(!?\[[^\]]*\])\(([^)\s]+)(\s+"[^"]*")?\)/g, (_, label, target, title = '') => `${label}(${resolve(target)}${title})`);
  const definition = (s) => s.replace(/^(\[[^\]]+\]:[ \t]*)(\S+)/, (_, head, target) => head + resolve(target));
  let fence = null; // 所在围栏代码块的起始串（``` 或 ~~~）；null = 不在围栏里
  return String(text ?? '')
    .split(/(?<=\n)/) // 每段连着自己的换行符，拼回去与原文逐字一致
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null;
      if (fence) {
        // 闭合围栏：同一种字符、不短于起始串、后面只有空白
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && /^ {0,3}[`~]+[ \t]*\r?\n?$/.test(line)) fence = null;
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      // 只有行首那一段才可能是引用式定义（[标签]: 目标 只在行首才算）
      return splitInlineCode(line).map((seg, i) => (seg.code ? seg.text : i === 0 ? definition(inline(seg.text)) : inline(seg.text))).join('');
    })
    .join('');
}

// 一行切成行内代码与非代码片段。按 CommonMark 配对：闭合的反引号串必须与开启的一样长，别的长度的反引号串算内容；
// 到行尾没闭合的，后面全当代码（不改）——比当成普通文字更安全
function splitInlineCode(line) {
  const segments = [];
  let open = 0; // 开启中的反引号串长度；0 = 不在行内代码里
  let buf = '';
  for (const token of String(line).split(/(`+)/)) {
    if (/^`+$/.test(token) && open === 0) {
      if (buf) segments.push({ code: false, text: buf });
      open = token.length;
      buf = token;
    } else if (/^`+$/.test(token) && token.length === open) {
      segments.push({ code: true, text: buf + token });
      open = 0;
      buf = '';
    } else {
      buf += token;
    }
  }
  if (buf) segments.push({ code: open > 0, text: buf });
  return segments;
}

// 发版来源：main 只接受这三类分支的 PR。GitHub 的规则集没有「限制 PR 来源分支」这条规则，由 release-guard 判
export const RELEASE_SOURCE_RE = /^(?:develop|release\/.+|hotfix\/.+)$/;

// release/* 与 hotfix/*：main 的 HEAD 没有 tag（流程刚迁移、或有一次发版没走完）时只放行它们
export function isReleaseBranch(ref) {
  return /^(?:release|hotfix)\//.test(ref ?? '');
}

// 发版闸门：返回不满足的条件（空数组 = 放行）
//   headRef             PR 的来源分支名
//   mainIsAncestor      main 的最新提交是否已是来源分支的祖先（上一轮回合做过；release、hotfix 从 main 的后代切出）
//   headVersion         合并后 main 将有的版本号（parseVersion 的结果，或 null）
//   baseVersion         main 当前的版本号
//   tagExists           v<headVersion> 是否已存在
//   changelogHasSection CHANGELOG.md 是否有「## [<headVersion>]」小节
//   mainHeadTagged      main 的 HEAD 是否已有 tag
export function checkGuard(facts) {
  const { headRef, mainIsAncestor, headVersion, baseVersion, tagExists, changelogHasSection, mainHeadTagged } = facts;
  const failures = [];
  if (!RELEASE_SOURCE_RE.test(headRef ?? '')) {
    failures.push(`来源分支「${headRef || '（空，可能来自 fork）'}」不是发版来源：main 只接受 develop、release/*、hotfix/* 的 PR，功能改动请提 PR 到 develop（gh pr create --base develop）。`);
  }
  if (!mainIsAncestor) {
    failures.push('来源分支不含 main 的最新提交：先把 main 合进来源分支（回合 PR，或 git merge origin/main），再发版。');
  }
  if (!headVersion) {
    failures.push("来源分支的 scripts/version.mjs 里读不到版本号（应为 export const VERSION = 'x.y.z'）。");
  } else {
    if (tagExists) failures.push(`v${headVersion.raw} 这个 tag 已经存在：这个版本号发过了，换一个更高的版本号。`);
    if (!changelogHasSection) failures.push(`CHANGELOG.md 里没有「## [${headVersion.raw}]」小节：发版前在顶部补上这一版。`);
  }
  if (!baseVersion) {
    failures.push('main 的 scripts/version.mjs 里读不到版本号。');
  } else if (headVersion && compareVersion(headVersion, baseVersion) <= 0) {
    failures.push(`版本号 ${headVersion.raw} 没有高于 main 当前的 ${baseVersion.raw}：发版 PR 必须带上版本号变更。`);
  }
  if (!mainHeadTagged && !isReleaseBranch(headRef)) {
    failures.push('main 的 HEAD 还没有 tag（流程刚迁移，或上一次发版没走完）：这时只接受 release/* 或 hotfix/* 来源，先把这一版发出去。');
  }
  return failures;
}
