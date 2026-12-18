// Chạy riêng một luật trên repo giả, không cần đủ các luật khác.
import fs from 'node:fs';
import path from 'node:path';
import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { commitAll, gitIn, makeRepo, write } from './helpers.mjs';

function readConfig(root) {
  const { config, errors } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  if (errors.length) throw new Error(errors.join('\n'));
  return config;
}

export async function runRule(rule, root, { mode = 'full', task = null, staged = false, config = readConfig(root) } = {}) {
  const base = resolveBase(root, { mode, mainBranches: config.mainBranches });
  const result = { findings: [], notes: [], ...(await rule.run(buildContext({ root, mode, task, staged, ci: false, config, base }))) };
  const consistent = (result.status === 'fail') === (result.findings.length > 0);
  if (!consistent) throw new Error(`trạng thái ${result.status} không khớp ${result.findings.length} lỗi`);
  return result;
}

/** Repo có sẵn files ở nhánh main, đang đứng ở nhánh feat/x. */
export function branchRepo(files, config) {
  const root = makeRepo(files, config);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  return root;
}

/** Dựng repo từ before, ghi after lên nhánh rồi chạy luật. Giá trị null trong after là xóa tệp. */
export async function compare(rule, before, after, { config, mode, afterConfig } = {}) {
  const root = branchRepo(before, config);
  const gone = Object.keys(after).filter((p) => after[p] === null);
  for (const p of gone) gitIn(root, 'rm', '-q', p);
  write(root, Object.fromEntries(Object.entries(after).filter(([p]) => !gone.includes(p))));
  if (afterConfig) write(root, { 'harness.json': afterConfig });
  commitAll(root);
  return runRule(rule, root, { mode });
}

export const messages = (items) => items.map((f) => `${f.file}${f.line ? `:${f.line}` : ''} ${f.message}`).join('\n');
