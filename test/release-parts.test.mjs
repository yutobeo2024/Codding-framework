// Các mảnh thuần của sao lưu: đường tới máy chủ từ container, tệp dịch vụ của libpq, dịch lỗi, vai trò, đối chiếu phiếu.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareCounts, createDatabaseSql, missingRoles, settingsSql } from '../core/lib/release-count.mjs';
import { mount, postgresImage, repositoryAddress, route, serviceFile } from '../core/lib/release-docker.mjs';
import { explain, explainPg } from '../core/lib/release-errors.mjs';

const SECRET = ['mat', 'khau', 'gia'].join('-');

test('máy chủ ở chính máy này: Linux dùng mạng của máy, Windows và macOS đi qua host.docker.internal; máy khác thì giữ nguyên', () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
    assert.deepEqual(route(host, 'linux'), { host: host.replace(/[[\]]/g, ''), args: ['--network', 'host'] });
    assert.deepEqual(route(host, 'win32'), { host: 'host.docker.internal', args: [] });
    assert.deepEqual(route(host, 'darwin'), { host: 'host.docker.internal', args: [] });
  }
  assert.deepEqual(route('db.invalid', 'linux'), { host: 'db.invalid', args: [] });
});

test('tệp dịch vụ của libpq: giải mã ký tự đặc biệt, giữ sslmode; địa chỉ lạ thì từ chối mà không in lại', () => {
  const { text, args } = serviceFile(`postgres://a%40b:p%23%20${SECRET}@db.invalid:6543/cua%20hang?sslmode=require&schema=public`, 'linux');
  assert.equal(text, `[harness]\nhost=db.invalid\nport=6543\nuser=a@b\npassword=p# ${SECRET}\ndbname=cua hang\nsslmode=require\n`);
  assert.deepEqual(args, []);
  assert.match(serviceFile('postgres://a@127.0.0.1/app', 'win32').text, /host=host\.docker\.internal\nport=5432\nuser=a\ndbname=app\n$/);
  for (const bad of [`mysql://a:${SECRET}@x/y`, `${SECRET}`, `postgres://a:${SECRET}@x/`, `postgres://a:${SECRET}%0Ahost=la@x/y`, `postgres://a:${SECRET}@x/y?host=z`]) {
    assert.throws(() => serviceFile(bad, 'linux'), (e) => !e.message.includes(SECRET) && /databaseUrlFile/.test(e.message));
  }
});

test('địa chỉ kho: chỉ nhận rest-server, đổi tên máy khi ở chính máy này', () => {
  assert.deepEqual(repositoryAddress(`rest:http://a:${SECRET}@127.0.0.1:8000/kho/\n`, 'win32'), { text: `rest:http://a:${SECRET}@host.docker.internal:8000/kho/`, args: [] });
  assert.deepEqual(repositoryAddress('rest:https://kho.invalid/', 'linux'), { text: 'rest:https://kho.invalid/', args: [] });
  for (const bad of ['s3:s3.invalid/kho', `http://a:${SECRET}@x/`, '/kho']) assert.throws(() => repositoryAddress(bad, 'linux'), (e) => /repositoryUrlFile/.test(e.message) && !e.message.includes(SECRET));
});

test('gắn thư mục: đường dẫn có dấu phẩy, dấu nháy vẫn là một trường; tên không có gạch chéo là ổ đĩa ảo', () => {
  assert.deepEqual(mount('/a, "b"', '/x'), ['--mount', 'type=bind,"source=/a, ""b""",target=/x,readonly']);
  assert.deepEqual(mount('kho_1', '/kho', { write: true }), ['--mount', 'type=volume,"source=kho_1",target=/kho']);
});

test('ảnh Postgres theo số bản máy nguồn, đều ghim; bản lạ thì từ chối', () => {
  for (const v of [14, 15, 16, 17, 18]) assert.match(postgresImage(v), /@sha256:[0-9a-f]{64}$/);
  assert.notEqual(postgresImage(16), postgresImage(17));
  assert.equal(postgresImage(13, 'a@sha256:x'), 'a@sha256:x');
  assert.throws(() => postgresImage(13), /Postgres 13/);
});

