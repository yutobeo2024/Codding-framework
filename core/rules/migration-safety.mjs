// Phần tĩnh của "migration có đường lùi": đọc tệp SQL mới thêm, lệnh nào có thể mất dữ liệu, hỏng trên bảng đã có dòng
// hay làm bản code đang chạy hỏng thì phải được chủ dự án duyệt. Chỉ cho qua lệnh biết chắc là chỉ thêm; lệnh lạ thì
// nói ra là lạ. Duyệt bằng ngoại lệ ghi mã băm của tệp, nên sửa tệp là phải duyệt lại.
import { createHash } from 'node:crypto';

import { matchAny } from '../lib/glob.mjs';
import { unknownCall } from '../lib/sql-calls.mjs';
import { droppedNames, schemaTracker, takeTable } from '../lib/sql-schema.mjs';
import { hasWords, reader, splitCommas, sqlStatements } from '../lib/sql.mjs';

/** Mã băm của một tệp SQL, không phụ thuộc kiểu xuống dòng. */
export const sqlHash = (text) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');

const SAFE_SETTINGS = ['lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout'];

const quoted = (names) => names.map((n) => `"${n}"`).join(', ');

/** Bảng mà CREATE TRIGGER hay CREATE POLICY gắn vào: tên sau chữ ON đầu tiên. */
function tableAfterOn(tokens) {
  const i = tokens.findIndex((t) => t.kind === 'word' && t.value === 'on');
  return i < 0 ? null : reader(tokens.slice(i + 1)).name();
}

/** Một phần của ALTER TABLE trên bảng đã có. Trả lý do phải duyệt, hoặc null. */
function alterProblem(tokens, table, schema) {
  const r = reader(tokens);
  const on = `bảng đã có "${table}"`;
  if (r.take('rename')) return `đổi tên trên ${on}: bản code đang chạy vẫn gọi tên cũ`;
  if (r.take('drop constraint')) return `gỡ ràng buộc trên ${on}`;
  if (r.take('drop')) return `xóa cột của ${on}: mất dữ liệu, và bản code đang chạy còn đọc cột đó`;
  if (r.take('alter')) {
    r.take('column');
    const column = r.name();
    if (r.take('set default null')) {
      return schema.isNullable(table, column) ? null : `gỡ mặc định của cột "${column}" trên ${on}: cột bắt buộc thì bản code đang chạy không ghi được dòng mới`;
    }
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
  // Thêm cột có mặc định thì hàm trong mặc định chạy ngay, một lần cho mỗi dòng cũ.
  const at = body.findIndex((t) => t.kind === 'word' && t.value === 'default');
  return at < 0 ? null : callProblem(body.slice(at + 1), `thêm cột "${column}" vào ${on}`);
}

/** Lệnh chỉ ghi vào chỗ mới, nhưng hàm nó gọi thì có thể đụng dữ liệu đang có. */
function callProblem(rest, shown) {
  const name = unknownCall(rest);
  return name ? `${shown}: gọi hàm "${name}" mà máy không biết nó làm gì, có thể sửa hay xóa dữ liệu đang có` : null;
}

/** CREATE TABLE … AS và CREATE MATERIALIZED VIEW … AS chạy câu truy vấn ngay lúc tạo. Không có AS ở ngoài mọi ngoặc thì chỉ là khai báo. */
function queryProblem(rest, shown) {
  let depth = 0;
  const at = rest.findIndex((t) => {
    if (t.kind === 'other') depth += { '(': 1, ')': -1 }[t.value] ?? 0;
    return !depth && t.kind === 'word' && t.value === 'as';
  });
  if (at < 0) return null;
  const query = rest.slice(at + 1);
  // "for update", "for no key update" chỉ khóa dòng.
  const writes = (t, i) => t.kind === 'word' && ['insert', 'update', 'delete', 'merge'].includes(t.value) && !['for', 'key'].includes(query[i - 1]?.value);
  if (query.some(writes)) return `${shown} … AS: câu truy vấn bên trong sửa hay xóa dòng của bảng khác`;
  return callProblem(query, shown);
}

/** Lý do một lệnh phải được duyệt; null là chỉ thêm. schema: bảng nào vừa tạo trong thay đổi này, tính tới ngay trước lệnh đó. */
function problemOf(tokens, schema) {
  const { isNew } = schema;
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
    if (takeTable(r) || r.take('materialized view')) return queryProblem(r.rest(), shown);
    if (['type', 'sequence', 'view','schema', 'extension', 'policy'].some((w) => r.take(w))) return null;
    if (r.take('trigger') || r.take('constraint trigger')) {
      const table = tableAfterOn(tokens);
      return isNew(table) ? null : `CREATE TRIGGER trên bảng đã có "${table}": bản code đang chạy ghi vào bảng này cũng bị nó sửa hay chặn`;
    }
    return `${shown}: máy không biết chắc lệnh này chỉ thêm`;
  }
  if (r.take('alter table')) {
    r.take('if exists');
    r.take('only');
    const table = r.name();
    r.punct('*');
    if (isNew(table)) {
      // Dòng của bảng cũ từ đây thuộc về bảng mới: xóa ở bảng mới là xóa chúng.
      const part = r.take('attach partition') ? r.name() : null;
      return part && !isNew(part) ? `gắn bảng đã có "${part}" vào "${table}": từ đó xóa hay sửa ở "${table}" là đụng dữ liệu cũ` : null;
    }
    return splitCommas(r.rest()).map((part) => alterProblem(part, table, schema)).filter(Boolean).join('; ') || null;
  }
  if (r.take('alter type')) { r.name(); return r.take('add value') ? null : `${shown}: đổi kiểu dữ liệu đang dùng`; }
  const tables = droppedNames(tokens)?.filter((t) => !isNew(t));
  if (tables) return tables.length ? `xóa bảng đã có ${quoted(tables)}: mất dữ liệu` : null;
  const indexes = droppedNames(tokens, 'index')?.filter((n) => !schema.isNewIndex(n));
  if (indexes) return indexes.length ? `xóa chỉ mục đã có ${quoted(indexes)}: nếu là chỉ mục duy nhất thì mất ràng buộc` : null;
  if (r.take('truncate')) {
    r.take('table');
    // CASCADE xóa luôn dòng của mọi bảng trỏ tới, mà bảng đó có thể là bảng cũ.
    const known = splitCommas(r.rest()).every((part) => { const p = reader(part); p.take('only'); return isNew(p.name()); });
    return known && !hasWords(tokens, 'cascade') ? null : 'TRUNCATE: xóa hết dòng';
  }
  for (const [words, why] of [['update', 'UPDATE: sửa dữ liệu đang có, không tự lùi được'], ['delete from', 'DELETE: xóa dữ liệu đang có, không tự lùi được']]) {
    if (r.take(words)) { r.take('only'); return isNew(r.name()) ? callProblem(r.rest(), shown) : why; }
  }
  if (r.take('insert into')) {
    if (!isNew(r.name()) && hasWords(tokens, 'do update')) return 'INSERT … DO UPDATE: có thể sửa dữ liệu đang có';
    return callProblem(r.rest(), shown);
  }
  if (r.take('grant')) return 'GRANT: mở thêm quyền đọc ghi cơ sở dữ liệu, lùi code thì quyền vẫn còn';
  if (['comment on', 'begin', 'start transaction', 'commit', 'end'].some((w) => r.take(w))) return null;
  if (r.take('set')) { r.take('local'); return SAFE_SETTINGS.includes(r.name()) ? null : `${shown}: đổi cách hiểu các lệnh sau nó`; }
  if (r.take('do')) return 'khối DO: máy không đọc được bên trong';
  return `${shown || 'lệnh lạ'}: máy không biết chắc lệnh này chỉ thêm`;
}

