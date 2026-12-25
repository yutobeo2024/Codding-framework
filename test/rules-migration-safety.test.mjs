// Phần tĩnh của migration có đường lùi: từng lệnh nguy hiểm có ca đỏ, lệnh chỉ thêm có ca xanh.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseConfig } from '../core/lib/config.mjs';
import { applyExceptions } from '../core/lib/exceptions.mjs';
import { sqlStatements } from '../core/lib/sql.mjs';
import rule, { sqlHash } from '../core/rules/migration-safety.mjs';
import { CONFIG } from './helpers.mjs';
import { compare, messages } from './run-rule.mjs';

const INIT = `CREATE TABLE "loans" ("id" integer PRIMARY KEY, "due_on" date NOT NULL);
--> statement-breakpoint
CREATE TABLE devices (id integer PRIMARY KEY, name text);
CREATE UNIQUE INDEX "loans_one" ON "loans" ("id");
`;
const config = { heavy: { paths: ['src/**'] }, migrations: [{ files: 'drizzle/*.sql' }] };
const FILE = 'drizzle/0001_x.sql';
const run = (sql, options = {}) => compare(rule, { 'drizzle/0000_init.sql': INIT, 'src/a.ts': 'a\n' }, { [FILE]: sql }, { config, ...options });

test('sửa hay ghi dòng mà gọi hàm máy không biết: đỏ dù là bảng vừa tạo, vì hàm có thể làm bất cứ việc gì', async () => {
  const NEW = 'create table a (id int, note text);\n';
  for (const sql of [
    'update a set id = xoa_het();', 'insert into a select xoa_het();', 'insert into a (id) select xoa_het() from loans;', 'insert into a values (1, "xoa_het"());',
    'delete from a where id = xoa_het();', 'insert into a select public.lower(note) from a;', 'insert into a (id) values (1) on conflict (id) do update set id = xoa_het();',
    'insert into loans (id) select xoa_het();', 'insert into a select coalesce(xoa_het(), 1);', 'insert into a select xoa_het /* x */ ();',
  ]) {
    const r = await run(`${NEW}${sql}\n`);
    assert.match(messages(r.findings), /^drizzle\/0001_x\.sql:2 .*gọi hàm "(?:xoa_het|public\.lower)"/, sql);
  }
  for (const sql of [
    'update a set id = 1, note = lower(trim(note)) where id in (1, 2);', "insert into a (id, note) values (1, 'xoa_het()'), (2, now()::text);",
    'insert into a (id) select count(*) filter (where id > 0) over (partition by note) from loans as l (id, due_on);',
    'insert into a (id, note) select id, cast(due_on as varchar(20)) from loans where exists (select 1 from devices) and (id > 0) or not (id = any (array[1]));',
    'insert into a select g.n, md5(random()::text) from generate_series(1, 3) as g(n) on conflict (id) do nothing;',
    'insert into a with moi (id) as (select id from loans) select id, null from moi;', 'delete from a using (select 1) as b where a.id = 1;',
    'insert into a (id, note) select id, case when (id > 1) then (note) else (note) end from devices d join loans l using (id) returning (id);',
    'insert into "a"("id","note") values (1, gen_random_uuid()), (2, pg_catalog.lower(\'X\'));', 'insert into loans (id, due_on) values (1, date_trunc(\'day\', now()));',
  ]) {
    const r = await run(`${NEW}${sql}\n`);
    assert.equal(r.status, 'ok', `${sql} → ${messages(r.findings)}`);
  }
});

