// Phiếu đếm: số dòng và mã từng bảng, ràng buộc, chỉ mục, sequence, vai trò. Cùng một bộ câu lệnh chạy ở máy nguồn (thư viện
// pg, trong ảnh chụp) và ở bản khôi phục (psql trong container), nên mỗi câu trả đúng một ô là một dòng JSON.
import { ReleaseError } from './release-errors.mjs';

export const ident = (name) => `"${String(name).replaceAll('"', '""')}"`;
export const literal = (text) => (text.includes('\\') ? `E'${text.replaceAll('\\', '\\\\').replaceAll("'", "''")}'` : `'${text.replaceAll("'", "''")}'`);

/** Mọi thứ làm cùng một dòng viết ra chữ khác nhau ở hai máy đều phải cố định. row_security off: bị lọc dòng thì báo lỗi chứ không đếm thiếu. */
export const SESSION = [
  "set timezone to 'UTC'", "set datestyle to 'ISO, YMD'", "set intervalstyle to 'postgres'", "set bytea_output to 'hex'", 'set extra_float_digits to 1', "set lc_monetary to 'C'",
  'set search_path to pg_catalog', 'set row_security to off', 'set statement_timeout to 0', 'set idle_in_transaction_session_timeout to 0', "set lock_timeout to '60s'",
];

const USER = "n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%'";
// Bảng của phần mở rộng do create extension dựng lại, pg_dump không ghi dữ liệu của nó.
const NOT_EXTENSION = "not exists (select 1 from pg_depend e where e.classid = 'pg_class'::regclass and e.objid = c.oid and e.deptype = 'e')";
const ON_TABLE = `join pg_class c on c.oid = %s join pg_namespace n on n.oid = c.relnamespace where ${USER} and ${NOT_EXTENSION}`;

const TABLES = `select coalesce(jsonb_agg(jsonb_build_array(n.nspname, c.relname) order by n.nspname, c.relname), '[]')::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and ${USER} and ${NOT_EXTENSION}`;
const ROLES = "select coalesce(jsonb_agg(rolname order by rolname), '[]')::text from pg_roles where rolname not like 'pg\\_%'";
const TOTALS = [
  `select to_jsonb(count(*))::text from pg_constraint k ${ON_TABLE.replace('%s', 'k.conrelid')} and k.contype <> 'n'`, // bản 18 ghi not null thành ràng buộc
  `select to_jsonb(count(*))::text from pg_index i ${ON_TABLE.replace('%s', 'i.indrelid')}`,
  `select coalesce(jsonb_object_agg(schemaname || '.' || sequencename, jsonb_build_object('last', last_value::text, 'up', increment_by > 0)), '{}')::text from pg_sequences n where ${USER.replaceAll('nspname', 'schemaname')}`,
  ROLES,
];
// Tên cột về locale đổi theo số bản, nên đọc qua to_jsonb.
const DATABASE = `select jsonb_build_object('name', d.datname, 'encoding', pg_encoding_to_char(d.encoding), 'collate', d.datcollate, 'ctype', d.datctype, 'owner', pg_get_userbyid(d.datdba),
  'bytes', pg_database_size(d.oid)::text, 'provider', to_jsonb(d) ->> 'datlocprovider', 'locale', coalesce(to_jsonb(d) ->> 'datlocale', to_jsonb(d) ->> 'daticulocale'),
  'settings', (select coalesce(jsonb_agg(jsonb_build_object('role', r.rolname, 'set', v) order by r.rolname, v), '[]') from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole, unnest(s.setconfig) v where s.setdatabase = d.oid))::text
  from pg_database d where d.datname = current_database()`.replace(/\s+/g, ' ');

/** Băm từng dòng rồi cộng: không phụ thuộc thứ tự, không ghép cả bảng thành một chuỗi. row(x.*) để không nhầm với cột tên x. */
const tableSql = ([schema, table]) => `select jsonb_build_object('rows', count(*)::text, 'hash', coalesce(sum(('x' || substr(md5(row(x.*)::text), 1, 16))::bit(64)::bigint), 0)::text)::text from only ${ident(schema)}.${ident(table)} x`;

/**
 * ask: (danh sách câu lệnh) → danh sách giá trị đã đọc từ JSON, trong một phiên đã chạy SESSION.
 * Đọc sequence trước khi đếm và trước pg_dump: nó không nằm trong ảnh chụp nên bản sao lưu chỉ có thể lớn hơn.
 */
