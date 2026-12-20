// validate.mjs — app 型 pattern 格式校验（CI 与 register 共用；真机正确性由 doctor 全绿输出保证）
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter, parseChecks, typeOf } from './pattern.mjs';

export function validateAppPattern(file, { enforceName = true } = {}) {
  const errors = [];
  const raw = fs.readFileSync(file, 'utf8');
  if (enforceName && typeOf(path.basename(file)) !== 'app') errors.push('文件名前缀必须是 app_');
  const { meta, body } = parseFrontmatter(raw);
  for (const key of ['app', 'port', 'verified_app_version', 'updated', 'targets_topology']) {
    if (meta[key] === undefined) errors.push(`缺必填字段：${key}`);
  }
  if (meta.binary === undefined || typeof meta.binary !== 'object' || Object.keys(meta.binary).length === 0) {
    errors.push('缺 binary 平台候选');
  }
  const checks = parseChecks(body);
  if (checks.length === 0) errors.push('没有任何 check 检查点');
  for (const c of checks) if (!c.eval) errors.push(`检查点 ${c.name} 缺 eval`);
  return { ok: errors.length === 0, errors, meta, checks };
}
