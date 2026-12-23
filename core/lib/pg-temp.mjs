// Cơ sở dữ liệu thử cho phép kiểm migration: chỉ ở máy này, chỉ tạo và xóa đúng cái vừa tạo, đọc để so trước và sau.
// Thư viện kết nối mượn của repo đích (pg); bộ khung không kèm thư viện nào.
import { createRequire } from 'node:module';
import path from 'node:path';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const PREFIX = 'harness_thu_';
const TEST_PREFIX = 'harness_pgtest_';
const USER_SCHEMAS = "n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg\\_%'";

/** Vì sao không được dùng địa chỉ này; null là dùng được. Không in lại địa chỉ vì nó có thể chứa mật khẩu. */
export function urlProblem(text) {
  let url;
  try { url = new URL(text); } catch { return 'DATABASE_URL_TEST không phải là một địa chỉ hợp lệ'; }
  if (!/^postgres(ql)?:$/.test(url.protocol)) return 'DATABASE_URL_TEST phải bắt đầu bằng postgres://';
  // ?host= trong địa chỉ thắng tên máy ở phần trước, nên có nó là không biết sẽ nối đi đâu.
  if ([...url.searchParams.keys()].some((k) => /^(host|hostaddr|port)$/i.test(k))) return 'DATABASE_URL_TEST có tham số host, không chắc là máy này';
  return LOCAL.includes(url.hostname) ? null : 'DATABASE_URL_TEST trỏ sang máy khác; phép kiểm này chỉ chạy trên Postgres ở chính máy đang kiểm';
}

/** Thư viện pg của repo, hoặc null khi repo không cài. */
export function loadPg(root) {
  try { return createRequire(path.join(root, 'package.json'))('pg'); } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND') return null;
    throw e;
  }
}

async function withClient(pg, url, work) {
  const client = new pg.Client({ connectionString: url });
  client.on('error', () => {}); // bị ngắt giữa chừng thì câu lệnh đang chạy đã báo lỗi
  await client.connect();
  try { return await work(client); } finally { await client.end(); }
}

const rowsOf = (client, sql, values) => client.query(sql, values).then((r) => r.rows);
const quoted = (name) => `"${name.replaceAll('"', '""')}"`;

/** Lời báo đồ thử có từ trước. Máy không phân biệt được đồ bỏ quên với đồ của lần kiểm khác đang chạy, nên không xui xóa. */
export const leftoverMessage = (names) => `còn sót từ lần kiểm bị ngắt, hoặc có thể của lần kiểm đang chạy ở chỗ khác; máy không tự xóa: ${names.join(', ')}`;

/** Các cơ sở dữ liệu thử, tên có mã ngẫu nhiên. kind null: cho lệnh test đầy đủ. drop trả tên những cái không xóa được. */
export function tempDatabases(pg, adminUrl, id) {
  const made = [];
  return {
    async create(kind = null) {
      const name = kind ? `${PREFIX}${kind}_${id}` : `${TEST_PREFIX}${id}`;
      await withClient(pg, adminUrl, (c) => c.query(`create database ${quoted(name)}`));
      made.push(name);
      const url = new URL(adminUrl);
      url.pathname = `/${name}`;
      return url.href;
    },
    async drop() {
      const left = [];
      for (const name of made) {
        try { await withClient(pg, adminUrl, (c) => c.query(`drop database ${quoted(name)} with (force)`)); } catch { left.push(name); }
      }
      return left;
    },
    /** Cơ sở dữ liệu thử còn sót từ lần trước. Chỉ nêu tên: có thể một lần kiểm khác đang dùng nó. */
    leftovers: () => withClient(pg, adminUrl, (c) => rowsOf(c, 'select datname from pg_database where starts_with(datname, $1) or starts_with(datname, $2) order by 1', [PREFIX, TEST_PREFIX])).then((r) => r.map((x) => x.datname)),
  };
}

/** Mọi dòng của mọi bảng: Map từ tên bảng sang { columns, rows }, mỗi ô là chữ. Chỉ dùng cho dữ liệu giả, vốn ít dòng. */
export function readTables(pg, url) {
  return withClient(pg, url, async (c) => {
    const tables = await rowsOf(c, `select n.nspname s, c.relname t, array(select a.attname::text from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped order by 1) columns
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and ${USER_SCHEMAS} order by 1, 2`);
    const out = new Map();
    for (const { s, t, columns } of tables) {
      const rows = await rowsOf(c, `select (select jsonb_object_agg(key, value::text) from jsonb_each(to_jsonb(x))) r from ${quoted(s)}.${quoted(t)} x`);
      out.set(s === 'public' ? t : `${s}.${t}`, { columns, rows: rows.map((x) => x.r ?? {}) });
    }
    return out;
  });
}

/** Các dòng cũ không còn y nguyên, tính trên những cột còn ở cả hai bên: [{ table, changed, gone }]. Dòng mới thêm không tính. */
export function changedRows(before, after) {
  const out = [];
  for (const [table, old] of before) {
    const now = after.get(table);
    if (!now) { if (old.rows.length) out.push({ table, changed: old.rows.length, gone: true }); continue; }
    const columns = old.columns.filter((c) => now.columns.includes(c));
    const keyOf = (row) => JSON.stringify(columns.map((c) => row[c] ?? null));
    const left = new Map();
    for (const row of now.rows) left.set(keyOf(row), (left.get(keyOf(row)) ?? 0) + 1);
    let changed = 0;
    for (const row of old.rows) {
      const n = left.get(keyOf(row)) ?? 0;
      if (n) left.set(keyOf(row), n - 1); else changed++;
    }
    if (changed) out.push({ table, changed, gone: false });
  }
  return out;
}

const SCHEMA_QUERIES = [
  `select format('cột %s.%s.%s %s%s%s%s%s', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod), case when a.attnotnull then ' not null' else '' end,
     coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), case when a.attidentity <> '' then ' identity ' || a.attidentity::text else '' end, case when a.attgenerated <> '' then ' generated' else '' end) x
   from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped and ${USER_SCHEMAS}`,
  `select format('ràng buộc %s trên %s.%s: %s', k.conname, n.nspname, c.relname, pg_get_constraintdef(k.oid)) x
   from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where k.contype <> 'n' and ${USER_SCHEMAS}`,
  `select 'chỉ mục ' || pg_get_indexdef(i.indexrelid) x from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMAS}`,
  `select format('kiểu %s.%s: %s', n.nspname, t.typname, string_agg(e.enumlabel, ', ' order by e.enumsortorder)) x
   from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where ${USER_SCHEMAS} group by n.nspname, t.typname`,
  `select format('view %s.%s: %s', n.nspname, c.relname, pg_get_viewdef(c.oid)) x from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('v', 'm') and ${USER_SCHEMAS}`,
  `select 'trigger ' || pg_get_triggerdef(t.oid) x from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and ${USER_SCHEMAS}`,
];

/** Cấu trúc viết thành từng dòng chữ, để so hai cơ sở dữ liệu. */
export function readSchema(pg, url) {
  return withClient(pg, url, async (c) => {
    const lines = [];
    for (const sql of SCHEMA_QUERIES) lines.push(...(await rowsOf(c, sql)).map((r) => r.x.replace(/\s+/g, ' ')));
    return lines.sort();
  });
}