export async function countAll(ask) {
  const [constraints, indexes, sequences, roles, tables] = await ask([...TOTALS, TABLES]);
  const counted = tables.length ? await ask(tables.map(tableSql)) : [];
  return { tables: Object.fromEntries(tables.map((t, i) => [t.join('.'), counted[i]])), constraints, indexes, sequences, roles };
}
export const readDatabase = async (ask) => (await ask([DATABASE]))[0];
export const readRoles = async (ask) => (await ask([ROLES]))[0];

/** want: phiếu. got: bản khôi phục. Trả các câu nêu chỗ lệch, chỉ gồm tên và số đếm; rỗng là khớp. */
export function compareCounts(want, got) {
  const out = [];
  for (const [name, w] of Object.entries(want.tables)) {
    const g = got.tables[name];
    if (!g) out.push(`bảng ${name}: không có trong bản khôi phục`);
    else if (g.rows !== w.rows) out.push(`bảng ${name}: ${g.rows} dòng, phiếu ghi ${w.rows}`);
    else if (g.hash !== w.hash) out.push(`bảng ${name}: đủ số dòng nhưng nội dung khác`);
  }
  for (const name of Object.keys(got.tables)) if (!want.tables[name]) out.push(`bảng ${name}: không có trong phiếu`);
  for (const [key, label] of [['constraints', 'ràng buộc'], ['indexes', 'chỉ mục']]) if (got[key] !== want[key]) out.push(`${label}: ${got[key]}, phiếu ghi ${want[key]}`);
  for (const [name, { last, up }] of Object.entries(want.sequences)) {
    const now = got.sequences[name];
    const behind = now && last !== null && (now.last === null || (up ? BigInt(now.last) < BigInt(last) : BigInt(now.last) > BigInt(last)));
    if (!now) out.push(`sequence ${name}: không có trong bản khôi phục`);
    else if (behind) out.push(`sequence ${name}: đang ở ${now.last}, phiếu ghi ${last}, dòng mới sẽ trùng mã`);
  }
  const lacking = want.roles.filter((r) => !got.roles.includes(r));
  if (lacking.length) out.push(`vai trò: thiếu ${lacking.join(', ')}`);
  return out;
}

const PROVIDERS = { i: 'icu icu_locale', b: 'builtin builtin_locale' };
export function createDatabaseSql(name, { encoding, collate, ctype, owner, provider, locale }) {
  const own = PROVIDERS[provider] && locale ? ` locale_provider ${PROVIDERS[provider]} ${literal(locale)}` : '';
  return `create database ${ident(name)} template template0 encoding ${literal(encoding)} lc_collate ${literal(collate)} lc_ctype ${literal(ctype)}${own} owner ${ident(owner)}`;
}

// Các thiết lập dạng danh sách: Postgres lưu sẵn từng phần đã đặt trong nháy, đặt nháy thêm một lần nữa là thành một phần tử.
const LISTS = ['search_path', 'local_preload_libraries', 'session_preload_libraries', 'temp_tablespaces'];
/** Thiết lập riêng của cơ sở dữ liệu, như múi giờ: pg_restore vào tên khác thì bỏ mất. */
export function settingsSql(name, { settings }) {
  return settings.map(({ role, set }) => {
    const [, key, value] = /^([A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)=([\s\S]*)$/.exec(set) ?? [];
    if (!key) throw new ReleaseError('phiếu ghi một thiết lập có tên lạ, không áp dụng');
    const target = role ? `role ${ident(role)} in database ${ident(name)}` : `database ${ident(name)}`;
    return `alter ${target} set ${key} to ${LISTS.includes(key.toLowerCase()) ? value || "''" : literal(value)}`;
  });
}

const ROLE = '("(?:[^"]|"")+"|[^\\s;]+)';
const bare = (name) => (name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name);
/** Bỏ khỏi kết quả pg_dumpall mọi dòng nói về vai trò đã có; bỏ cả "GRANTED BY", vì người cấp có thể không có ở cụm mới. */
export function missingRoles(sql, existing) {
  const about = new RegExp(`^(?:(?:CREATE|ALTER) ROLE ${ROLE}(?=[\\s;])|GRANT ${ROLE} TO ${ROLE}(?=[\\s;]))`);
  return sql.split(/\r?\n/).filter((line) => {
    const m = about.exec(line);
    return !m || !existing.includes(bare(m[1] ?? m[3]));
  }).map((line) => (line.startsWith('GRANT ') ? line.replace(new RegExp(` GRANTED BY ${ROLE};$`), ';') : line)).join('\n');
}
