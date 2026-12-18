// Luật 6: migration đã có ở mốc thì không sửa. Tệp mục lục chỉ được thêm mục ở cuối.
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

function checkJournal(file, oldText, newText) {
  const before = readJournal(oldText);
  const after = readJournal(newText);
  if (!after) return { finding: { file, message: 'mục lục migration không đọc được hoặc không có entries[]', fix: FIX_JOURNAL } };
  if (!before) return { note: { file, message: 'bản ở mốc của mục lục không đọc được nên không so được, cần người xem' } };
  const i = before.entries.findIndex((e, at) => canonical(e) !== canonical(after.entries[at]));
  if (i >= 0) {
    const name = before.entries[i]?.tag ?? `số ${i + 1}`;
    return { finding: { file, message: `mục cũ "${name}" trong mục lục migration bị sửa, bớt hoặc chèn lên trước`, fix: FIX_JOURNAL } };
  }
  if (canonical(before.header) !== canonical(after.header)) return { note: { file, message: 'phần đầu của mục lục migration bị đổi, các mục cũ còn nguyên' } };
  return {};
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
        const { finding, note } = checkJournal(file, ctx.readBase(file) ?? '', ctx.read(file) ?? '');
        if (finding) findings.push(finding);
        if (note) notes.push(note);
      } else if (!sameText(ctx.readBase(file) ?? '', ctx.read(file) ?? '')) findings.push({ file, message: `${name} bị sửa`, fix });
    }
    return { status: findings.length ? 'fail' : 'ok', findings, notes };
  },
};
