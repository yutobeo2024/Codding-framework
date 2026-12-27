#!/usr/bin/env node
// Sao lưu và khôi phục. Hợp đồng ở mục "Sao lưu và khôi phục" của docs/v1-contract.md.
//   node harness/release.mjs backup        --machine <tệp máy>
//   node harness/release.mjs restore-drill --machine <tệp máy>
//   node harness/release.mjs prune         --machine <tệp máy>
//   node harness/release.mjs watch         --machine <tệp máy> [--out <tệp>]
//   node harness/release.mjs restore       --machine <tệp máy> [--backup <mã>]    chỉ chủ dự án, ở cửa sổ thật
// Thoát 0 khi xong và ổn, còn lại 1. Không in khóa, địa chỉ có mật khẩu hay dữ liệu khách.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import { CONFIG_FILE, parseConfig } from './lib/config.mjs';
import { git } from './lib/git.mjs';
import { loadPg } from './lib/pg-temp.mjs';
import { backup } from './lib/release-backup.mjs';
import { readMachine, TASKS } from './lib/release-config.mjs';
import { stopAll } from './lib/release-docker.mjs';
import { ReleaseError } from './lib/release-errors.mjs';
import { leftovers, TEMP_PREFIX } from './lib/release-files.mjs';
import { restore, restoreDrill } from './lib/release-restore.mjs';
import { prune, watch } from './lib/release-watch.mjs';
import { removeTree } from './lib/remove-tree.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OPTIONS = ['--root', '--machine', '--backup', '--out', '--from'];

/** Tên việc phải đứng đầu: luật quyền chặn "release.mjs restore" theo đúng chỗ đó. */
export function parseArgs([task, ...rest]) {
  if (!TASKS.includes(task)) throw new ReleaseError(`tham số đầu tiên phải là một việc: ${TASKS.join(', ')}`);
  const out = { task, root: path.join(HERE, '..'), machine: null, backup: null, out: null, from: null };
  for (let i = 0; i < rest.length; i += 2) {
    if (!OPTIONS.includes(rest[i])) throw new ReleaseError(`tham số lạ, chỉ nhận ${OPTIONS.slice(0, -1).join(', ')}`);
    if (!rest[i + 1] || rest[i + 1].startsWith('--')) throw new ReleaseError(`${rest[i]} thiếu giá trị`);
    out[rest[i].slice(2)] = rest[i + 1];
  }
  if (!out.machine) throw new ReleaseError('cần --machine <tệp máy>');
  return { ...out, root: path.resolve(out.root), machine: path.resolve(out.machine) };
}

export function readConfig(file) {
  const { config, errors } = fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : { errors: [`không có ${CONFIG_FILE}`] };
  if (errors.length) throw new ReleaseError(errors.join('\n'));
  if (!config.release?.backup) throw new ReleaseError(`${CONFIG_FILE} chưa khai release.backup nên chưa có gì để chạy`);
  return config;
}

/** Thư mục tạm của lần chạy: giữ bí mật và bản chưa mã hóa, luôn bị xóa khi xong. */
export function tempFolder(workDir) {
  const dir = fs.mkdtempSync(path.join(workDir, TEMP_PREFIX)); // chỉ tài khoản này đọc được
  const folder = (name) => { const p = path.join(dir, name); fs.mkdirSync(p, { mode: 0o700 }); return p; };
  return { dir, secrets: folder('bi-mat'), folder, drop: () => { if (fs.existsSync(dir)) removeTree(dir); } };
}

/** Dừng container và xóa thư mục tạm của lần chạy này. Trả false và nêu đường dẫn khi không xóa được. */
export function cleanUp(temp) {
  stopAll();
  try { temp.drop(); return true; } catch {
    console.error(`Không xóa được thư mục tạm, trong đó có thể có khóa và dữ liệu chưa mã hóa; anh tự xóa: ${temp.dir}`);
    return false;
  }
}