// Từng câu đỏ dưới đây đã chạy trên Postgres thật: bảng cũ mất sạch dòng, trừ khung nhìn vật hóa chỉ mất khi hàm ghi rõ schema.
test('lệnh trông như chỉ thêm mà chạy hàm lạ hay xóa dòng ở bên trong: đỏ', async () => {
  for (const [sql, pattern] of [
    ['insert into loans (id) select distinct on (id) xoa_het(id) from devices;', /gọi hàm "xoa_het"/],
    ['insert into loans (id) select 1 operator(pg_catalog.+) xoa_het(1);', /gọi hàm "operator"/],
    ['create table t as select xoa_het(id) from devices;', /gọi hàm "xoa_het"/],
    ['create temp table if not exists t (a) as select xoa_het(id) from devices;', /gọi hàm "xoa_het"/],
    ['create materialized view v as select public.xoa_het(id) from devices;', /gọi hàm "public\.xoa_het"/],
    ['alter table loans add column x int default xoa_het(1);', /gọi hàm "xoa_het"/],
    ['alter table loans add column y int, add column x int not null default (1 + xoa_het(1));', /gọi hàm "xoa_het"/],
    ['create table t as with d as (delete from devices returning *) select * from d;', /sửa hay xóa dòng/],
    ['create table t as with d as (update devices set name = null returning *) select * from d;', /sửa hay xóa dòng/],
    ['create table t (id int) partition by range (id); alter table t attach partition loans for values from (0) to (9); truncate t;', /gắn bảng đã có "loans"/],
    ['-- ghi chú\rdrop table loans;', /xóa bảng đã có "loans"/],
  ]) assert.match(messages((await run(`${sql}\n`)).findings), pattern, sql);
  for (const sql of [
    'create table t as select distinct on (id) id, lower(name) from devices as d (id, name);', 'create materialized view v as select date(due_on), count(*) from loans group by 1;',
    'create table t (id int generated always as identity, a text default ham_cua_du_an(), b int generated always as (id + 1) stored);',
    "create view v as select ham_cua_du_an(id) from devices;", 'alter table loans add column x uuid not null default gen_random_uuid();', "alter table loans add column x varchar(20) default 'x';",
    'alter table loans add column x vector(3);', 'alter table loans add column x timestamptz default now(), add column y numeric(10, 2) default 0;',
    "insert into loans (id, due_on) select id, date(name) from devices;", "insert into devices (id, name) select id, regexp_substr(name, 'a') from devices;",
    'insert into loans (id) select g.n from generate_series(1, 2) g (n);',
    'create table t (id int) partition by range (id); create table t1 (id int); alter table t attach partition t1 for values from (0) to (9);',
    'alter table loans add column x uuid default extensions.uuid_generate_v4(), add column y uuid default auth.uid();', "alter table loans add column x vector(2) default '[0,0]'::vector(2);",
    "create materialized view v as select stddev_pop(id), corr(id, id), max(ts_rank(setweight(to_tsvector(name), 'A'), to_tsquery('a'))) from devices where name similar to ('a|b');",
    'create table t as select pg_size_pretty(id::bigint) from devices for update;', 'create table t as select a from unnest(array[1]) with ordinality t(a, n);',
  ]) {
    const r = await run(`${sql}\n`);
    assert.equal(r.status, 'ok', `${sql} → ${messages(r.findings)}`);
  }
});

test('INSERT vào bảng cũ gọi hàm lành hay gặp: không bị nêu oan', async () => {
  const calls = `now() | current_timestamp | current_timestamp(3) | localtimestamp(0) | current_date | clock_timestamp() | gen_random_uuid() | uuid_generate_v4() | uuidv7() | coalesce(name, 'x') | nullif(name, '')
    | lower(name) | UPPER(name) | trim(both ' ' from name) | initcap(name) | nextval('s') | nextval('public.s'::regclass) | pg_get_serial_sequence('loans', 'id') | count(*) | count(distinct id) | sum(id) | max(id) + 1
    | string_agg(name, ',' order by name) | jsonb_build_object('a', id) | json_build_object('a', 1) | jsonb_agg(to_jsonb(d)) | jsonb_object_agg(id, name) | '{}'::jsonb | to_char(now(), 'YYYY') | extract(epoch from now())
    | date_trunc('month', now()) | now() - interval '1 day' | make_date(2026, 1, 1) | id::numeric(10, 2) | cast(id as double precision) | array_agg(id) | array[1, 2] | row_number() over (order by id)
    | replace(name, 'a', 'b') | regexp_replace(name, 'a', 'b', 'g') | substring(name from 1 for 3) | left(name, 3) | concat(name, 'x') | md5(name) | crypt('x', gen_salt('bf')) | encode(gen_random_bytes(16), 'hex')
    | current_setting('app.x') | hashtext(name) | round(id * 1.5) | greatest(1, id) | (select id from loans limit 1)`.split('|').map((s) => s.trim());
  for (const call of calls) {
    const r = await run(`insert into devices (id, name) select id, ${call} from devices as d group by id, name;\ninsert into devices values (1, ${call});\n`);
    assert.equal(r.status, 'ok', `${call} → ${messages(r.findings)}`);
  }
});

