// Theo dõi bảng, chỉ mục, cột qua từng lệnh SQL theo đúng thứ tự, để biết ở mỗi lệnh thứ nào vừa tạo trong thay đổi
// đang xét, thứ nào đã có từ trước. Đổi tên một bảng cũ thì tên mới vẫn là bảng cũ.
import { hasWords, reader, splitCommas } from './sql.mjs';

const TABLE_KINDS = ['table', 'unlogged table', 'temp table', 'temporary table', 'local temp table', 'local temporary table'];
const TABLE_RULES = ['constraint', 'unique', 'primary key', 'foreign key', 'check', 'exclude', 'like'];

/** Con trỏ vừa đi qua "create … table" thì trả true. */
export const takeTable = (r) => TABLE_KINDS.some((w) => r.take(w));

function alterTable(tokens) {
  const r = reader(tokens);
  if (!r.take('alter table')) return null;
  r.take('if exists');
  r.take('only');
  const table = r.name();
  r.punct('*');
  return { table, r };
}

/** ALTER TABLE a RENAME TO b: { from, to }. Không phải thì null. */
export function renamedTable(tokens) {
  const found = alterTable(tokens);
  if (!found?.r.take('rename to')) return null;
  const from = found.table;
  const schema = from?.includes('.') ? `${from.slice(0, from.lastIndexOf('.'))}.` : '';
  return { from, to: `${schema}${found.r.name()}` };
}

/** Tên các thứ bị DROP TABLE hay DROP INDEX xóa; lệnh khác thì null. */
export function droppedNames(tokens, kind = 'table') {
  const r = reader(tokens);
  if (!r.take(`drop ${kind}`)) return null;
  r.take('concurrently');
  r.take('if exists');
  return splitCommas(r.rest()).map((part) => reader(part).name());
}

const required = (body) => ['not null', 'primary key'].some((w) => hasWords(body, w)) || ['serial', 'bigserial', 'smallserial'].some((w) => hasWords(body, w));

/** Cột nào trống được trong phần ngoặc của CREATE TABLE: [[cột, trống được]]. */
function tableColumns(rest) {
  const open = rest.findIndex((t) => t.kind === 'other' && t.value === '(');
  if (open !== 0) return [];
  let depth = 0;
  const close = rest.findIndex((t) => { if (t.kind === 'other') { if (t.value === '(') depth++; if (t.value === ')') depth--; } return depth === 0; });
  const parts = splitCommas(rest.slice(1, close < 0 ? undefined : close));
  const isRule = (part) => TABLE_RULES.some((w) => reader(part).take(w));
  const keys = new Set(parts.filter((p) => isRule(p) && p.some((t) => t.value === 'primary')).flat().map((t) => t.value));
  return parts.filter((p) => p.length && !isRule(p)).map((part) => {
    const r = reader(part);
    const column = r.name();
    return [column, !required(r.rest()) && !keys.has(column)];
  });
}

/**
 * Mỗi bảng cũ nay ra sao sau khi chạy lần lượt statements: [{ tokens, approved }]. Trả Map từ tên cũ sang
 * { now: tên cuối cùng, renameApproved: mọi lần đổi tên đều đã duyệt, dropApproved: null khi không lệnh nào xóa nó }.
 */
export function tableFates(statements, tables) {
  const fates = new Map(tables.map((t) => [t, { now: t, renameApproved: true, dropApproved: null }]));
  const alive = (name) => [...fates.values()].find((f) => f.now === name && f.dropApproved === null);
  for (const { tokens, approved } of statements) {
    const renamed = renamedTable(tokens);
    const moved = renamed && alive(renamed.from);
    if (moved) Object.assign(moved, { now: renamed.to, renameApproved: moved.renameApproved && approved });
    for (const name of droppedNames(tokens) ?? []) { const gone = alive(name); if (gone) gone.dropApproved = approved; }
  }
  return fates;
}

/** before: các lệnh đã có từ trước. learn(tokens) sau mỗi lệnh mới để cập nhật. */
export function schemaTracker(before) {
  const old = { table: new Set(), index: new Set() };
  const fresh = { table: new Set(), index: new Set() };
  const nullable = new Map();
  const at = (table, column) => JSON.stringify([table, column]);

  function create(r, added) {
    r.take('unique');
    const kind = takeTable(r) ? 'table' : r.take('index') ? 'index' : null;
    if (!kind) return;
    r.take('concurrently');
    r.take('if not exists');
    const name = r.name();
    // Tạo với IF NOT EXISTS một bảng đã có thì không tạo gì.
    if (old[kind].has(name)) return;
    (added ? fresh : old)[kind].add(name);
    if (kind === 'table') for (const [column, free] of tableColumns(r.rest())) nullable.set(at(name, column), free);
  }
  function alterColumn(table, part) {
    const r = reader(part);
    if (r.take('add')) {
      if (TABLE_RULES.some((w) => reader(r.rest()).take(w))) return;
      r.take('column');
      r.take('if not exists');
      const column = r.name();
      nullable.set(at(table, column), !required(r.rest()));
    } else if (r.take('alter')) {
      r.take('column');
      const column = r.name();
      if (r.take('set not null')) nullable.set(at(table, column), false);
      else if (r.take('drop not null')) nullable.set(at(table, column), true);
    } else if (r.take('rename')) {
      r.take('column');
      nullable.delete(at(table, r.name()));
    }
  }
  function learn(tokens, added = true) {
    const r = reader(tokens);
    if (r.take('create')) { create(r, added); return; }
    for (const kind of ['table', 'index']) for (const name of droppedNames(tokens, kind) ?? []) { old[kind].delete(name); fresh[kind].delete(name); }
    const renamed = renamedTable(tokens);
    if (renamed) {
      const { from, to } = renamed;
      const side = fresh.table.delete(from) ? fresh : old;
      old.table.delete(from);
      fresh.table.delete(to);
      side.table.add(to);
      return;
    }
    const altered = alterTable(tokens);
    if (altered) for (const part of splitCommas(altered.r.rest())) alterColumn(altered.table, part);
  }
  for (const { tokens } of before) learn(tokens, false);
  return {
    learn,
    isNew: (table) => fresh.table.has(table),
    isNewIndex: (name) => fresh.index.has(name),
    /** Biết chắc cột trống được. Không biết thì false. */
    isNullable: (table, column) => nullable.get(at(table, column)) === true,
  };
}
