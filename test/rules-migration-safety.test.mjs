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