test('lời lỗi: dịch lỗi đã biết, lỗi lạ chỉ còn mã thoát; không bao giờ lọt dữ liệu dòng, khóa hay địa chỉ', () => {
  const row = 'Nguyễn Thị Giả';
  const cases = [
    ['pg_restore', `pg_restore: error: could not execute query: ERROR:  duplicate key value\nDETAIL:  Key (ten)=(${row}) already exists.\nCONTEXT:  COPY khach, line 3: "3 ${row}"`, /mã thoát 1/],
    ['pg_restore', `ERROR:  role "app_ghi" does not exist\nCONTEXT: ${row}`, /thiếu vai trò "app_ghi"/],
    ['pg_restore', 'ERROR:  extension "vector" is not available', /phần mở rộng "vector".*postgresImage/],
    ['restic', `Fatal: unable to open repository at rest:http://a:${SECRET}@x/: 403 Forbidden`, /403/],
    ['restic', `Fatal: wrong password or no key found ${SECRET}`, /khóa.*không mở được/],
    ['restic', `dial tcp 10.0.0.1:8000: connect: connection refused rest:http://a:${SECRET}@x`, /không nối được/],
    ['pg_dump', `connection to server at "x" failed: FATAL: password authentication failed for user "${SECRET}"`, /sai tên đăng nhập/],
    ['docker', 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock', /Docker chưa chạy/],
    ['restic', 'Fatal: unable to save snapshot: no space left on device', /hết chỗ/],
  ];
  for (const [tool, stderr, want] of cases) {
    const text = explain(tool, { code: 1, stderr });
    assert.match(text, want);
    for (const leak of [row, SECRET, 'rest:']) assert.ok(!text.includes(leak), text);
  }
  assert.match(explain('docker', { missing: true }), /chưa có Docker/);
  assert.match(explain('restic', { code: null, stderr: '', timedOut: true }), /quá giờ/);
  assert.match(explain('restic', { code: null, stderr: 'connect: connection refused, retrying', timedOut: true }), /không nối được/);
  const e = Object.assign(new Error(`password ${SECRET}`), { code: '28P01', detail: row });
  assert.match(explainPg(e), /sai tên đăng nhập/);
  assert.equal(explainPg(Object.assign(new Error(row), { code: 'XX999' })), 'cơ sở dữ liệu báo lỗi mã XX999');
  assert.ok(!explainPg(new Error(row)).includes(row));
});

test('vai trò: chỉ tạo vai trò chưa có, không đổi quyền của vai trò đã có, bỏ người cấp', () => {
  const dump = [
    '\\restrict abc', 'SET client_encoding = \'UTF8\';', 'CREATE ROLE "Tên ""lạ""";', 'ALTER ROLE "Tên ""lạ""" WITH NOSUPERUSER LOGIN;', 'CREATE ROLE app;', 'ALTER ROLE app WITH LOGIN;',
    'CREATE ROLE postgres;', 'ALTER ROLE postgres WITH SUPERUSER;', 'ALTER ROLE app SET work_mem TO \'8MB\';', 'ALTER ROLE postgres SET work_mem TO \'1GB\';',
    'GRANT nhom TO app WITH INHERIT TRUE GRANTED BY postgres;', 'GRANT nhom TO "Tên ""lạ""" GRANTED BY "ai đó";', '\\unrestrict abc', '',
  ].join('\n');
  assert.equal(missingRoles(dump, ['postgres', 'app']), [
    '\\restrict abc', 'SET client_encoding = \'UTF8\';', 'CREATE ROLE "Tên ""lạ""";', 'ALTER ROLE "Tên ""lạ""" WITH NOSUPERUSER LOGIN;', 'GRANT nhom TO "Tên ""lạ""";', '\\unrestrict abc', '',
  ].join('\n'));
});

test('dựng cơ sở dữ liệu mới giống cái cũ: chủ sở hữu, bảng mã, thiết lập riêng', () => {
  const db = { name: 'app', encoding: 'UTF8', collate: 'en_US.utf8', ctype: 'C', owner: 'app "x"', provider: 'c', locale: null, settings: [
    { role: null, set: 'TimeZone=Asia/Ho_Chi_Minh' }, { role: 'app', set: "app.ghi_chu=it's=x" }, { role: null, set: 'search_path="$user", public' }] };
  assert.equal(createDatabaseSql('moi', db), 'create database "moi" template template0 encoding \'UTF8\' lc_collate \'en_US.utf8\' lc_ctype \'C\' owner "app ""x"""');
  assert.match(createDatabaseSql('moi', { ...db, provider: 'i', locale: 'vi-VN' }), /locale_provider icu icu_locale 'vi-VN'/);
  assert.match(createDatabaseSql('moi', { ...db, provider: 'b', locale: 'C.UTF-8' }), /locale_provider builtin builtin_locale 'C\.UTF-8'/);
  assert.deepEqual(settingsSql('moi', db), [
    'alter database "moi" set TimeZone to \'Asia/Ho_Chi_Minh\'', 'alter role "app" in database "moi" set app.ghi_chu to \'it\'\'s=x\'', 'alter database "moi" set search_path to "$user", public',
  ]);
  assert.throws(() => settingsSql('moi', { settings: [{ role: null, set: 'a; drop=1' }] }), /thiết lập/);
});

test('đối chiếu: nêu tên bảng và số đếm; sequence chỉ không được nhỏ hơn', () => {
  const base = { tables: { 'public.a': { rows: '2', hash: '5' }, 'public.b': { rows: '1', hash: '7' } }, constraints: 2, indexes: 3, sequences: { 'public.s': { last: '9007199254740993', up: true }, 'public.t': { last: null, up: true }, 'public.am': { last: '-5', up: false } }, roles: ['app'] };
  const of = (change) => compareCounts(base, { ...base, ...change });
  assert.deepEqual(of({}), []);
  assert.deepEqual(of({ sequences: { 'public.s': { last: '9007199254740994', up: true }, 'public.t': { last: '1', up: true }, 'public.am': { last: '-6', up: false } }, roles: ['app', 'khac'] }), []);
  assert.match(of({ sequences: { ...base.sequences, 'public.s': { last: '9007199254740992', up: true } } }).join(), /public\.s/);
  assert.match(of({ sequences: { ...base.sequences, 'public.am': { last: '-4', up: false } } }).join(), /public\.am/);
  assert.match(of({ sequences: {} }).join(), /public\.s/);
  assert.match(of({ tables: { ...base.tables, 'public.a': { rows: '1', hash: '5' } } }).join(), /public\.a: 1 dòng, phiếu ghi 2/);
  assert.match(of({ tables: { ...base.tables, 'public.a': { rows: '2', hash: '6' } } }).join(), /public\.a: đủ số dòng nhưng nội dung khác/);
  assert.match(of({ tables: { 'public.a': base.tables['public.a'] } }).join(), /public\.b: không có/);
  assert.match(of({ tables: { ...base.tables, 'public.la': { rows: '0', hash: '0' } } }).join(), /public\.la: không có trong phiếu/);
  assert.match(of({ constraints: 1 }).join(), /ràng buộc: 1, phiếu ghi 2/);
  assert.match(of({ indexes: 0 }).join(), /chỉ mục: 0, phiếu ghi 3/);
  assert.match(of({ roles: [] }).join(), /vai trò: thiếu app/);
});