test('lệnh có thể mất dữ liệu hay hỏng bản đang chạy: đỏ, đúng dòng', async () => {
  const cases = [
    ['DROP TABLE loans;', /xóa bảng đã có "loans"/], ['drop table if exists public."loans" cascade;', /xóa bảng đã có "loans"/],
    ['ALTER TABLE "loans" DROP COLUMN "due_on";', /xóa cột/], ['ALTER TABLE loans DROP due_on;', /xóa cột/],
    ['ALTER TABLE "loans" RENAME COLUMN "due_on" TO "due";', /đổi tên/], ['ALTER TABLE ONLY loans RENAME TO muon;', /đổi tên/],
    ['ALTER TABLE "loans" ALTER COLUMN "due_on" SET DATA TYPE text;', /đổi kiểu/], ['ALTER TABLE loans ALTER due_on TYPE text;', /đổi kiểu/],
    ['ALTER TABLE "loans" ALTER COLUMN "due_on" SET NOT NULL;', /bắt buộc phải có/], ['ALTER TABLE "loans" ADD COLUMN "place" text NOT NULL;', /cột bắt buộc "place"/],
    ['ALTER TABLE "loans" ADD CONSTRAINT "x" CHECK ("id" > 0);', /thêm ràng buộc/], ['ALTER TABLE loans ADD UNIQUE (id);', /thêm ràng buộc/],
    ['CREATE UNIQUE INDEX "u" ON "devices" USING btree ("name");', /chỉ mục duy nhất/], ['ALTER TABLE "loans" DROP CONSTRAINT "x";', /gỡ ràng buộc/],
    ['ALTER TABLE "loans" ALTER COLUMN "due_on" DROP NOT NULL;', /gỡ ràng buộc/], ['DROP INDEX "loans_one";', /xóa chỉ mục/],
    ['TRUNCATE loans;', /TRUNCATE/], ['UPDATE loans SET id = 1 WHERE id = 2;', /UPDATE/], ['DELETE FROM loans WHERE false;', /DELETE/],
    ["INSERT INTO devices VALUES (1, 'a') ON CONFLICT (id) DO UPDATE SET name = 'a';", /DO UPDATE/],
    ['DO $$ BEGIN DROP TABLE loans; END $$;', /khối DO/], ['CREATE ROLE ke_toan;', /CREATE ROLE/], ['SET search_path TO khac;', /SET/],
    ['WITH x AS (DELETE FROM loans RETURNING 1) SELECT 1;', /không biết chắc/], ['SELECT xoa_het();', /không biết chắc/],
    ['ALTER TABLE loans ADD COLUMN a text, DROP COLUMN due_on;', /xóa cột/], ['CREATE OR REPLACE VIEW v AS SELECT 1;', /thay thứ đang có/],
    ['ALTER TABLE chua_tung_thay DROP COLUMN a;', /xóa cột/],
  ];
  for (const [sql, pattern] of cases) {
    const r = await run(`-- một dòng\n${sql}\n`);
    assert.equal(r.status, 'fail', sql);
    assert.match(messages(r.findings), pattern, sql);
    assert.equal(r.findings[0].line, 2, sql);
  }
});

test('lệnh chỉ thêm: xanh', async () => {
  const sql = `CREATE TABLE "rooms" ("id" integer PRIMARY KEY, "name" text NOT NULL, "old" text);
--> statement-breakpoint
ALTER TABLE "loans" ADD COLUMN "note" text;
ALTER TABLE "loans" ADD COLUMN "fee" integer DEFAULT 0 NOT NULL;
ALTER TABLE "loans" ALTER COLUMN "due_on" SET DEFAULT now();
CREATE INDEX "loans_due" ON "loans" USING btree ("due_on");
ALTER TABLE "rooms" ADD CONSTRAINT "r" UNIQUE ("name");
ALTER TABLE "rooms" DROP COLUMN "old";
CREATE UNIQUE INDEX "rooms_name" ON "rooms" ("name");
DROP INDEX "rooms_name";
INSERT INTO "rooms" VALUES (1, 'DROP TABLE loans;');
CREATE TYPE "state" AS ENUM ('mở', 'đóng');
ALTER TYPE "state" ADD VALUE 'chờ';
COMMENT ON TABLE loans IS 'UPDATE';
SET lock_timeout = '5s';
DROP TABLE rooms;
/* DROP TABLE loans; /* lồng */ DELETE FROM loans; */ -- TRUNCATE loans;
`;
  const r = await run(sql);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.match(r.reason, /1 migration mới/);
});

