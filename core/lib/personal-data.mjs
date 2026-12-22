// Dữ liệu cá nhân: đọc cấu trúc thật từ các tệp migration, đọc bảng khai bằng lời, rồi so hai bên.
// Lệnh SQL nào không hiểu mà có thể đổi bảng thì nêu ra, để không bao giờ kết luận đủ khi còn chỗ chưa đọc được.
import { cellsOf, isRule, tableBlocks } from './permission-table.mjs';
import { hasWords, reader, splitCommas, sqlStatements } from './sql.mjs';

const CONSTRAINTS = ['constraint', 'primary', 'foreign', 'unique', 'check', 'exclude'];
const HARMLESS = ['insert', 'update', 'delete', 'truncate', 'comment', 'grant', 'revoke', 'begin', 'commit', 'start', 'end', 'savepoint', 'release', 'analyze', 'vacuum', 'reindex', 'lock', 'notify'];
/** Thứ tạo, sửa, bỏ mà không thêm bớt cột của bảng nào. */
const OTHER_OBJECTS = ['index', 'unique index', 'type', 'sequence', 'view', 'extension', 'function', 'procedure', 'trigger', 'policy', 'role', 'user', 'domain', 'aggregate', 'rule', 'statistics', 'collation', 'cast', 'operator', 'default privileges', 'publication'];
const SAFE_CALLS = ['setval', 'set_config', 'nextval', 'currval', 'now', 'count', 'coalesce', 'max', 'min', 'values', 'in', 'exists'];
/** Phần của ALTER TABLE không đổi tên hay số cột. */
const QUIET_ALTERS = ['alter', 'owner to', 'enable', 'disable', 'force', 'no force', 'validate constraint', 'replica identity', 'cluster on', 'set logged', 'set unlogged', 'set tablespace', 'reset', 'rename constraint', 'drop constraint'];

const isPunct = (t, value) => t?.kind === 'other' && t.value === value;

/** Phần trong cặp ngoặc đầu tiên, và phần sau nó. */
function insideParens(tokens) {
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (isPunct(tokens[i], '(')) depth++;
    if (isPunct(tokens[i], ')') && --depth === 0) return { inside: tokens.slice(1, i), after: tokens.slice(i + 1) };
  }
  return null;
}

/** Trả true khi đã hiểu lệnh. */
function createTable(r, tables) {
  const optional = r.take('if not exists');
  const name = r.name();
  const body = isPunct(r.rest()[0], '(') ? insideParens(r.rest()) : null;
  if (!name || !body || ['inherits', 'as'].some((w) => hasWords(body.after, w))) return false;
  const parts = splitCommas(body.inside).filter((p) => p.length);
  if (parts.some((p) => reader(p).take('like'))) return false;
  if (optional && tables.has(name)) return true;
  const columns = parts.filter((p) => !(p[0].kind === 'word' && CONSTRAINTS.includes(p[0].value))).map((p) => p[0].value);
  tables.set(name, new Set(columns));
  return true;
}

function alterTable(r, tables) {
  const optional = r.take('if exists');
  r.take('only');
  let name = r.name();
  r.punct('*');
  if (!tables.has(name)) return optional;
  return splitCommas(r.rest()).every((part) => {
    const p = reader(part);
    const columns = tables.get(name);
    if (QUIET_ALTERS.some((w) => p.take(w)) || (p.take('set') && isPunct(p.rest()[0], '('))) return true;
    if (p.take('rename to')) { tables.delete(name); name = p.name(); tables.set(name, columns); return true; }
    if (p.take('rename')) {
      p.take('column');
      const from = p.name();
      if (!p.take('to') || !columns.delete(from)) return false;
      columns.add(p.name());
      return true;
    }
    if (p.take('drop')) {
      p.take('column');
      const ifExists = p.take('if exists');
      return columns.delete(p.name()) || ifExists;
    }
    if (!p.take('add')) return false;
    const [first] = p.rest();
    if (first?.kind === 'word' && CONSTRAINTS.includes(first.value)) return true;
    p.take('column');
    p.take('if not exists');
    const column = p.name();
    if (column) columns.add(column);
    return Boolean(column);
  });
}

const callsUnknown = (tokens) => tokens.some((t, i) => isPunct(tokens[i + 1], '(') && ['word', 'name'].includes(t.kind) && !SAFE_CALLS.includes(t.value));

