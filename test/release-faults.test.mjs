// Sao lưu lúc có chuyện: thư mục rỗng, dữ liệu tụt, phiếu giả, tên lạ, thiếu quyền, đồ sót. Chạy thật trong Docker.
// Mỗi ca dùng một dự án riêng nên không phụ thuộc nhau. Tách khỏi release-real.test.mjs để hai tệp chạy song song.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { restore } from '../core/lib/release-restore.mjs';
import { write } from './helpers.mjs';
import { customers, noDocker, PERSON, SECRETS, startStage, tools } from './release-helpers.mjs';

let stage;
let t;
before(async () => {
  assert.equal(noDocker(), null, 'tệp test này cần Docker chạy được container Linux');
  stage = await startStage();
  t = tools(stage);
});
afterEach(() => { t?.clean(); });
after(() => { stage?.stop(); });

test('★ không có bảng nào, hay thư mục tệp đang có mà về rỗng: không gửi gì; lần đầu rỗng thì cho qua kèm nhắc', () => {
  t.project('trong', null);
  const none = t.cli('backup', 'trong-may');
  assert.equal(none.code, 1);
  assert.match(none.text, /không có bảng nào/);
  assert.deepEqual(t.list('trong'), []);

  const p = t.project('mat-tep', customers(3));
  assert.equal(t.cli('backup', 'mat-tep-may').code, 0);
  assert.deepEqual(t.newestTicket('mat-tep').files, { count: 2, dirs: { 'tai-len': { count: 2, bytes: 2 } } });
  for (const f of ['a', 'b']) fs.unlinkSync(path.join(p.folder, f));
  const lost = t.cli('backup', 'mat-tep-may');
  assert.equal(lost.code, 1);
  assert.match(lost.text, /tai-len.*không còn tệp nào/);
  assert.equal(t.list('mat-tep').length, 2);

  t.project('tep-rong', customers(3), { files: {} });
  const first = t.cli('backup', 'tep-rong-may');
  assert.equal(first.code, 0, first.text);
  assert.match(first.text, /tai-len.*chưa có tệp nào/);
});

test('★ dữ liệu tụt quá nửa: không dọn bản nào tới khi chủ dự án xác nhận ở phía kho', () => {
  const p = t.project('tut', customers(100), { files: { a: '1', b: '2', c: '3', d: '4', e: '5' } });
  assert.equal(t.cli('backup', 'tut-may').code, 0);
  p.sql('delete from khach where id > 40');
  for (const f of ['a', 'b', 'c']) fs.unlinkSync(path.join(p.folder, f));
  assert.equal(t.cli('backup', 'tut-may').code, 0);
  const stopped = t.cli('prune', 'tut-kho');
  assert.equal(stopped.code, 1, stopped.text);
  assert.match(stopped.text, /NGỪNG DỌN.*public\.khach.*thư mục tai-len/);
  assert.equal(t.list('tut').length, 4);
  assert.match(t.watch('tut').text, /tụt quá nửa.*public\.khach/);

  const [, at] = /"shrinkAcceptedAt": "([^"]+)"/.exec(stopped.text);
  const file = stage.machine('tut-kho');
  write(stage.dir, { 'tut-kho.json': { ...JSON.parse(fs.readFileSync(file, 'utf8')), shrinkAcceptedAt: at } });
  const pruned = t.cli('prune', 'tut-kho');
  assert.equal(pruned.code, 0, pruned.text);
  assert.match(pruned.text, /Đã dọn 2 bản/);
  assert.doesNotMatch(t.watch('tut').text, /khach/);
});

test('phiếu hỏng thì ngừng dọn; phiếu ghi mã của bản khác thì không khôi phục', () => {
  t.project('phieu-hong', customers(3));
  assert.equal(t.cli('backup', 'phieu-hong-may').code, 0);
  t.forge('phieu-hong');
  t.forge('phieu-hong', { ticket: { backup: '0'.repeat(64) } });
  const drill = t.cli('restore-drill', 'phieu-hong-kho');
  assert.equal(drill.code, 1);
  assert.match(drill.text, /không phải của bản/);
  const pruned = t.cli('prune', 'phieu-hong-kho');
  assert.equal(pruned.code, 1);
  assert.match(pruned.text, /NGỪNG DỌN.*không phải của bản/);
  assert.equal(t.tagged(t.list('phieu-hong'), 'du-lieu').length, 3);
});

const LONG = 'ầ'.repeat(21); // 63 byte, vừa chạm trần tên của Postgres
const COMPLEX = `
create role app_q login; create role nhom_q; grant nhom_q to app_q;
${customers(20)}
grant select on khach to nhom_q;
create table phan (id int, ngay date) partition by range (ngay);
create table phan_1 partition of phan for values from ('2026-01-01') to ('2027-01-01');
create index on phan (ngay);
insert into phan values (1, '2026-02-02');
insert into khach values (1, 1, 'trùng');
create sequence cua_mo_rong; select nextval('cua_mo_rong'), nextval('cua_mo_rong'); alter extension plpgsql add sequence cua_mo_rong;
select lo_from_bytea(0, 'gia');`;

