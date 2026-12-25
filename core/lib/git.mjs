// Mọi thứ hỏi git: mốc so sánh, danh sách tệp đổi (có dò đổi tên), nội dung tệp ở một mốc.
// Đường dẫn trả về luôn dùng "/" và tính từ gốc repo.
import fs from 'node:fs';
import path from 'node:path';

import { runFile } from './run.mjs';

export class BaselineError extends Error {
  constructor(message, fix) {
    super(message);
    this.name = 'BaselineError';
    this.fix = fix;
  }
}

export function git(root, args, opts = {}) {
  return runFile('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, ...opts });
}

function revParse(root, ref) {
  const r = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return r.code === 0 ? r.stdout.trim() : null;
}

function isShallow(root) {
  return git(root, ['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true';
}

/** Tên nhánh đang đứng; null khi đứng ở một commit rời, như bản gộp thử của PR trên CI. */
export function currentBranch(root) {
  const r = git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return r.code === 0 ? r.stdout.trim() : null;
}

const SHALLOW_FIX = 'Tải đủ lịch sử: thêm "fetch-depth: 0" cho actions/checkout, hoặc chạy "git fetch --unshallow".';

function mergeBase(root, mainRef) {
  const r = git(root, ['merge-base', mainRef, 'HEAD']);
  if (r.code === 0 && r.stdout.trim()) return r.stdout.trim();
  throw new BaselineError(
    `Không tìm được điểm rẽ khỏi ${mainRef}.`,
    isShallow(root) ? SHALLOW_FIX : `Nhánh này không chung lịch sử với ${mainRef}; kiểm lại mainBranches trong harness.json.`,
  );
}

/**
 * Tìm mốc so sánh. Trả { sha, kind }; sha = null khi repo chưa có gì để so (kind 'initial').
 * Không tính được thì ném BaselineError, không bao giờ đoán.
 * explicit: commit do CI đưa vào (github.event.before). Chuỗi toàn số 0 coi như không có.
 * fast (pre-commit): trên nhánh dùng cùng mốc với CI, để migration vừa tạo trên chính nhánh này còn sửa
 * được. Không tính được điểm rẽ thì lùi về HEAD và nói rõ qua kind 'head-fallback'; CI giữ phần còn lại.
 */
export function resolveBase(root, { mode, mainBranches, explicit = null }) {
  const head = revParse(root, 'HEAD');
  if (!head) return { sha: null, kind: 'initial' };
  if (mode === 'fast') {
    if (currentBranch(root) === mainBranches[0]) return { sha: head, kind: 'head' };
    try { return resolveBase(root, { mode: 'full', mainBranches }); } catch (e) {
      if (!(e instanceof BaselineError)) throw e;
      return { sha: head, kind: 'head-fallback' };
    }
  }

  if (explicit && !/^0+$/.test(explicit)) {
    const sha = revParse(root, explicit);
    if (!sha) {
      throw new BaselineError(`Không có commit mốc ${explicit} trong bản tải này.`, SHALLOW_FIX);
    }
    return { sha, kind: 'explicit' };
  }

  const main = mainBranches[0];
  const remoteRef = `origin/${main}`;
  const remoteSha = revParse(root, remoteRef);

  if (currentBranch(root) === main) {
    if (remoteSha) {
      const base = mergeBase(root, remoteRef);
      if (base !== head) return { sha: base, kind: 'unpushed' };
    }
    const parent = revParse(root, 'HEAD~1');
    if (parent) return { sha: parent, kind: 'parent' };
    if (isShallow(root)) throw new BaselineError('Bản tải nông, không thấy commit trước đó.', SHALLOW_FIX);
    return { sha: null, kind: 'initial' };
  }

  const mainRef = remoteSha ? remoteRef : revParse(root, main) ? main : null;
  if (!mainRef) {
    throw new BaselineError(
      `Không thấy nhánh chính "${main}" để so.`,
      isShallow(root) ? SHALLOW_FIX : 'Kiểm lại mainBranches trong harness.json, hoặc tải nhánh chính về.',
    );
  }
  return { sha: mergeBase(root, mainRef), kind: 'merge-base' };
}

function mustRun(root, args) {
  const r = git(root, args);
  if (r.code !== 0) throw new Error(`git ${args[0]} lỗi: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout;
}

const splitZ = (s) => s.split('\0').filter(Boolean);

function parseNameStatus(out) {
  const parts = splitZ(out);
  const changes = [];
  for (let i = 0; i < parts.length;) {
    const code = parts[i++];
    const status = code[0];
    if (status === 'R' || status === 'C') {
      const oldPath = parts[i++];
      const path = parts[i++];
      changes.push(status === 'R' ? { status: 'R', path, oldPath } : { status: 'A', path, oldPath: null });
    } else {
      changes.push({ status: status === 'T' ? 'M' : status, path: parts[i++], oldPath: null });
    }
  }
  return changes;
}

/**
 * Tệp đổi so với mốc: [{ status: 'A'|'M'|'D'|'R', path, oldPath }].
 * So toàn repo, dò đổi tên một lần; người gọi tự lọc (lọc trước thì git mất dấu đổi tên).
 * staged: so bản đã git add. Không thì so thư mục làm việc, gồm cả tệp chưa theo dõi.
 */
export function listChanges(root, base, staged) {
  if (!base.sha) return listFiles(root, staged).map((path) => ({ status: 'A', path, oldPath: null }));
  const args = ['diff', '--name-status', '-z', '-M', '-l5000'];
  if (staged) args.push('--cached');
  const changes = parseNameStatus(mustRun(root, [...args, base.sha]));
  if (!staged) {
    for (const path of splitZ(mustRun(root, ['ls-files', '--others', '--exclude-standard', '-z']))) {
      changes.push({ status: 'A', path, oldPath: null });
    }
  }
  return changes;
}

/** Mọi tệp đang có. staged: trong index. Không thì thêm tệp chưa theo dõi, bỏ tệp đã xóa ngoài đĩa. */
export function listFiles(root, staged = false) {
  const tracked = splitZ(mustRun(root, ['ls-files', '--cached', '-z']));
  if (staged) return tracked;
  const deleted = new Set(splitZ(mustRun(root, ['ls-files', '--deleted', '-z'])));
  const others = splitZ(mustRun(root, ['ls-files', '--others', '--exclude-standard', '-z']));
  return [...new Set([...tracked.filter((p) => !deleted.has(p)), ...others])];
}

/** Mọi tệp ở mốc. Mốc rỗng thì không có tệp nào. */
export function listFilesAt(root, sha) {
  return sha ? splitZ(mustRun(root, ['ls-tree', '-r', '--name-only', '-z', sha])) : [];
}

/** Bản code đang xét, để in lên trang: { commit, dirty }. dirty là số tệp sửa dở, không kể các tệp trong except. */
export function codeVersion(root, except = []) {
  const head = git(root, ['rev-parse', '--short', 'HEAD']);
  const changed = git(root, ['status', '--porcelain', '--untracked-files=all']).stdout.split('\n').filter((l) => l && !except.includes(l.slice(3)));
  return { commit: head.code === 0 ? head.stdout.trim() : null, dirty: changed.length };
}

/**
 * Thứ git kể như một tệp mà thật ra là thư mục: chữ cho biết nó đang ở bản nào, null khi không phải.
 * Kho con (submodule) thì lấy mã commit, đang sửa dở thì thêm phần sửa dở; bản tải không kèm kho con thì lấy mã trong index,
 * nên sạch là như nhau ở mọi máy. Liên kết tới thư mục thì lấy nơi nó trỏ tới.
 */
export function folderVersion(root, file) {
  const abs = path.join(root, file);
  let stat;
  // ENOTDIR: thư mục cha nay là một tệp. Trên Linux throwIfNoEntry không bao trường hợp này.
  try { stat = fs.lstatSync(abs); } catch (e) { if (['ENOENT', 'ENOTDIR'].includes(e.code)) return null; throw e; }
  if (stat.isSymbolicLink()) return `liên kết ${fs.readlinkSync(abs)}`;
  if (!stat.isDirectory()) return null;
  // Không có .git thì không hỏi git ở trong đó: nó sẽ trả lời thay cho kho ngoài.
  if (!fs.existsSync(path.join(abs, '.git'))) {
    const entry = splitZ(mustRun(root, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', file])).find((l) => l.startsWith('160000 ') && l.endsWith(`\t${file}`));
    return entry ? `kho con ${entry.split(' ')[1]}` : null;
  }
  const head = revParse(abs, 'HEAD');
  const status = mustRun(abs, ['status', '--porcelain', '--untracked-files=all']);
  return `kho con ${head}${status ? `\n${status}${head ? mustRun(abs, ['diff', 'HEAD']) : ''}` : ''}`;
}

/** Nội dung tệp ở một commit,hoặc trong index khi ref = ''. Không có thì trả null. */
export function showFile(root, ref, path) {
  const r = git(root, ['show', `${ref}:${path}`]);
  return r.code === 0 ? r.stdout : null;
}