/** Áp một lệnh vào tables. Trả true khi hiểu lệnh, hoặc biết chắc nó không đổi bảng nào. */
function apply(tokens, tables) {
  const r = reader(tokens);
  if (r.take('create')) {
    r.take('or replace');
    if (['temp', 'temporary', 'local temp', 'local temporary'].some((w) => r.take(w))) return true; // mất khi ngắt kết nối
    r.take('unlogged');
    if (r.take('table')) return createTable(r, tables);
    return r.take('schema') || OTHER_OBJECTS.some((w) => r.take(w));
  }
  if (r.take('alter table')) return alterTable(r, tables);
  if (r.take('alter')) return OTHER_OBJECTS.some((w) => r.take(w));
  if (r.take('drop table')) {
    r.take('if exists');
    for (const part of splitCommas(r.rest())) tables.delete(reader(part).name());
    return true;
  }
  if (r.take('drop')) {
    const plain = ['index', 'view', 'function', 'procedure', 'trigger', 'policy', 'sequence', 'rule', 'statistics', 'role', 'publication'];
    return plain.some((w) => r.take(w)) || (OTHER_OBJECTS.some((w) => r.take(w)) && !hasWords(tokens, 'cascade'));
  }
  if (r.take('set')) { r.take('local'); r.take('session'); return r.name() !== 'search_path'; }
  if (r.take('select')) return !hasWords(tokens, 'into') && !callsUnknown(tokens);
  if (r.take('with')) return hasWords(tokens, 'insert into') || !hasWords(tokens, 'into');
  return HARMLESS.some((w) => r.take(w));
}

/** files: [{ file, text }] theo thứ tự chạy. Trả { tables: Map(tên → Set(cột)), unknown: [{ file, line, message }] }. */
export function readSchema(files) {
  const tables = new Map();
  const unknown = [];
  for (const { file, text } of files) {
    if (/(?:^|[/._-])down\.sql$/i.test(file)) {
      unknown.push({ file, line: undefined, message: 'tệp lùi nằm chung với migration, đọc vào sẽ thành xóa bảng' });
      continue;
    }
    for (const { line, tokens } of sqlStatements(text)) {
      if (apply(tokens, tables)) continue;
      const shown = tokens.slice(0, 4).filter((t) => t.kind === 'word').map((t) => t.value.toUpperCase()).join(' ');
      unknown.push({ file, line, message: `lệnh ${shown || 'lạ'}: máy không biết nó đổi bảng thế nào` });
    }
  }
  return { tables, unknown };
}

const COLUMNS = ['Bảng', 'Cột cá nhân', 'Cột khác', 'Thu để làm gì', 'Giữ bao lâu', 'Ai xem', 'Xóa thế nào'];
const NONE = 'không có';
const isBlank = (s) => /^[\s.…?–—-]*$|^(?:todo|tbd|chưa rõ)$/i.test(s);
const names = (cell) => (cell.toLowerCase() === NONE || cell === '' ? [] : cell.split(',').map((s) => s.trim().replace(/^`(.*)`$/, '$1')).filter(Boolean));

/** Trả { rows: [{ line, table, personal, other }], errors: [{ line, message }] }. */
export function parsePersonalData(text) {
  const errors = [];
  const bad = (line, message) => errors.push({ line, message });
  const header = COLUMNS.join('|').toLowerCase();
  const found = tableBlocks(text).filter((b) => cellsOf(b[0].raw).join('|').toLowerCase() === header);
  if (found.length !== 1) {
    bad(found[1]?.[0].line, found.length ? 'có hai bảng dữ liệu cá nhân, máy không biết bảng nào có hiệu lực' : `không thấy bảng có đúng các cột: ${COLUMNS.join(' | ')}`);
    return { rows: [], errors };
  }
  const rows = [];
  for (const { line, raw } of found[0].slice(1).filter((b) => !isRule(b.raw))) {
    const cells = cellsOf(raw);
    if (cells.length !== COLUMNS.length) { bad(line, `có ${cells.length} ô, cần ${COLUMNS.length}`); continue; }
    const [table] = names(cells[0]);
    const [personal, other] = [names(cells[1]), names(cells[2])];
    if (!table) { bad(line, 'thiếu tên bảng'); continue; }
    if (rows.some((r) => r.table === table)) bad(line, `bảng "${table}" có hai dòng`);
    if (isBlank(cells[1])) bad(line, `bảng "${table}": ô "Cột cá nhân" để trống, không có thì ghi "${NONE}"`);
    const all = [...personal, ...other];
    for (const c of new Set(all.filter((x, i) => all.indexOf(x) !== i))) bad(line, `bảng "${table}": cột ${c} ghi hai lần`);
    if (personal.length) COLUMNS.slice(3).forEach((name, i) => { if (isBlank(cells[i + 3])) bad(line, `bảng "${table}" có dữ liệu cá nhân mà ô "${name}" để trống`); });
    rows.push({ line, table, personal, other });
  }
  return { rows, errors };
}

/** Chỗ bảng khai lệch với cấu trúc thật, mỗi chỗ một câu. */
export function comparePersonalData(rows, tables) {
  const out = [];
  for (const [table, columns] of tables) {
    const row = rows.find((r) => r.table === table);
    if (!row) { out.push(`bảng "${table}" chưa khai (${[...columns].join(', ')})`); continue; }
    const declared = [...row.personal, ...row.other];
    const fresh = [...columns].filter((c) => !declared.includes(c));
    const gone = declared.filter((c) => !columns.has(c));
    if (fresh.length) out.push(`bảng "${table}" có cột chưa khai: ${fresh.join(', ')}`);
    if (gone.length) out.push(`bảng "${table}" khai cột không có thật: ${gone.join(', ')}`);
  }
  for (const { table } of rows) if (!tables.has(table)) out.push(`khai bảng "${table}" nhưng bảng này không có thật`);
  return out;
}
