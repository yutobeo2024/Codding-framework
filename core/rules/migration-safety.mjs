// Phần tĩnh của "migration có đường lùi": đọc tệp SQL mới thêm, lệnh nào có thể mất dữ liệu, hỏng trên bảng đã có dòng
// hay làm bản code đang chạy hỏng thì phải được chủ dự án duyệt. Chỉ cho qua lệnh biết chắc là chỉ thêm; lệnh lạ thì
// nói ra là lạ. Duyệt bằng ngoại lệ ghi mã băm của tệp, nên sửa tệp là phải duyệt lại.
import { createHash } from 'node:crypto';

import { matchAny } from '../lib/glob.mjs';
import { hasWords, reader, splitCommas, sqlStatements } from '../lib/sql.mjs';

/** Mã băm của một tệp SQL, không phụ thuộc kiểu xuống dòng. */
export const sqlHash = (text) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');

const SAFE_SETTINGS = ['lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout'];

/** Tên bảng và chỉ mục được tạo trong một danh sách lệnh, kể cả tên đặt lại bằng RENAME TO. */
function createdNames(statements) {
  const tables = new Set();
  const indexes = new Set();
  for (const { tokens } of statements) {
    const r = reader(tokens);
    if (r.take('create')) {
      r.take('unlogged');
      r.take('unique');
      const into = r.take('table') ? tables : r.take('index') ? indexes : null;
      if (!into) continue;
      r.take('concurrently');
      r.take('if not exists');
      into.add(r.name());
    } else if (r.take('alter table')) {
      r.take('if exists');
      r.take('only');
      r.name();
      if (r.take('rename to')) tables.add(r.name());
    }
  }
  return { tables, indexes };
}

/** Một phần của ALTER TABLE trên bảng đã có. Trả lý do phải duyệt, hoặc null. */
function alterProblem(tokens, table) {
  const r = reader(tokens);
  const on = `bảng đã có "${table}"`;
  if (r.take('rename')) return `đổi tên trên ${on}: bản code đang chạy vẫn gọi tên cũ`;
  if (r.take('drop constraint')) return `gỡ ràng buộc trên ${on}`;
  if (r.take('drop')) return `xóa cột của ${on}: mất dữ liệu, và bản code đang chạy còn đọc cột đó`;
  if (r.take('alter')) {
    r.take('column');
    const column = r.name();
    if (r.take('set default')) return null;
    if (r.take('set not null')) return `bắt buộc phải có cột "${column}" trên ${on}: dòng cũ đang trống thì hỏng`;
    if (r.take('type') || r.take('set data type')) return `đổi kiểu cột "${column}" của ${on}`;
    if (r.take('drop not null') || r.take('drop default')) return `gỡ ràng buộc của cột "${column}" trên ${on}`;
    return `đổi cột "${column}" của ${on} theo cách máy chưa biết`;
  }
  if (!r.take('add')) return `sửa ${on} theo cách máy chưa biết`;
  const rest = r.rest();
  if (['constraint', 'unique', 'primary key', 'foreign key', 'check', 'exclude'].some((w) => reader(rest).take(w))) return `thêm ràng buộc trên ${on}: dòng cũ vi phạm thì hỏng`;
  r.take('column');
  r.take('if not exists');
  const column = r.name();
  const body = r.rest();
  if (['unique', 'primary key', 'check', 'references', 'generated'].some((w) => hasWords(body, w))) return `thêm cột "${column}" kèm ràng buộc trên ${on}`;
  if (hasWords(body, 'not null') && !hasWords(body, 'default')) return `thêm cột bắt buộc "${column}" không có mặc định vào ${on}: dòng cũ không có giá trị`;
  return null;
}

