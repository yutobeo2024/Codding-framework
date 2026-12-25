// Dò bí mật bằng gitleaks có sẵn trên máy. Kết quả chỉ có tệp, dòng, loại; không bao giờ có giá trị.
// --staged: phần đang git add. fast: thư mục làm việc. full: thêm các commit từ mốc tới nay.
import { git } from '../lib/git.mjs';
import { runFile } from '../lib/run.mjs';
import { newSecretUrls } from '../lib/secret-url.mjs';

const LEAKS_FOUND = 10; // mã riêng, vì mặc định gitleaks dùng chung mã 1 cho "có bí mật" và "bị lỗi"
const INSTALL = 'cài: Windows "winget install Gitleaks.Gitleaks", macOS "brew install gitleaks", Linux tải ở github.com/gitleaks/gitleaks/releases';
const OWN_CONFIG = ['.gitleaks.toml', '.gitleaksignore'];

/** Chạy gitleaks, trả [{ file, line, endLine, type, commit }]. Không bao giờ trả giá trị. */
export function scan(root, args) {
  // --ignore-gitleaks-allow: ghi chú "gitleaks:allow" trong code không tự miễn được, phải qua exceptions.
  const r = runFile('gitleaks', [...args, '--redact', '--ignore-gitleaks-allow', '--no-banner', '--no-color',
    '--log-level', 'error', '--exit-code', String(LEAKS_FOUND), '--report-format', 'json', '--report-path', '-'], { cwd: root });
  // Khi git bên trong bị lỗi, gitleaks vẫn thoát 0 và báo "không có gì", nên phải xem cả stderr.
  if (![0, LEAKS_FOUND].includes(r.code) || r.stderr.trim()) {
    throw new Error(`gitleaks ${args[0]} lỗi (mã ${r.code}): ${r.stderr.trim().split('\n')[0].slice(0, 200)}`);
  }
  // Chỉ lấy đúng các trường an toàn, phần còn lại bỏ ngay tại đây.
  return JSON.parse(r.stdout).map((f) => ({
    file: f.File.replaceAll('\\', '/'), line: f.StartLine, endLine: f.EndLine, type: f.RuleID, commit: f.Commit,
  }));
}

/** Đoạn chứa bí mật đã có nguyên văn trong tệp ở mốc: có từ trước, không phải do thay đổi này. */
function isOld(ctx, leak, oldPathOf) {
  if (!ctx.base.sha) return false;
  if (!oldPathOf.has(leak.file)) return true;
  const before = oldPathOf.get(leak.file) && ctx.readBase(oldPathOf.get(leak.file));
  const block = (ctx.read(leak.file) ?? '').split(/\r?\n/).slice(leak.line - 1, leak.endLine).join('\n');
  return Boolean(before && block && before.replaceAll('\r\n', '\n').includes(block));
}

function scanWorkingTree(ctx) {
  const files = new Set(ctx.files()); // bỏ tệp bị .gitignore, ví dụ .env ở máy
  const oldPathOf = new Map(ctx.changes.map((c) => [c.path, c.status === 'A' ? null : c.oldPath ?? c.path]));
  const leaks = scan(ctx.root, ['dir', '.']).filter((l) => files.has(l.file));
  const fresh = leaks.filter((l) => !isOld(ctx, l, oldPathOf));
  return { fresh, old: leaks.filter((l) => !fresh.includes(l)) };
}

const toFinding = (l) => ({
  file: l.file,
  line: l.line,
  message: `nghi là bí mật, loại ${l.type}${l.commit ? `, đã nằm trong commit ${l.commit.slice(0, 8)}` : ''}`,
  fix: l.commit
    ? 'Coi như đã lộ: đổi khóa mới ở nơi cấp, rồi đưa giá trị vào biến môi trường. Xóa dòng trong commit sau không đủ.'
    : 'Gỡ khỏi tệp và đưa vào biến môi trường. Nếu là giá trị giả thì xin ngoại lệ trong harness.json.',
});

export default {
  id: 'secrets',
  title: 'Bí mật trong code',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (runFile('gitleaks', ['version']).missing) return { status: 'unchecked', reason: `máy chưa có gitleaks; ${INSTALL}` };

    const notes = ctx.changes.filter((c) => OWN_CONFIG.includes(c.path))
      .map((c) => ({ file: c.path, message: 'cấu hình dò bí mật bị đổi, có thể đã nới' }));
    let leaks;
    if (ctx.staged) leaks = scan(ctx.root, ['git', '--staged']);
    else {
      const hasCommit = ctx.mode === 'full' && git(ctx.root, ['rev-parse', '--verify', '--quiet', 'HEAD']).code === 0;
      const range = ctx.base.sha ? `${ctx.base.sha}..HEAD` : 'HEAD';
      const { fresh, old } = scanWorkingTree(ctx);
      leaks = [...(hasCommit ? scan(ctx.root, ['git', `--log-opts=${range}`]) : []), ...fresh];
      notes.push(...old.map((l) => ({ file: l.file, line: l.line, message: `nghi là bí mật có từ trước, loại ${l.type}; nếu là thật thì đổi khóa` })));
    }
    leaks.push(...newSecretUrls(ctx).map((l) => ({ ...l, type: 'mật khẩu trong địa chỉ kết nối' })));
    const unique =[...new Map(leaks.map((l) => [`${l.file}:${l.line}:${l.type}`, l]).reverse()).values()].reverse();
    return { status: unique.length ? 'fail' : 'ok', findings: unique.map(toFinding), notes };
  },
};
