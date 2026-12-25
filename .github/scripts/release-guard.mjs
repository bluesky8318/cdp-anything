// release-guard.mjs — CI 的发版闸门：PR 的目标分支是 main 时才跑（规则集 protect-main 把它设为必需检查）
// 事实取自 git，判定在 release-lib.mjs 的 checkGuard（有单测）。任何一条不满足就 exit 1，PR 进不了 main。
// 环境变量（ci.yml 注入）：GITHUB_HEAD_REF、PR_HEAD_SHA（PR 的 head 提交——checkout 检出的是「head 合进 main」的
// 合并结果，查祖先关系要用 head 本身）、GITHUB_STEP_SUMMARY（可选）
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { checkGuard, hasChangelogSection, parseVersion } from './release-lib.mjs';

// git 子命令：退出码 0 算成功；非 0（「不是祖先」「对象不存在」等）都算失败，不抛
function git(...args) {
  try {
    return { ok: true, out: execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout ?? '').trim() };
  }
}
const readAt = (rev, file) => (git('cat-file', '-e', `${rev}:${file}`).ok ? git('show', `${rev}:${file}`).out : '');

const headRef = process.env.GITHUB_HEAD_REF ?? '';
const headSha = process.env.PR_HEAD_SHA || 'HEAD';
// 版本号与 CHANGELOG 读的是合并结果（checkout 的 HEAD）——它就是合并后 main 的样子
const headVersion = parseVersion(readFileSync('scripts/version.mjs', 'utf8'));
const facts = {
  headRef,
  mainIsAncestor: git('merge-base', '--is-ancestor', 'origin/main', headSha).ok,
  headVersion,
  baseVersion: parseVersion(readAt('origin/main', 'scripts/version.mjs')),
  tagExists: headVersion ? git('rev-parse', '-q', '--verify', `refs/tags/v${headVersion.raw}`).ok : false,
  changelogHasSection: headVersion ? hasChangelogSection(readFileSync('CHANGELOG.md', 'utf8'), headVersion) : false,
  mainHeadTagged: git('describe', '--tags', '--exact-match', 'origin/main').ok,
};
const failures = checkGuard(facts);

const report = [
  `来源分支：${headRef || '（空）'}（${headSha.slice(0, 7)}），目标：main`,
  `版本号：main ${facts.baseVersion?.raw ?? '?'} → ${headVersion?.raw ?? '?'}`,
  `main 已是来源分支的祖先：${facts.mainIsAncestor ? '是' : '否'}；main 的 HEAD 有 tag：${facts.mainHeadTagged ? '是' : '否'}`,
];
for (const line of report) console.log(line);
if (process.env.GITHUB_STEP_SUMMARY) {
  for (const line of report) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}  \n`);
}
if (failures.length === 0) {
  console.log('✓ release-guard 通过：来源、回合、版本号、CHANGELOG、tag 都满足');
} else {
  for (const f of failures) console.log(`::error::${f}`);
  console.log(`✗ release-guard 未通过（${failures.length} 条不满足）`);
  process.exitCode = 1;
}
