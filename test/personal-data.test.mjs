// Bảng dữ liệu cá nhân: cấu trúc thật đọc từ migration, bảng khai bằng lời, và chỗ hai bên lệch nhau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { comparePersonalData, parsePersonalData, readSchema } from '../core/lib/personal-data.mjs';

const schema = (...texts) => {
  const { tables, unknown } = readSchema(texts.map((text, i) => ({ file: `drizzle/${i}.sql`, text })));
  return { tables: Object.fromEntries([...tables].map(([t, cols]) => [t, [...cols].join(',')])), unknown: unknown.map((u) => `${u.file}:${u.line} ${u.message}`) };
};
const HEAD = '| Bảng | Cột cá nhân | Cột khác | Thu để làm gì | Giữ bao lâu | Ai xem | Xóa thế nào |\n|---|---|---|---|---|---|---|\n';
const USERS = '| users | name, phone | id | để gọi khách | 2 năm | chủ quán | xóa theo yêu cầu |\n';
const DEVICES = '| devices | không có | id, name | | | | |\n';

test('đọc lần lượt các migration: tạo, thêm cột, bỏ, đổi tên', () => {
  const r = schema(
    `CREATE TABLE "users" ("id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (START WITH 1 CACHE 1), "name" text NOT NULL, tien numeric(10, 2), CONSTRAINT "x" CHECK ("id" > 0), unique (name));
--> statement-breakpoint
create table if not exists public.cu (a int, b int); create table bo_di (x int); create temp table tam (x int);`,
    `alter table "users" add column "phone" text, add email text default 'a, b', drop column if exists tien, alter column name set not null, add constraint y check (id > 1);
alter table only cu rename column a to "Aa"; alter table cu rename to moi; alter table moi rename b to bb; drop table if exists bo_di cascade;
-- drop table users;
insert into users (name) values ('drop table moi'); create unique index i on users (phone); update users set name = 'x'; select setval('s', 1);`,
  );
  assert.deepEqual(r.tables, { users: 'id,name,phone,email', moi: 'Aa,bb' });
  assert.deepEqual(r.unknown, []);
});

test('lệnh không hiểu mà có thể đổi bảng: nêu tệp và dòng, không im lặng', () => {
  const cases = ['do $$ begin execute \'alter table a add b int\'; end $$', 'create table b as select * from a', 'create table b (like a including all)', 'select * into b from a',
    'select them_cot()', 'call doi_bang()', 'create materialized view v as select * from a', 'drop schema s cascade', 'drop type t cascade', 'alter table a attach partition b for values in (1)',
    'create table b partition of a for values in (1)', 'create table b () inherits (a)', 'alter table khong_co add c int', 'set search_path to khac', 'lenh_la a'];
  for (const sql of cases) {
    const { unknown } = schema(`create table a (x int);\n${sql};`);
    assert.equal(unknown.length, 1, sql);
    assert.match(unknown[0], /^drizzle\/0\.sql:2 /, sql);
  }
  const { unknown } = readSchema([{ file: 'db/001.down.sql', text: 'drop table a;' }]);
  assert.match(unknown[0].message, /tệp lùi/);
});

test('các lệnh thường gặp không đổi cột thì không nêu', () => {
  const quiet = ['create or replace function f() returns int as $$ select 1 $$ language sql', 'create trigger t before insert on a execute function f()', 'grant select on a to b', 'comment on table a is \'x\'',
    'alter table a enable row level security', 'alter table a owner to b', 'alter table a validate constraint c', 'create type t as enum (\'a\')', 'alter type t add value \'b\'', 'drop index i',
    'begin', 'commit', 'delete from a', 'create policy p on a using (true)', 'create view v as select * from a', 'set lock_timeout = 1000', 'alter sequence s restart', 'with m as (select 1) insert into a select * from m'];
  for (const sql of quiet) assert.deepEqual(schema(`create table a (x int);\n${sql};`), { tables: { a: 'x' }, unknown: [] }, sql);
});

test('đọc bảng khai: đủ cột, NFD, CRLF; bảng không có cột cá nhân thì bốn ô sau để trống được', () => {
  for (const text of [HEAD + USERS + DEVICES, (HEAD + USERS + DEVICES).normalize('NFD'), (HEAD + USERS + DEVICES).replaceAll('\n', '\r\n')]) {
    const { rows, errors } = parsePersonalData(text);
    assert.deepEqual(errors, []);
    assert.deepEqual(rows.map(({ table, personal, other }) => [table, personal, other]), [['users', ['name', 'phone'], ['id']], ['devices', [], ['id', 'name']]]);
  }
  const errors = (text) => parsePersonalData(text).errors.map((e) => `${e.line ?? ''} ${e.message}`).join('\n');
  assert.match(errors('chưa viết'), /không thấy bảng/);
  assert.match(errors(HEAD + USERS.replace('2 năm', '')), /^3 .*Giữ bao lâu/);
  assert.match(errors(HEAD + USERS.replace('chủ quán', '…')), /^3 .*Ai xem/);
  assert.match(errors(HEAD + USERS + USERS), /^4 .*hai dòng/);
  assert.match(errors(HEAD + USERS.replace('| id |', '| id, name |')), /^3 .*name.*hai lần/);
  assert.match(errors(HEAD + DEVICES.replace('không có', '')), /^3 .*Cột cá nhân/);
  assert.match(errors(HEAD + USERS.replace('| 2 năm ', '')), /^3 .*6 ô/);
});

test('so với cấu trúc thật: bảng mới, cột mới, khai thứ không có thật đều nêu tên', () => {
  const { tables } = readSchema([{ file: 'a.sql', text: 'create table users (id int, name text, phone text, email text); create table orders (id int); create table devices (id int, name text);' }]);
  const { rows } = parsePersonalData(`${HEAD}${USERS.replace('phone', 'phone, zalo')}${DEVICES}| cu | không có | a | | | | |\n`);
  const text = comparePersonalData(rows, tables).join('\n');
  assert.match(text, /bảng "orders" chưa khai/);
  assert.match(text, /bảng "users" có cột chưa khai: email/);
  assert.match(text, /bảng "users" khai cột không có thật: zalo/);
  assert.match(text, /khai bảng "cu".*không có thật/);
  assert.doesNotMatch(text, /devices/);
});

test('bảng của app mẫu khớp migration của nó', () => {
  const at = (p) => fs.readFileSync(new URL(`../examples/typescript/${p}`, import.meta.url), 'utf8');
  const { tables, unknown } = readSchema([{ file: '0', text: at('drizzle/0000_init.sql') }]);
  const { rows, errors } = parsePersonalData(at('quyen/du-lieu-ca-nhan.md'));
  assert.deepEqual([unknown, errors, comparePersonalData(rows, tables)], [[], [], []]);
  assert.equal(JSON.parse(at('harness.json')).heavy.personalData, 'quyen/du-lieu-ca-nhan.md');
});