/** Lấy harness/ và harness.json của nhánh chính trên GitHub ra dir, không đụng cây làm việc hay chỉ mục của repo. Trả mã commit. */
export function checkoutMain(root, branch, dir) {
  const fetched = git(root, ['fetch', '--quiet', 'origin', branch], { timeoutMs: 60_000 }).code === 0;
  const sha = git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}^{commit}`]).stdout.trim();
  if (!sha) throw new ReleaseError(`không có origin/${branch}, nên không lấy được code đã duyệt để chạy`);
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'chi-muc') };
  const files = git(root, ['ls-tree', '-r', '--name-only', '-z', sha, '--', 'harness', CONFIG_FILE]).stdout;
  if (!files.split('\0').includes('harness/release.mjs')) throw new ReleaseError(`origin/${branch} chưa có harness/release.mjs; gộp bản bộ khung mới trước`);
  for (const [args, input] of [[['read-tree', sha]], [['checkout-index', '--quiet', '-z', '--stdin', `--prefix=${dir.replaceAll('\\', '/')}/`], files]]) {
    if (git(root, args, { env, input }).code !== 0) throw new ReleaseError('không chép được code của nhánh chính ra thư mục sạch');
  }
  return { sha, fetched };
}

/** Chạy lại việc restore bằng code đã duyệt, không phải bản trong cây làm việc mà agent sửa được. Chỉ là lưới, không phải tường. */
function restoreFromMain(opts) {
  const { config } = parseConfig(fs.existsSync(path.join(opts.root, CONFIG_FILE)) ? fs.readFileSync(path.join(opts.root, CONFIG_FILE), 'utf8') : '');
  if (!config) throw new ReleaseError(`${CONFIG_FILE} chưa dùng được`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-kp-'));
  try {
    const { sha, fetched } = checkoutMain(opts.root, config.mainBranches[0], dir);
    console.log(`Chạy code đã duyệt ở origin/${config.mainBranches[0]}, commit ${sha.slice(0, 8)}.${fetched ? '' : ' Không hỏi được GitHub nên đây là bản đã tải lần trước.'}`);
    const args = ['restore', '--from', sha, '--root', opts.root, '--machine', opts.machine, ...(opts.backup ? ['--backup', opts.backup] : [])];
    return spawnSync(process.execPath, [path.join(dir, 'harness', 'release.mjs'), ...args], { stdio: 'inherit' }).status ?? 1;
  } finally { removeTree(dir); }
}

async function run(opts) {
  const { task, root } = opts;
  if (task === 'restore') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new ReleaseError('restore chỉ chủ dự án chạy, ở một cửa sổ lệnh thật');
    if (!opts.from) return restoreFromMain(opts);
  }
  const config = readConfig(path.join(opts.from ? path.join(HERE, '..') : root, CONFIG_FILE));
  const { machine, errors } = readMachine(opts.machine, task, root);
  if (errors.length) throw new ReleaseError(errors.join('\n'));
  if (task === 'watch') return report(await watch({ config, machine, out: opts.out }));

  if (!fs.existsSync(machine.workDir)) throw new ReleaseError('workDir: không có thư mục này');
  const left = leftovers(machine.workDir);
  if (left) console.log(left);
  const temp = tempFolder(machine.workDir);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { cleanUp(temp); process.exit(1); });
  let clean = false;
  let code;
  try { code = report(await perform(opts, { root, config, machine, temp })); } finally { clean = cleanUp(temp); }
  return clean ? code : 1;
}

/** Trả { ok, text }. */
async function perform({ task, root, backup: wanted }, input) {
  if (task === 'backup') {
    const pg = loadPg(root);
    if (!pg) throw new ReleaseError('repo chưa cài thư viện pg, thứ dùng để đếm dữ liệu; cài rồi chạy lại');
    return { ok: true, text: (await backup({ ...input, pg })).text };
  }
  if (task === 'restore-drill') return restoreDrill(input);
  if (task === 'prune') return prune(input);
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try { return await restore({ ...input, ask: (q) => lines.question(q), say: console.log, wanted }); } finally { lines.close(); }
}

function report({ ok, text }) {
  console.log(text);
  return ok ? 0 : 1;
}

export async function main(argv) {
  try { return await run(parseArgs(argv)); } catch (e) {
    // Lỗi ngoài dự kiến có thể mang theo dữ liệu trong message: chỉ in loại lỗi và chỗ xảy ra.
    const where = () => e.stack?.split('\n').find((l) => /^\s+at /.test(l))?.trim() ?? '';
    console.error(e instanceof ReleaseError ? `LỖI: ${e.message}` : `LỖI ngoài dự kiến (${e.code ?? e.name}) ${where()}`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
