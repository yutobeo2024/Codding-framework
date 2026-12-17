// Tính việc cần làm để cài hoặc gỡ git pre-commit. Không tự ghi đĩa: init cho xem trước rồi mới ghi.
// Trả mảng { path, action: 'create' | 'update' | 'delete', content, executable }, path tuyệt đối.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runFile } from '../core/lib/run.mjs';

const TEMPLATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'pre-commit.sh');
// Nhận cả khối bị trình soạn thảo đổi sang CRLF.
const BLOCK = /^# >>> harness >>>[\s\S]*?^# <<< harness <<<\r?\n?/m;
const SHEBANG = /^#!.*(?:\r?\n|$)/;

function gitPath(root, ...args) {
  const r = runFile('git', ['rev-parse', ...args], { cwd: root });
  if (r.code !== 0) throw new Error(`${root} không phải kho git nên không cài được pre-commit`);
  return path.resolve(root, r.stdout.trim());
}

const hooksDir = (root) => gitPath(root, '--git-path', 'hooks');

/** Đường dẫn thật, để tên ngắn kiểu Windows và liên kết không làm so sai. Phần chưa có trên đĩa giữ nguyên. */
function realPath(p) {
  if (fs.existsSync(p)) return fs.realpathSync.native(p);
  const parent = path.dirname(p);
  return parent === p ? p : path.join(realPath(parent), path.basename(p));
}

function isInside(dir, parent) {
  const rel = path.relative(realPath(parent), realPath(dir));
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Thư mục hook nằm ngoài kho này (core.hooksPath dùng chung cả máy) thì trả đường dẫn, không thì null.
 * Sửa tệp ở đó là đổi hook của mọi kho khác, nên bộ khung không bao giờ đụng vào.
 */
export function sharedHooksDir(root) {
  const dir = hooksDir(root);
  const common = gitPath(root, '--git-common-dir'); // với worktree, đây là .git của bản chính
  const own = [gitPath(root, '--show-toplevel'), common, ...(path.basename(common) === '.git' ? [path.dirname(common)] : [])];
  return own.some((p) => isInside(dir, p)) ? null : dir;
}

/** Các tệp pre-commit cần sửa. Thường là một; repo có husky thì phải đặt đúng chỗ husky đọc. */
function targets(root) {
  const dir = hooksDir(root);
  // husky từ bản 9 tự sinh .husky/_ và gọi tệp cùng tên ở .husky; sửa trong "_" sẽ bị ghi đè.
  if (!sharedHooksDir(root) && path.basename(dir) === '_' && path.basename(path.dirname(dir)) === '.husky') return [path.join(path.dirname(dir), 'pre-commit')];
  const list = sharedHooksDir(root) ? [] : [path.join(dir, 'pre-commit')];
  // Có .husky nhưng husky chưa kích hoạt (chưa npm install): sau này git sẽ chuyển sang đọc .husky.
  const husky = path.join(root, '.husky');
  if (fs.existsSync(husky) && path.resolve(dir) !== path.resolve(husky)) list.push(path.join(husky, 'pre-commit'));
  return list;
}

const readOrNull = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function withBlock(file, old, template) {
  const block = BLOCK.exec(template)[0];
  if (BLOCK.test(old)) return old.replace(BLOCK, () => block);
  const shebang = SHEBANG.exec(old)?.[0] ?? '';
  if (shebang && !/\b(?:sh|bash|dash|zsh|ksh)\b/.test(shebang)) {
    throw new Error(`${file} không phải shell script (${shebang.trim()}) nên không nối thêm được; hãy gọi "node harness/check.mjs --fast --staged" từ trong đó`);
  }
  // Đặt ngay đầu tệp: hook có sẵn thường kết bằng exit hoặc exec, nối ở cuối thì không bao giờ chạy.
  const head = shebang && !shebang.endsWith('\n') ? `${shebang}\n` : shebang;
  return head + block + old.slice(shebang.length);
}

export function gitHookOperations(root) {
  const template = fs.readFileSync(TEMPLATE, 'utf8').replace(/\r\n/g, '\n');
  return targets(root).flatMap((file) => {
    const old = readOrNull(file);
    const content = old === null ? template : withBlock(file, old, template);
    return content === old ? [] : [{ path: file, action: old === null ? 'create' : 'update', content, executable: true }];
  });
}

export function gitHookRemoval(root) {
  return targets(root).flatMap((file) => {
    const old = readOrNull(file);
    if (old === null || !BLOCK.test(old)) return [];
    const content = old.replace(BLOCK, '');
    if (!content.replace(SHEBANG, '').trim()) return [{ path: file, action: 'delete', content: null, executable: false }];
    return [{ path: file, action: 'update', content, executable: true }];
  });
}
