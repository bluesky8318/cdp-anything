// validate.mjs — app 型 pattern 格式校验（CI 与 register 共用；真机正确性由 doctor 全绿输出保证）
import fs from 'node:fs';
import path from 'node:path';
import { parseFrontmatter, parseChecks, typeOf } from './pattern.mjs';

export function validateAppPattern(file, { enforceName = true } = {}) {
  const errors = [];
  const raw = fs.readFileSync(file, 'utf8');
  if (enforceName && typeOf(path.basename(file)) !== 'app') errors.push('文件名前缀必须是 app_');
  const { meta, body } = parseFrontmatter(raw);
  // 浏览器型（backend: web-access）：没有固定端口、不需要可执行文件——连接由 web-access proxy 持有，cdpa 永不 launch
  const isBrowser = meta.backend === 'web-access';
  const required = ['app', 'verified_app_version', 'updated', 'targets_topology'];
  if (!isBrowser) required.splice(1, 0, 'port');
  for (const key of required) {
    if (meta[key] === undefined) errors.push(`缺必填字段：${key}`);
  }
  if (isBrowser) {
    if (meta.attach_only !== true) errors.push('浏览器型（backend: web-access）必须 attach_only: true——cdpa 永不 launch 浏览器');
    if (!meta.data_dir || typeof meta.data_dir !== 'object' || Object.keys(meta.data_dir).length === 0) errors.push('浏览器型缺 data_dir（各平台用户数据目录，含 Local State 的那一层）');
    if (!meta.inspect_url) errors.push('浏览器型缺 inspect_url（开启远程调试的设置页地址，如 chrome://inspect/#remote-debugging）');
  } else if (meta.binary === undefined || typeof meta.binary !== 'object' || Object.keys(meta.binary).length === 0) {
    errors.push('缺 binary 平台候选');
  }
  if (meta.transport !== undefined && meta.transport !== 'pipe') errors.push('transport 若声明必须是 pipe（目前唯一的非端口传输：app 只认 --remote-debugging-pipe）');
  if (meta.transport === 'pipe' && (meta.attach_only === true || isBrowser)) errors.push('attach_only / 浏览器型的 pattern 永不 launch，不该声明 transport: pipe');
  if (meta.default_target !== undefined && (typeof meta.default_target !== 'string' || !meta.default_target.trim())) errors.push('default_target 若声明必须是非空字符串（title / url / id 之一，匹配规则与 --target 相同）');
  if (meta.target_tiebreak !== undefined && meta.target_tiebreak !== 'viewport') errors.push('target_tiebreak 若声明必须是 viewport（ref 命中多个 target 时取视口面积最大的可见 page）');
  if (meta.default_target_filter !== undefined) {
    if (typeof meta.default_target_filter !== 'string' || !meta.default_target_filter.trim()) {
      errors.push('default_target_filter 若声明必须是非空字符串（在匹配 default_target 的每个 target 里求值的 JS 表达式，true 的才是默认 target）');
    } else {
      if (meta.default_target === undefined) errors.push('声明了 default_target_filter 就必须声明 default_target（过滤器只对 default_target 生效）');
      try {
        // 只编译不执行：表达式里的语法错误在 CI 就报出来，不用等真机
        new (Object.getPrototypeOf(async function () {}).constructor)('return Boolean(' + meta.default_target_filter + ')');
      } catch (err) {
        errors.push(`default_target_filter 不是合法的 JS 表达式：${err.message}`);
      }
    }
  }
  const checks = parseChecks(body);
  if (checks.length === 0) errors.push('没有任何 check 检查点');
  for (const c of checks) if (!c.eval) errors.push(`检查点 ${c.name} 缺 eval`);
  return { ok: errors.length === 0, errors, meta, checks };
}
