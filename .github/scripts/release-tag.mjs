// release-tag.mjs — main 每有新提交，就在这个提交上打附注 tag 并创建 GitHub release（release.yml 调用）
// 「合进 main」与「打 tag」是同一次发版的前后两半，由自动化连起来，中间没有需要人记得做的步骤。
// 幂等：HEAD 已有 tag 就结束；版本号对应的 tag 落在别的提交上则报错——main 被非发版改动移动了，要人工处理。
// 回合（main → develop）不在这里做：见 CONTRIBUTING.md 的「发版与回合」。
// 正文取 CHANGELOG 对应小节，其中指向仓库内文件的相对链接改写成指向这个 tag 的完整网址（absolutizeLinks）。
import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { absolutizeLinks, extractChangelogSection, parseVersion } from './release-lib.mjs';

function git(...args) {
  try {
    return { ok: true, out: execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout ?? '').trim(), err: String(e.stderr ?? e.message).trim() };
  }
}
function fail(msg) {
  console.log(`::error::${msg}`);
  console.error(`✗ ${msg}`);
  process.exit(1);
}
function note(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = process.env;
if (!repo || !sha) fail('只在 GitHub Actions 的 push 事件里运行（缺 GITHUB_REPOSITORY / GITHUB_SHA）');
const version = parseVersion(git('show', `${sha}:scripts/version.mjs`).out);
if (!version) fail(`${sha.slice(0, 7)} 的 scripts/version.mjs 里读不到版本号`);
const tag = `v${version.raw}`;
// release 页面没有「当前目录」，CHANGELOG 里的相对链接不改就是坏链（v1.0.0 的两条是手工修的）
const notes = absolutizeLinks(extractChangelogSection(git('show', `${sha}:CHANGELOG.md`).out, version), { repository: repo, ref: tag });
if (!notes) {
  fail(`${sha.slice(0, 7)} 的 CHANGELOG.md 里没有「## [${version.raw}]」小节，拒绝打 tag：main 上有没走发版流程的提交。开一个 release/* 或 hotfix/* 的 PR 到 main，补上版本号与 CHANGELOG。`);
}
const existing = git('rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`);
if (existing.ok) {
  if (existing.out.startsWith(sha)) {
    note(`- ${tag} 已经在 ${sha.slice(0, 7)} 上，这次推送不需要发版`);
    process.exit(0);
  }
  fail(`${tag} 已存在于另一个提交 ${existing.out.slice(0, 7)}，而 main 的 HEAD 是 ${sha.slice(0, 7)}：版本号被重复使用，拒绝覆盖已发布的 tag`);
}
// tag 说明里记下来源，之后从 tag 能回溯是哪个分支、哪个 PR 发的（取不到不影响发版）
let source = '';
try {
  const prs = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/commits/${sha}/pulls`], { encoding: 'utf8' }));
  const pr = prs.find((p) => p.state === 'merged' && p.base?.ref === 'main');
  if (pr) source = `来源：${pr.head?.ref ?? '?'} @ ${String(pr.head?.sha ?? '').slice(0, 7)}（PR #${pr.number}）`;
} catch {
  source = '';
}
git('config', 'user.name', 'github-actions[bot]');
git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
const tagged = git('tag', '-a', tag, '-m', [tag, '', source, `由 release.yml 在 main 的 ${sha} 上自动打的附注 tag；正文见 GitHub release。`].filter(Boolean).join('\n'), sha);
if (!tagged.ok) fail(`打 tag ${tag} 失败：${tagged.err}`);
const pushed = git('push', 'origin', `refs/tags/${tag}`);
if (!pushed.ok) fail(`推送 ${tag} 失败：${pushed.err}`);
const notesFile = join(process.env.RUNNER_TEMP ?? '/tmp', `release-notes-${tag}.md`);
writeFileSync(notesFile, `${notes}\n`);
let releaseUrl = '';
try {
  releaseUrl = execFileSync('gh', ['release', 'create', tag, '--title', tag, '--notes-file', notesFile, '--verify-tag', '--latest'], { encoding: 'utf8' }).trim();
} catch (e) {
  fail(`tag ${tag} 已推送，但创建 GitHub release 失败：${String(e.stderr ?? e.message).trim()}`);
}
const verify = git('describe', '--tags', '--exact-match', sha);
if (verify.out !== tag) fail(`复核失败：main HEAD 上的 tag 是「${verify.out || '（无）'}」，应为 ${tag}`);
note(`# ${tag} 已发布`);
note(`- main：\`${sha.slice(0, 7)}\`（\`git describe --tags main\` = ${tag}）`);
if (source) note(`- ${source}`);
note(`- release：${releaseUrl}`);
note('- 下一步：回合 PR（main → develop），见 CONTRIBUTING.md 的「发版与回合」');