/** Tệp SQL mới của thay đổi này. Repo chưa có mốc thì chưa có dữ liệu cũ nào để mất, nên không tính tệp nào. */
export function addedMigrations(ctx) {
  const patterns = ctx.config.migrations.map((m) => m.files);
  return ctx.base.sha ? ctx.changes.filter((c) => ['A', 'R'].includes(c.status) && matchAny(c.path, patterns)).map((c) => c.path) : [];
}

/** Thứ tự chạy: theo tên tệp, số đọc là số, nên 9_x đứng trước 10_x. */
export const byRunOrder = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** Điều không phải xin duyệt mà người vẫn nên xem; không có thì null. */
function noteOf(tokens, { isNew }) {
  if (!reader(tokens).take('create policy')) return null;
  const table = tableAfterOn(tokens);
  return isNew(table) ? null : `chính sách mới trên bảng đã có "${table}": có thể đổi việc ai xem được dòng nào`;
}

/**
 * Xét từng lệnh của các tệp mới, theo thứ tự chạy. files: [{ file, text }]; before: nội dung các migration đã có trước đó.
 * Trả [{ file, sha256, statements: [{ line, tokens }], risks: [{ line, why, tokens }], notes: [{ line, message }] }].
 */
export function reviewMigrations(files, before) {
  const schema = schemaTracker(before.flatMap(sqlStatements));
  return [...files].sort((a, b) => byRunOrder(a.file, b.file)).map(({ file, text }) => {
    const out = { file, sha256: sqlHash(text), statements: sqlStatements(text), risks: [], notes: [] };
    for (const { line, tokens } of out.statements) {
      const why = problemOf(tokens, schema);
      if (why) out.risks.push({ line, tokens, why });
      const message = noteOf(tokens, schema);
      if (message) out.notes.push({ line, message });
      schema.learn(tokens);
    }
    return out;
  });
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
    const before = ctx.baseFiles().filter((p) => matchAny(p, migrations.map((m) => m.files))).sort(byRunOrder).map((p) => ctx.readBase(p) ?? '');
    const reviewed = reviewMigrations(added.map((file) => ({ file, text: ctx.read(file) ?? '' })), before);
    const findings = reviewed.flatMap(({ file, sha256, risks }) => risks.map(({ line, why }) => ({
      file, line, sha256, message: why,
      fix: `Lần này chỉ thêm cái mới, để lần phát hành sau mới xóa cái cũ. Vẫn cần làm thì chủ dự án duyệt bằng một ngoại lệ trong harness.json: rule "migration-safety", file "${file}", sha256 "${sha256}".${risks.length > 1 ? ` Mã này duyệt cả ${risks.length} lệnh phải duyệt của tệp, ở dòng ${risks.map((x) => x.line).join(', ')}.` : ''}`,
    })));
    const notes = reviewed.flatMap(({ file, notes: list }) => list.map((n) => ({ file, ...n })));
    return { status: findings.length ? 'fail' : 'ok', reason: `${added.length} migration mới`, findings, notes };
  },
};
