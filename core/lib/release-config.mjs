// Tệp máy của phần sao lưu: mỗi máy một tệp, để ngoài repo, chỉ chứa đường dẫn tới tệp bí mật. Lời lỗi không bao giờ
// kèm giá trị: người khai nhầm hay dán thẳng mật khẩu vào đây.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Việc → các trường phải có. Mảng con: có một trong các trường đó là đủ. */
const NEEDS = {
  backup: ['databaseUrlFile', 'repositoryUrlFile', 'passwordFile'],
  'restore-drill': [['repositoryUrlFile', 'repositoryPath'], 'passwordFile'],
  restore: ['databaseUrlFile', ['repositoryUrlFile', 'repositoryPath'], 'passwordFile'],
  prune: ['repositoryPath', 'passwordFile', 'status'],
  watch: ['status'],
};
export const TASKS = Object.keys(NEEDS);

const SECRET_FILES = ['databaseUrlFile', 'repositoryUrlFile', 'passwordFile'];
const FOLDERS = ['filesRoot', 'workDir'];
const FIELDS = ['project', 'repositoryPath', 'status', 'postgresImage', 'shrinkAcceptedAt', ...SECRET_FILES, ...FOLDERS];
const isText = (v) => typeof v === 'string' && v.trim() !== '';
/** Tên ổ đĩa ảo của Docker: không có dấu gạch chéo nào. */
const isVolume = (v) => /^[A-Za-z0-9][\w.-]+$/.test(v);

/** Địa chỉ web không kèm tên đăng nhập, mật khẩu hay khóa ở phần tham số. */
function isPlainWeb(text) {
  try { const u = new URL(text); return u.protocol === 'https:' && !u.username && !u.password && !u.search; } catch { return false; }
}

function secretFileProblem(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return 'không có tệp này'; }
  if (!stat.isFile()) return 'không phải là một tệp';
  // Windows không có bit quyền; ở đó quyền theo thư mục của tài khoản.
  if (process.platform !== 'win32' && stat.mode & 0o077) return 'người khác trên máy đọc được; chạy chmod 600 cho tệp này';
  return null;
}

/** Trả { machine, errors }. machine đã đổi mọi đường dẫn thành tuyệt đối; errors rỗng mới được dùng. */
export function readMachine(file, task, root) {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    return { machine: null, errors: [e.code === 'ENOENT' ? 'tệp máy: không có tệp ở đường dẫn đã đưa' : 'tệp máy: không đọc được, phải là JSON hợp lệ'] };
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { machine: null, errors: ['tệp máy: phải là một đối tượng'] };
  const errors = [];
  const bad = (field, why) => errors.push(`tệp máy, ${field}: ${why}`);
  for (const key of Object.keys(raw)) {
    if (!FIELDS.includes(key)) bad(key, 'trường lạ, có thể gõ nhầm; tệp này không chứa bí mật, chỉ chứa đường dẫn');
    else if (!isText(raw[key])) bad(key, 'phải là chữ, không để trống');
  }
  if (errors.length) return { machine: null, errors };

  for (const need of ['project', ...NEEDS[task]]) {
    if (![need].flat().some((f) => raw[f])) bad([need].flat().join(' hoặc '), `thiếu, việc ${task} cần`);
  }
  if (raw.project && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(raw.project)) bad('project', 'chỉ gồm chữ thường không dấu, số và gạch nối, ví dụ "cua-hang"');
  if (raw.postgresImage && !/^[\w./:-]+@sha256:[0-9a-f]{64}$/.test(raw.postgresImage)) bad('postgresImage', 'phải ghim kèm @sha256:<mã>');
  const accepted = raw.shrinkAcceptedAt;
  // Giờ ở tương lai sẽ tắt hẳn phép so tụt dữ liệu, kể cả cho những lần tụt chưa xảy ra.
  if (accepted && !(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(accepted) && Date.parse(accepted) <= Date.now())) bad('shrinkAcceptedAt', 'phải là một giờ đã qua, chép đúng giờ mà prune in ra');
  const isWeb = /^[a-z][a-z0-9+.-]+:\/\//i.test(raw.status ?? '');
  if (isWeb && (task !== 'watch' || !isPlainWeb(raw.status))) bad('status', 'chỉ watch dùng được địa chỉ web, phải là https:// và không kèm mật khẩu hay tham số');

  const base = path.dirname(path.resolve(file));
  const abs = (p) => path.resolve(base, p);
  const machine = { ...raw, file: path.resolve(file), filesRoot: root, workDir: os.tmpdir() };
  for (const f of [...SECRET_FILES, ...FOLDERS]) if (raw[f]) machine[f] = abs(raw[f]);
  if (raw.status && !isWeb) machine.status = abs(raw.status);
  // Chỉ là một tên mà cạnh tệp máy có thư mục đó thì hiểu là thư mục; không thì Docker sẽ lẳng lặng tạo một ổ đĩa ảo rỗng.
  if (raw.repositoryPath && (!isVolume(raw.repositoryPath) || fs.existsSync(abs(raw.repositoryPath)))) machine.repositoryPath = abs(raw.repositoryPath);
  for (const f of SECRET_FILES.filter((x) => machine[x] && NEEDS[task].flat().includes(x))) {
    const problem = secretFileProblem(machine[f]);
    if (problem) bad(f, problem);
  }
  return errors.length ? { machine: null, errors } : { machine, errors };
}
