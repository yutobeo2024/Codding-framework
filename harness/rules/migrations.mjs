// Luật 6: migration đã có ở mốc thì không sửa. Tệp mục lục chỉ được thêm mục ở cuối, với thời điểm sau mọi mục cũ.
import { matchAny } from '../lib/glob.mjs';

const FIX_SQL = 'Trả tệp về như ở mốc rồi tạo một migration mới cho phần thay đổi.';
const FIX_JOURNAL = 'Trả các mục cũ về như ở mốc, chỉ để công cụ tạo migration thêm mục mới ở cuối.';

const sameText = (a, b) => a.replaceAll('\r\n', '\n') === b.replaceAll('\r\n', '\n');

/** JSON với khóa đã xếp thứ tự, để đổi thứ tự trường không bị tính là sửa. */
const canonical = (value) => JSON.stringify(value, (_, v) => (
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v
));

function readJournal(text) {
  try {
    const { entries, ...header } = JSON.parse(text);
    return Array.isArray(entries) ? { entries, header } : null;
  } catch { return null; }
}

/**
 * Thời điểm của các mục mới. Bản nâng cấp chỉ chạy mục có thời điểm sau mục mới nhất nó đã chạy, nên mục mới mà không
 * sau mọi mục cũ thì bị bỏ qua, không báo gì. Các mục cùng mới thì chạy chung một lượt, nên lộn thứ tự chỉ nêu ra.
 */
function checkTimes(file, before, added) {
  const timed = (entries) => entries.filter((e) => Number.isFinite(e?.when));
  const latest = timed(before).reduce((a, b) => (a && a.when >= b.when ? a : b), null);
  const late = latest ? timed(added).filter((e) => e.when <= latest.when) : [];
  // Mục cũ ghi giờ ở tương lai (đồng hồ máy sai): tạo lại lúc này vẫn ra thời điểm trước nó, nên phải ghi tay.
  const ahead = latest?.when > Date.now();
  const findings = late.map((e, i) => ({
    file,
    message: `migration mới "${e.tag}" ghi thời điểm ${e.when}, không sau "${latest.tag}" (${latest.when}${ahead ? ', còn ở tương lai' : ''}): cơ sở dữ liệu đã chạy mục đó sẽ bỏ qua nó mà không báo gì`,
    fix: ahead
      ? `Tạo lại không hết lỗi, vì "${latest.tag}" ghi thời điểm ở tương lai. Sửa tay trường when của mục mới "${e.tag}" trong mục lục thành ${latest.when + i + 1}. Không sửa mục "${latest.tag}": có nơi đã chạy nó rồi.`
      : 'Hay gặp khi gộp hai nhánh cùng thêm migration. Xóa migration mới cùng mục của nó rồi tạo lại để nó đứng sau.',
  }));
  const fine = timed(added).filter((e) => !late.includes(e));
  const notes = fine.slice(1).flatMap((e, i) => (e.when > fine[i].when ? [] : [{ file, message: `migration mới "${e.tag}" ghi thời điểm không sau "${fine[i].tag}": máy nào đã chạy riêng mục trước sẽ bỏ qua nó` }]));
  return { findings, notes };
}

function checkJournal(file, oldText, newText) {
  const before = readJournal(oldText);
  const after = readJournal(newText);
  if (!after) return { findings: [{ file, message: 'mục lục migration không đọc được hoặc không có entries[]', fix: FIX_JOURNAL }] };
  if (!before) return { notes: [{ file, message: 'bản ở mốc của mục lục không đọc được nên không so được, cần người xem' }] };
  const i = before.entries.findIndex((e, at) => canonical(e) !== canonical(after.entries[at]));
  if (i >= 0) {
    const name = before.entries[i]?.tag ?? `số ${i + 1}`;
    return { findings: [{ file, message: `mục cũ "${name}" trong mục lục migration bị sửa, bớt hoặc chèn lên trước`, fix: FIX_JOURNAL }] };
  }
  const times = checkTimes(file, before.entries, after.entries.slice(before.entries.length));
  if (canonical(before.header) !== canonical(after.header)) times.notes.push({ file, message: 'phần đầu của mục lục migration bị đổi, các mục cũ còn nguyên' });
  return times;
}

export default {
  id: 'migrations',
  title: 'Migration đã có thì không sửa',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { migrations } = ctx.config;
    if (!migrations.length) return { status: 'not-applicable', reason: 'harness.json không khai migrations' };
    const sql = migrations.map((m) => m.files);
    const journals = migrations.map((m) => m.journal).filter(Boolean);
    const findings = [];
    const notes = [];
    for (const c of ctx.changes) {
      if (c.status === 'A') continue;
      const file = c.oldPath ?? c.path;
      const isJournal = matchAny(file, journals);
      if (!isJournal && !matchAny(file, sql)) continue;
      const fix = isJournal ? FIX_JOURNAL : FIX_SQL;
      const name = isJournal ? 'mục lục migration' : 'migration đã có';
      if (c.status === 'D') findings.push({ file, message: `${name} bị xóa`, fix });
      else if (c.status === 'R') findings.push({ file, message: `${name} bị đổi tên thành ${c.path}`, fix });
      else if (isJournal) {
        const found = checkJournal(file, ctx.readBase(file) ?? '', ctx.read(file) ?? '');
        findings.push(...found.findings ?? []);
        notes.push(...found.notes ?? []);
      } else if (!sameText(ctx.readBase(file) ?? '', ctx.read(file) ?? '')) findings.push({ file, message: `${name} bị sửa`, fix });
    }
    return { status: findings.length ? 'fail' : 'ok', findings, notes };
  },
};