test('cơ sở dữ liệu có chỉ mục hỏng, bảng chia phần, sequence của phần mở rộng, large object: khôi phục thử vẫn đạt; mất tệp thì không', () => {
  const p = t.project('phuc-tap', COMPLEX, { db: LONG });
  assert.throws(() => p.sql('create unique index concurrently hong on khach (id)'));
  const saved = t.cli('backup', 'phuc-tap-may');
  assert.equal(saved.code, 0, saved.text);
  assert.match(saved.text, /1 large object/);
  assert.match(t.cli('restore-drill', 'phuc-tap-kho').text, /: ĐẠT/);

  const { files } = t.newestTicket('phuc-tap');
  t.forge('phuc-tap', { ticket: { files: { count: 2, dirs: { 'tai-len': { count: 2, bytes: 9e15 } } } } });
  assert.match(t.cli('restore-drill', 'phuc-tap-kho').text, /không đủ chỗ trống/);
  t.forge('phuc-tap', { script: 'mv /sao-luu/files/tai-len/a /tmp/a', ticket: { files } });
  assert.match(t.cli('restore-drill', 'phuc-tap-kho').text, /KHÔNG ĐẠT[\s\S]*tệp tải lên: 1, phiếu ghi 2/);
});

test('khôi phục: tên dài có dấu vẫn vào tên mới, quyền theo nhóm về đủ, quyền thiếu được kê; ngắt hay lỗi tệp thì nêu tên đã tạo', async () => {
  const p = t.project('quyen', `${customers(20)} create role app_k login; create role nhom_k; create role nhom_h; grant nhom_k, nhom_h to app_k; grant select on khach to nhom_k;`, { db: `ề${LONG.slice(1)}` });
  assert.equal(t.cli('backup', 'quyen-may').code, 0);
  const go = (answers, more = {}) => {
    const said = [];
    const ask = async (q) => { said.push(`HỎI ${q}`); t.said.push(q); return answers.shift()(); };
    return { said, done: restore({ ...t.input('restore', 'quyen-may'), ask, say: (x) => { said.push(x); t.said.push(x); }, ...more }) };
  };
  const dbs = () => stage.sql('select datname from pg_database', 'postgres').split('\n');
  const named = (text) => /"([^"]*_kp_\d+)"/.exec(text)[1];

  const tight = go([], { free: () => 1n });
  await assert.rejects(tight.done, /không đủ chỗ/);
  assert.ok(!tight.said.some((x) => x.startsWith('HỎI')), 'thiếu chỗ thì dừng trước khi hỏi');

  const stop = () => { throw Object.assign(new Error('Aborted'), { code: 'ABORT_ERR', name: 'AbortError' }); };
  await assert.rejects(go([async () => 'quyen', stop], { now: () => new Date('2026-01-01T00:00:00Z') }).done, (e) => dbs().includes(named(e.message)) && /chưa đổi chỗ/.test(e.message));
  fs.mkdirSync(path.join(p.filesRoot, 'khoi-phuc-20260102000000'));
  await assert.rejects(go([async () => 'quyen'], { now: () => new Date('2026-01-02T00:00:00Z') }).done, (e) => dbs().includes(named(e.message)) && /tệp/.test(e.message));

  // Máy chủ mới: tài khoản đã có, một nhóm chưa có, một nhóm có rồi mà chưa cấp cho tài khoản.
  for (const db of dbs().filter((d) => d === p.db || d.includes('_kp_2026010'))) stage.sql(`drop database "${db}"`, 'postgres');
  stage.sql('drop role nhom_k; revoke nhom_h from app_k', 'postgres');
  const last = go([async () => 'quyen', async () => 'DOI CHO']);
  const r = await last.done;
  t.said.push(r.text);
  const all = [...last.said, r.text].join('\n');
  assert.match(last.said[0], /Cần khoảng .*còn trống/, 'cỡ cần và chỗ trống phải in trước câu hỏi đầu tiên');
  assert.equal(r.ok, true, r.text);
  assert.equal(p.sql('select count(*) from khach'), '20');
  assert.equal(p.sql("select pg_has_role('app_k', 'nhom_k', 'member')"), 't');
  assert.match(all, /nhom_h cho app_k/);
  assert.doesNotMatch(all, /đủ[^.\n]*vai trò/);
  assert.match(r.text, /ON DATABASE/);
});

test('liên kết trong thư mục tệp: dừng, nêu số lượng và tên thư mục', () => {
  const p = t.project('lien-ket', customers(3));
  fs.mkdirSync(path.join(p.folder, 'con'));
  fs.symlinkSync(stage.workDir, path.join(p.folder, 'con', 'noi'), 'junction');
  const r = t.cli('backup', 'lien-ket-may');
  assert.equal(r.code, 1);
  assert.match(r.text, /tai-len.*1 liên kết/);
  assert.deepEqual(t.list('lien-ket'), []);
});

test('đồ sót của lần chạy trước: nêu đường dẫn và tên container, không tự xóa', () => {
  const left = path.join(stage.workDir, 'harness-sl-cu');
  fs.mkdirSync(left);
  try {
    t.project('do-sot', customers(1));
    const { text } = t.cli('prune', 'do-sot-kho');
    assert.ok(text.includes(left), text);
    assert.ok(text.includes(stage.names[0]), text);
    assert.ok(fs.existsSync(left));
  } finally { fs.rmdirSync(left); }
});

test('mọi thứ đã in ra không có khóa, mật khẩu, tên khách; không còn thư mục tạm hay container', () => {
  const text = t.said.join('\n');
  assert.ok(text.length > 500);
  for (const leak of [...Object.values(SECRETS), encodeURIComponent(SECRETS.db), PERSON, 'rest:http', 'postgres://']) assert.ok(!text.includes(leak), 'lộ một giá trị phải giấu');
  assert.deepEqual(stage.strays(), []);
});