test('đổi tên bảng cũ rồi xóa: tên mới vẫn là bảng đã có, lời báo kể cả hai lệnh', async () => {
  const both = await run('ALTER TABLE loans RENAME TO loans_old;\nDROP TABLE loans_old;\n');
  assert.deepEqual(both.findings.map((f) => f.line), [1, 2], messages(both.findings));
  assert.match(messages(both.findings), /x\.sql:1 đổi tên[\s\S]*x\.sql:2 xóa bảng đã có "loans_old"/);
  for (const f of both.findings) assert.match(f.fix, /cả 2 lệnh/, 'duyệt mã băm là duyệt cả tệp, phải nói ra');

  const chain = { '0001_a.sql': 'ALTER TABLE public.loans RENAME TO b;', '0002_b.sql': 'ALTER TABLE b RENAME TO c;\nALTER TABLE c DROP COLUMN due_on;', '0003_c.sql': 'DROP TABLE c;' };
  const files = await compare(rule, { 'drizzle/0000_init.sql': INIT, 'src/a.ts': 'a\n' }, Object.fromEntries(Object.entries(chain).map(([n, sql]) => [`drizzle/${n}`, sql])), { config });
  assert.match(messages(files.findings), /0002_b\.sql:2 xóa cột[\s\S]*0003_c\.sql:1 xóa bảng đã có "c"/);
  // Tạo lại đúng tên cũ sau khi đổi tên: bảng cũ nằm ở tên mới.
  assert.match(messages((await run('ALTER TABLE loans RENAME TO cu;\nCREATE TABLE loans (id int);\nDROP TABLE cu;\n')).findings), /:3 xóa bảng đã có "cu"/);
  // Đổi tên cột rồi xóa cột tên mới.
  assert.match(messages((await run('ALTER TABLE loans RENAME COLUMN due_on TO han_cu;\nALTER TABLE loans DROP COLUMN han_cu;\n')).findings), /:1 đổi tên[\s\S]*:2 xóa cột/);
  // Bảng vừa tạo thì đổi tên xong vẫn là mới.
  const fresh = await run('CREATE TABLE tam (id int);\nALTER TABLE tam RENAME TO phi;\nALTER TABLE phi DROP COLUMN id;\nDROP TABLE phi;\n');
  assert.equal(fresh.status, 'ok', messages(fresh.findings));
});

test('lệnh lành không phải xin duyệt', async () => {
  const sql = `BEGIN;
CREATE TEMP TABLE tam (id int);
CREATE TABLE fees (id int, amount int);
INSERT INTO fees VALUES (1, 2) ON CONFLICT DO UPDATE SET amount = 3;
UPDATE ONLY "fees" SET amount = 0;
DELETE FROM public.fees WHERE id = 1;
TRUNCATE TABLE fees, tam;
CREATE TRIGGER t BEFORE UPDATE OF amount ON fees FOR EACH ROW EXECUTE FUNCTION f();
ALTER TABLE fees ENABLE ROW LEVEL SECURITY;
CREATE POLICY p ON fees USING (true);
CREATE MATERIALIZED VIEW m AS SELECT 1;
COMMIT;
START TRANSACTION;
END;
`;
  const r = await run(sql);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.deepEqual(r.notes, []);
});