/** Lý do một lệnh phải được duyệt; null là chỉ thêm. isNew: bảng không có ở mốc mà được tạo trong thay đổi này. */
function problemOf(tokens, isNew, newIndexes) {
  const r = reader(tokens);
  const shown = tokens.slice(0, 3).filter((t) => t.kind === 'word').map((t) => t.value.toUpperCase()).join(' ');
  if (r.take('create')) {
    if (hasWords(tokens, 'or replace')) return `${shown}: thay thứ đang có`;
    const unique = r.take('unique');
    if (r.take('index')) {
      r.take('concurrently');
      r.take('if not exists');
      if (!r.take('on')) { r.name(); r.take('on'); }
      r.take('only');
      const table = r.name();
      return unique && !isNew(table) ? `thêm chỉ mục duy nhất trên bảng đã có "${table}": dòng cũ trùng nhau thì hỏng` : null;
    }
    if (['table', 'unlogged table', 'type', 'sequence', 'view', 'schema', 'extension'].some((w) => r.take(w))) return null;
    return `${shown}: máy không biết chắc lệnh này chỉ thêm`;
  }
  if (r.take('alter table')) {
    r.take('if exists');
    r.take('only');
    const table = r.name();
    r.punct('*');
    if (isNew(table)) return null;
    return splitCommas(r.rest()).map((part) => alterProblem(part, table)).filter(Boolean).join('; ') || null;
  }
  if (r.take('alter type')) { r.name(); return r.take('add value') ? null : `${shown}: đổi kiểu dữ liệu đang dùng`; }
  if (r.take('drop table')) {
    r.take('if exists');
    const old = splitCommas(r.rest()).map((part) => reader(part).name()).filter((t) => !isNew(t));
    return old.length ? `xóa bảng đã có ${old.map((t) => `"${t}"`).join(', ')}: mất dữ liệu` : null;
  }
  if (r.take('drop index')) {
    r.take('concurrently');
    r.take('if exists');
    const old = splitCommas(r.rest()).map((part) => reader(part).name()).filter((n) => !newIndexes.has(n));
    return old.length ? `xóa chỉ mục đã có ${old.map((n) => `"${n}"`).join(', ')}: nếu là chỉ mục duy nhất thì mất ràng buộc` : null;
  }
  if (r.take('truncate')) return 'TRUNCATE: xóa hết dòng';
  if (r.take('update')) return 'UPDATE: sửa dữ liệu đang có, không tự lùi được';
  if (r.take('delete')) return 'DELETE: xóa dữ liệu đang có, không tự lùi được';
  if (r.take('insert into')) return hasWords(tokens, 'do update') ? 'INSERT … DO UPDATE: có thể sửa dữ liệu đang có' : null;
  if (r.take('comment on')) return null;
  if (r.take('set')) { r.take('local'); return SAFE_SETTINGS.includes(r.name()) ? null : `${shown}: đổi cách hiểu các lệnh sau nó`; }
  if (r.take('do')) return 'khối DO: máy không đọc được bên trong';
  return `${shown || 'lệnh lạ'}: máy không biết chắc lệnh này chỉ thêm`;
}

/** Tệp SQL mới của thay đổi này. Repo chưa có mốc thì chưa có dữ liệu cũ nào để mất, nên không tính tệp nào. */
export function addedMigrations(ctx) {
  const patterns = ctx.config.migrations.map((m) => m.files);
  return ctx.base.sha ? ctx.changes.filter((c) => ['A', 'R'].includes(c.status) && matchAny(c.path, patterns)).map((c) => c.path) : [];
}

/**
 * Xét từng lệnh của các tệp mới. files: [{ file, text }]; before: nội dung các migration đã có trước đó.
 * Trả [{ file, sha256, risks: [{ line, why, tokens }] }].
 */
export function reviewMigrations(files, before) {
  const now = files.map(({ file, text }) => ({ file, sha256: sqlHash(text), statements: sqlStatements(text) }));
  const old = createdNames(before.flatMap(sqlStatements));
  const created = createdNames(now.flatMap((f) => f.statements));
  const isNew = (table) => created.tables.has(table) && !old.tables.has(table);
  const newIndexes = new Set([...created.indexes].filter((n) => !old.indexes.has(n)));
  return now.map(({ file, sha256, statements }) => ({
    file, sha256, risks: statements.map(({ line, tokens }) => ({ line, tokens, why: problemOf(tokens, isNew, newIndexes) })).filter((r) => r.why),
  }));
}

export default {
  id: 'migration-safety',
  title: 'Migration không làm mất dữ liệu',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { heavy, migrations } = ctx.config;
    if (!heavy) return { status: 'not-applicable', reason: 'harness.json không khai heavy' };
    if (!migrations.length) return { status: 'not-applicable', reason: 'harness.json không khai migrations' };
    const added = addedMigrations(ctx);
    if (!added.length) return { status: 'ok', reason: 'không có migration mới' };
    const before = ctx.baseFiles().filter((p) => matchAny(p, migrations.map((m) => m.files))).map((p) => ctx.readBase(p) ?? '');
    const findings = reviewMigrations(added.map((file) => ({ file, text: ctx.read(file) ?? '' })), before).flatMap(({ file, sha256, risks }) => risks.map(({ line, why }) => ({
      file, line, sha256, message: why,
      fix: `Lần này chỉ thêm cái mới, để lần phát hành sau mới xóa cái cũ. Vẫn cần làm thì chủ dự án duyệt bằng một ngoại lệ trong harness.json: rule "migration-safety", file "${file}", sha256 "${sha256}".`,
    })));
    return { status: findings.length ? 'fail' : 'ok', reason: `${added.length} migration mới`, findings };
  },
};
