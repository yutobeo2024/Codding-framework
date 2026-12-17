#!/usr/bin/env node
// Cài bộ khung vào một repo, hoặc gỡ ra. Mặc định chỉ in kế hoạch.
//   node init/init.mjs --root <repo>                    xem trước
//   node init/init.mjs --root <repo> --apply            cài
//   node init/init.mjs --root <repo> --remove           xem trước khi gỡ
//   node init/init.mjs --root <repo> --remove --apply   gỡ
// Không gọi mạng, không tự cài gói, không đọc .env. Mã thoát: 0 xong, 1 phải xử lý trước.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOperations } from './apply.mjs';
import { loadKit } from './kit.mjs';
import { planInstall } from './install.mjs';
import { planRemove } from './remove.mjs';
import { formatPlan } from './report.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv) {
  const opts = { root: null, apply: false, remove: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--apply') opts.apply = true;
    else if (argv[i] === '--remove') opts.remove = true;
    else if (argv[i] === '--root' && argv[i + 1] && !argv[i + 1].startsWith('--')) opts.root = path.resolve(argv[++i]);
    else if (argv[i] !== '--root') throw new Error(`tham số lạ: ${argv[i]}`);
  }
  if (!opts.root) throw new Error('cần --root <thư mục repo>');
  return opts;
}

/** sourceDir: kho bộ khung, đổi được để test. Trả { ops, text, exitCode }. */
export async function runInit({ root, sourceDir = path.join(HERE, '..'), apply = false, remove = false }) {
  try {
    const kit = await loadKit(sourceDir);
    const plan = remove ? planRemove(root, kit) : await planInstall(root, kit);
    const blocked = plan.blockers.length > 0;
    if (apply && !blocked) applyOperations(plan.ops);
    const state = blocked ? 'blocked' : apply ? 'done' : 'preview';
    return { ops: plan.ops, text: formatPlan({ root, plan, remove, state }), exitCode: blocked ? 1 : 0 };
  } catch (e) {
    return { ops: [], text: `LỖI: ${e.message}`, exitCode: 1 };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(`Lỗi tham số: ${e.message}`);
    process.exit(1);
  }
  const { text, exitCode } = await runInit(opts);
  console.log(text);
  process.exitCode = exitCode;
}
