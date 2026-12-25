// Tìm package chứa một tệp, và chạy lệnh mà package khai trong harness.json.
import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { runTree } from './evidence-run.mjs';
import { matchAny } from './glob.mjs';
import { blockedHint, repoEnv } from './repo-env.mjs';
import { runShell } from './run.mjs';

const TIMEOUT_MS = 20 * 60 * 1000;
const TAIL_LINES = 12;
const ERROR_LINES = 5;
const ERROR_LINE = /\b(error|err!|failed)\b|✖|✗|×/i;
const LINE_WIDTH = 200;
const MIN_MASKED = 4;

/** Đường dẫn package viết gọn: "./apps/web/" thành "apps/web", gốc repo là ".". */
export const packageDir = (pkg) => path.posix.normalize(pkg.path.replaceAll('\\', '/')).replace(/(.)\/$/, '$1');

/** Package chứa tệp: lấy đường dẫn dài nhất, nên package ở gốc chỉ nhận phần còn lại. Không có thì null. */
export function packageOf(file, packages) {
  const inside = packages.filter((p) => packageDir(p) === '.' || file.startsWith(`${packageDir(p)}/`));
  return inside.sort((a, b) => packageDir(b).length - packageDir(a).length)[0] ?? null;
}

/** Vì sao không chạy được gì trong package này; null là dùng được. */
export function packageProblem(root, pkg, profile) {
  const dir = packageDir(pkg);
  if (path.posix.isAbsolute(dir) || /^[a-z]:/i.test(dir) || dir === '..' || dir.startsWith('../')) return 'nằm ngoài repo';
  const abs = path.join(root, dir);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return 'không có thư mục này';
  // Thiếu package.json thì npm leo lên thư mục cha và chạy nhầm lệnh của package khác.
  if (profile === 'typescript' && !fs.existsSync(path.join(abs, 'package.json'))) return 'thư mục này không có package.json';
  return null;
}

export const packageFile = (pkg) => path.posix.join(packageDir(pkg), 'package.json');

export const concurrentTestFiles = (ctx) => ctx.files().filter((f) => matchAny(f, ctx.config.concurrentTests));

/** Che mật khẩu trong địa chỉ kết nối, và mọi dạng của DATABASE_URL_TEST. */
export function maskSecrets(text, databaseUrl = process.env.DATABASE_URL_TEST) {
  let out = text;
  if (databaseUrl) {
    out = out.replaceAll(databaseUrl, '***');
    const password = /^[a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:(.+)@/i.exec(databaseUrl)?.[1];
    if (password) {
      let decoded = password;
      try { decoded = decodeURIComponent(password); } catch { /* mật khẩu có dấu % lẻ: giữ nguyên dạng thô */ }
      // Ngắn hơn thì trùng chữ thường, che sẽ xóa nát output mà không giấu thêm được gì.
      for (const p of [password, decoded]) if (p.length >= MIN_MASKED) out = out.replaceAll(p, '***');
    }
  }
  return out.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@');
}

/** Phần cuối output, kèm vài dòng lỗi đầu tiên: tsc và build in lỗi trước rồi mới in phần dài. */
export function outputExcerpt(text) {
  const lines = maskSecrets(stripVTControlCharacters(text)).split(/\r?\n/).filter((l) => l.trim());
  const early = lines.slice(0, -TAIL_LINES).filter((l) => ERROR_LINE.test(l)).slice(0, ERROR_LINES);
  return [...early, ...(early.length ? ['…'] : []), ...lines.slice(-TAIL_LINES)].map((l) => `    ${l.length > LINE_WIDTH ? `${l.slice(0, LINE_WIDTH)}…` : l}`);
}

/** Finding cho một lệnh của package; đạt thì null. outputs: các phần output, mỗi phần lấy đoạn cuối riêng. */
function commandFinding({ root, cwd, pkg, name, r, outputs, timeoutMs }) {
  if (r.code === 0 && !r.error && !r.timedOut) return null;
  const why = r.timedOut ? `chạy quá ${timeoutMs / 60000} phút` : r.error ? `không chạy được (${r.error.code})` : `mã ${r.code}`;
  return {
    file: packageFile(pkg),
    message: [`lệnh ${name} lỗi, ${why}: ${maskSecrets(pkg[name])}`, ...outputs.flatMap(outputExcerpt)].join('\n'),
    fix: `Chạy lại "${maskSecrets(pkg[name])}" trong ${packageDir(pkg) === '.' ? 'gốc repo' : packageDir(pkg)} và sửa code theo lỗi ở trên, không nới lệnh.${blockedHint(outputs.join(''), [root, cwd])}`,
  };
}

/**
 * Chạy pkg[name]. Đạt thì trả null, lỗi thì trả một finding kèm phần cuối output.
 * repoEnv bỏ cả các biến GIT_* do pre-commit đặt: để lại thì test nào tự gọi git sẽ ghi nhầm vào repo này.
 */
export function runPackageCommand(root, pkg, name) {
  const cwd = path.join(root, packageDir(pkg));
  const r = runShell(pkg[name], { cwd, env: repoEnv([root, cwd]), timeoutMs: TIMEOUT_MS });
  return commandFinding({ root, cwd, pkg, name, r, outputs: [r.stdout, r.stderr], timeoutMs: TIMEOUT_MS });
}

/** Như trên, trên cơ sở dữ liệu ở databaseUrl; quá giờ thì dừng cả tiến trình con, để không gì còn giữ cơ sở dữ liệu đó. */
export async function runPackageOnDatabase(root, pkg, name, databaseUrl, timeoutMs = TIMEOUT_MS) {
  const cwd = path.join(root, packageDir(pkg));
  const r = await runTree(pkg[name], { cwd, env: repoEnv([root, cwd], { test: databaseUrl }), timeoutMs });
  return commandFinding({ root, cwd, pkg, name, r, outputs: [r.output], timeoutMs });
}