test('lệnh giống lệnh lành mà chạm đồ cũ hay quyền: vẫn đỏ', async () => {
  for (const [sql, pattern] of [
    ['CREATE TABLE fees (id int);\nGRANT SELECT ON fees TO app;', /:2 GRANT: .*quyền/],
    ['CREATE TABLE fees (id int);\nTRUNCATE fees CASCADE;', /:2 TRUNCATE/],
    ['CREATE TABLE fees (id int);\nTRUNCATE fees, loans;', /:2 TRUNCATE/],
    ['CREATE TEMP TABLE loans (id int);\nDELETE FROM loans;', /:2 DELETE/],
    ['CREATE TRIGGER t BEFORE UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION f();', /:1 CREATE TRIGGER/],
    ['UPDATE fees SET id = 1;\nCREATE TABLE fees (id int);', /:1 UPDATE/],
    ['ROLLBACK;', /:1 ROLLBACK/],
    ['ALTER TABLE loans ALTER COLUMN due_on SET DEFAULT NULL;', /:1 gỡ mặc định của cột "due_on"/],
    ['ALTER TABLE loans ADD COLUMN fee int NOT NULL DEFAULT 0;\nALTER TABLE loans ALTER fee SET DEFAULT NULL;', /:2 gỡ mặc định của cột "fee"/],
  ]) assert.match(messages((await run(sql)).findings), pattern, sql);
});

test('đặt mặc định trống cho cột vốn trống được: không đỏ', async () => {
  const r = await run('ALTER TABLE devices ALTER COLUMN name SET DEFAULT NULL;\nALTER TABLE loans ADD COLUMN note text;\nALTER TABLE loans ALTER note SET DEFAULT NULL;\n');
  assert.equal(r.status, 'ok', messages(r.findings));
});

test('chính sách mới trên bảng đã có: không phải xin duyệt, nhưng nêu để người xem', async () => {
  const r = await run('CREATE POLICY "p" ON "loans" FOR SELECT USING (true);');
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.match(messages(r.notes), /x\.sql:1 .*"loans".*ai xem được/);
});

test('CREATE TABLE IF NOT EXISTS bảng cũ rồi xóa: vẫn là bảng đã có', async () => {
  assert.match(messages((await run('CREATE TABLE IF NOT EXISTS loans (id int);\nDROP TABLE loans;\n')).findings), /x\.sql:2 xóa bảng đã có/);
});

test('tách lệnh: chuỗi, ngoặc kép, $$ và chú thích không bị đọc nhầm', () => {
  const words = (sql) => sqlStatements(sql).map((s) => s.tokens.map((t) => t.value).join(' '));
  assert.deepEqual(words("select 'a;''b;';drop table \"x;y\";"), ['select ', 'drop table x;y']);
  assert.deepEqual(words("select e'a\\';b' ; truncate t"), ['select ', 'truncate t']);
  assert.deepEqual(words('do $a$ x; $$ y; $a$; delete from t'), ['do ', 'delete from t']);
  assert.deepEqual(sqlStatements('\n\n/* a\nb */ select 1;\r\n\r\nselect 2').map((s) => s.line), [4, 6]);
});

test('duyệt bằng mã băm của tệp: đúng thì miễn, thêm một lệnh vào tệp là đỏ lại', async () => {
  const sql = 'ALTER TABLE "loans" DROP COLUMN "due_on";\n';
  const exception = { rule: 'migration-safety', file: FILE, sha256: sqlHash(sql), reason: 'cột bỏ từ bản trước', expires: '2027-01-31', approvedBy: 'chủ dự án' };
  const apply = async (text) => applyExceptions({ id: rule.id, ...(await run(text)) }, { exceptions: [exception], touched: new Set([FILE]), now: new Date('2026-12-20') }).status;
  assert.equal(await apply(sql), 'ok');
  assert.equal(await apply(sql.replaceAll('\n', '\r\n')), 'ok');
  assert.equal(await apply(`${sql}DELETE FROM loans;\n`), 'fail');
  const errors = (e) => parseConfig(JSON.stringify({ ...CONFIG, exceptions: [e] })).errors.join('\n');
  assert.equal(errors(exception), '');
  assert.match(errors({ ...exception, sha256: undefined }), /exceptions\[0\]\.sha256: thiếu/);
  assert.match(errors({ ...exception, sha256: 'abc' }), /sha256/);
  assert.match(errors({ ...exception, rule: 'max-lines' }), /sha256/, 'luật khác không dùng mã băm');
});

test('không khai heavy, không có migration mới, repo chưa có mốc: không đỏ', async () => {
  assert.equal((await run('DROP TABLE loans;', { config: { migrations: config.migrations } })).status, 'not-applicable');
  assert.equal((await compare(rule, { 'drizzle/0000_init.sql': INIT, 'src/a.ts': 'a\n' }, { 'src/a.ts': 'b\n' }, { config })).reason, 'không có migration mới');
});
