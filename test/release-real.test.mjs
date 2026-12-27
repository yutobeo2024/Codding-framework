// Sao lưu, khôi phục thử, dọn, báo động, khôi phục: chạy thật với Postgres, restic và rest-server trong Docker.
// Một lần dựng dùng chung cho cả tệp, các test chạy nối tiếp và ca sau dùng kho của ca trước. Chỉ dữ liệu giả.
// Máy không có Docker thì đỏ, không bỏ qua, như các test cần Postgres thật.
import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { loadPg } from '../core/lib/pg-temp.mjs';
import { backup } from '../core/lib/release-backup.mjs';
import { mount, postgresImage } from '../core/lib/release-docker.mjs';
import { blankCluster, restore } from '../core/lib/release-restore.mjs';
import { openStore } from '../core/lib/release-store.mjs';
import { runFile } from '../core/lib/run.mjs';
import { tmpDir, write } from './helpers.mjs';
import { customers, noDocker, PERSON, SECRETS, sleep, startStage, tools } from './release-helpers.mjs';

const SCHEMA = `
create role app_ghi login password 'gia'; create role nhom; grant nhom to app_ghi; alter role app_ghi set work_mem to '8MB';
create database app owner app_ghi;
alter database app set timezone to 'Asia/Ho_Chi_Minh';
alter database app set search_path to "$user", public;
\\c app
set role app_ghi;
create table khach (id bigint generated always as identity primary key, x text not null, luc timestamptz default now(), tien numeric(12,2), ngay date, them jsonb, tep bytea);
create index on khach (x);
create schema rieng;
create table rieng."Lịch hẹn" (id int primary key, khach_id bigint references khach, dai interval, check (id > 0));
insert into khach (x, luc, tien, ngay, them, tep) select '${PERSON} ' || g, '2026-03-10 00:00Z'::timestamptz + g * interval '1 hour', g / 3.0, '2026-03-10', '{"a": 1}', '\\x00ff' from generate_series(1, 500) g;
insert into khach (x) values ('trùng'), ('trùng');
insert into rieng."Lịch hẹn" values (1, 1, '1 day 02:00');
`;

let stage;
let t;
let printed = '';
before(async () => {
  assert.equal(noDocker(), null, 'tệp test này cần Docker chạy được container Linux');
  stage = await startStage();
  t = tools(stage);
  stage.sql(SCHEMA, 'postgres');
});
afterEach(() => { t?.clean(); });
after(() => { stage?.stop(); });

const cli = (...args) => t.cli(...args);
const input = (task = 'backup', name = 'may-chu') => t.input(task, name);
const list = async () => t.list();
const tagged = (snapshots, tag) => t.tagged(snapshots, tag);

test('sao lưu trong lúc có người đang ghi: phiếu và bản dữ liệu cùng một ảnh chụp',async () => {
  const more = () => stage.sql(`insert into khach (x) select 'ghi thêm' from generate_series(1, 50); update khach set x = 'đã sửa' where id = 1; delete from khach where id = 2;`);
  const { id, text } = await backup({ ...input(), onCounted: more });
  printed += text;
  assert.match(text, /2 bảng, 503 dòng, 2 tệp/);
  const all = await list();
  assert.deepEqual([tagged(all, 'du-lieu').length, tagged(all, 'phieu').length], [1, 1]);
  const ticket = JSON.parse(await stage.restic(['dump', tagged(all, 'phieu')[0].id, '/phieu.json']));
  assert.equal(ticket.backup, id);
  assert.equal(ticket.tables['public.khach'].rows, '502');
  assert.equal(stage.sql('select count(*) from khach'), '551');
  assert.ok(!JSON.stringify(ticket).includes(PERSON), 'phiếu không chứa dữ liệu dòng');
});

test('★ khôi phục thử trên cụm trắng, có vai trò riêng, khác múi giờ, sequence chạy trước: đạt',() => {
  const r = cli('restore-drill', 'may-chu');
  assert.match(r.text, /ĐẠT, \d+ giây/);
  assert.match(r.text, /khớp: public\.khach, 502 dòng/);
  assert.match(r.text, /khớp: rieng\.Lịch hẹn, 1 dòng/);
  assert.equal(r.code, 0);
});

test('sao lưu bằng dòng lệnh; máy chủ không xóa được bản cũ; phía kho dọn cả cặp; watch thấy ổn',async () => {
  assert.equal(cli('backup', 'may-chu').code, 0);
  const [older] = tagged(await list(), 'du-lieu');
  const own = input();
  await assert.rejects((await openStore(own.machine, own.temp.secrets)).forget([older.id]), /403/);
  assert.equal((await list()).filter((s) => s.id === older.id).length, 1);

  const r = cli('prune', 'phia-kho');
  assert.match(r.text, /Đã dọn 2 bản\. Còn 1 bản hợp lệ, 0 bản không hợp lệ/);
  assert.equal(r.code, 0);
  const left = await list();
  assert.deepEqual([tagged(left, 'du-lieu').length, tagged(left, 'phieu').length, tagged(left, 'khoi-phuc-thu').length], [1, 1, 1]);
  assert.ok(!left.some((s) => s.id === older.id));
  const file = path.join(stage.dir, 'trang-thai.json');
  const status = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!JSON.stringify(status).includes('khach'), 'tệp trạng thái không kể tên bảng khi không có gì tụt');
  assert.ok(status.disk.repository >= 0 && status.disk.server > 0);
  fs.writeFileSync(file, JSON.stringify({ ...status, disk: { repository: 1, server: 1 } })); // ổ đĩa của máy chạy test đầy hay vơi không phải chuyện của ca này
  const out = path.join(tmpDir('canh'), 'ket-qua.json');
  const w = cli('watch', 'canh', '--out', out);
  assert.deepEqual([w.code, w.text.trim()], [0, 'Sao lưu ổn.']);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).alarms, []);
});

test('★ thiếu một thư mục tệp: không có bản nào được gửi',async () => {
  const own = input();
  own.config.release.files.push('khong-co');
  const count = (await list()).length;
  await assert.rejects(backup(own), /thiếu thư mục tệp khong-co/);
  assert.equal((await list()).length, count);
});

test('hỏng sau khi đếm: kho không có thêm bản nào, lời lỗi không lộ gì',async () => {
  const count = (await list()).length;
  // Ngắt đúng phiên đang giữ ảnh chụp: pg_dump không còn ảnh chụp để dùng.
  const cut = () => stage.sql("select pg_terminate_backend(pid) from pg_stat_activity where state = 'idle in transaction'");
  await assert.rejects(backup({ ...input(), onCounted: cut }), (e) => { printed += e.message; return /pg_dump/.test(e.message); });
  assert.equal((await list()).length, count);
});

test('xóa cơ sở dữ liệu rồi khôi phục: vào tên mới, khớp phiếu, đổi chỗ, app dùng lại được',async () => {
  const before = stage.sql('select count(*), max(id) from khach');
  stage.sql('drop database app with (force)', 'postgres');
  const said = [];
  const answers = ['cua-hang', 'doi cho'];
  const r = await restore({ ...input('restore'), ask: async (q) => { said.push(q); return answers.shift(); }, say: (t) => said.push(t) });
  printed += said.join('\n') + r.text;
  assert.equal(r.ok, true, r.text);
  assert.match(said.join('\n'), /Khớp phiếu: 2 bảng/);
  assert.equal(stage.sql('select count(*), max(id) from khach'), before);
  assert.equal(stage.sql('show timezone'), 'Asia/Ho_Chi_Minh', 'thiết lập riêng của cơ sở dữ liệu còn nguyên');
  assert.equal(stage.sql("select pg_get_userbyid(datdba) from pg_database where datname = 'app'"), 'app_ghi');
  const [folder] = fs.readdirSync(stage.root).filter((f) => f.startsWith('khoi-phuc-'));
  assert.equal(fs.readFileSync(path.join(stage.root, folder, 'tai-len', 'hồ sơ.txt'), 'utf8'), 'tệp giả 2');
});

test('khôi phục khi cơ sở dữ liệu còn đó: gõ sai tên thì dừng; app đang nối thì chưa đổi; đổi rồi bản cũ còn nguyên',async () => {
  stage.sql("insert into khach (x) values ('ghi sau khi sao lưu')");
  await assert.rejects(restore({ ...input('restore'), ask: async () => 'cua-hang-khac', say: () => {} }), /không khớp, chưa làm gì/);
  const own = input('restore');
  const app = new own.pg.Client({ connectionString: stage.url });
  await app.connect();
  const said = [];
  const steps = [async () => 'cua-hang', async () => 'DOI CHO', async () => { await app.end(); return 'DOI CHO'; }];
  const r = await restore({ ...own, ask: () => steps.shift()(), say: (t) => said.push(t) });
  printed += said.join('\n') + r.text;
  assert.match(said.at(-1), /Chưa đổi được.*còn đang có người nối/);
  const [, old] = /tên "(app_cu_\d+)"/.exec(r.text);
  const late = "select count(*) from khach where x = 'ghi sau khi sao lưu'";
  assert.deepEqual([stage.sql(late), stage.sql(late, old)], ['0', '1']);
});

test('bản rác có phiếu trông như thật: khôi phục thử không đạt, không lộ dữ liệu; ★ bản ghi giờ quá khứ: ngừng dọn, bản tốt còn nguyên',async () => {
  const own = input();
  const good = tagged(await list(), 'phieu')[0];
  const junk = tmpDir('rac');
  write(junk, { 'app.dump': `rác ${PERSON}`, 'roles.sql': 'CREATE ROLE app_ghi;\nCREATE ROLE nhom;\n', 'files/tai-len/a': 'x' });
  const store = await openStore(own.machine, own.temp.secrets, { args: mount(junk, '/sao-luu') });
  const { id } = await store.sendFolder();
  await store.sendJson(['phieu', `cua-${id}`], 'phieu.json', { ...JSON.parse(await stage.restic(['dump', good.id, '/phieu.json'])), backup: id });
  const drill = cli('restore-drill', 'may-chu');
  assert.equal(drill.code, 1);
  assert.match(drill.text, /KHÔNG ĐẠT[\s\S]*pg_restore/);

  await stage.restic(['backup', '--stdin', '--stdin-filename', 'app.dump', '--host', 'cua-hang', '--tag', 'du-lieu', '--time', '2026-01-02 23:59:00'], 'rác');
  const count = (await list()).length;
  const pruned = cli('prune', 'phia-kho');
  assert.equal(pruned.code, 1);
  assert.match(pruned.text, /NGỪNG DỌN.*lệch quá 1 giờ/);
  assert.equal((await list()).length, count);
  const w = cli('watch', 'canh');
  assert.equal(w.code, 1);
  assert.match(w.text, /ngừng dọn/);
  assert.match(w.text, /khôi phục thử gần nhất không đạt/);
});

// Từ đây mỗi ca dùng một dự án riêng, không phụ thuộc nhau.
test('★ sao lưu đúng lúc nâng cấp đang viết lại bảng: chờ xong rồi mới chụp, không bảng nào thành rỗng', async () => {
  const cases = {
    'doi-cot': 'alter table khach alter column gia type numeric',
    'lam-rong': 'truncate khach; insert into khach select g, g from generate_series(1, 1000) g',
    'doi-bang': 'drop table aaa; create table moi (id int); insert into moi values (1)',
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = t.project(name, `create table aaa (id int); ${customers(1000)}`);
    const other = new (loadPg(stage.root).Client)({ connectionString: p.url });
    await other.connect();
    try {
      await other.query(`begin; lock table aaa in access exclusive mode; ${change}`);
      const running = backup({ ...t.input('backup', `${name}-may`), lock: { tries: 60, waitMs: 1000, pauseMs: 200 } });
      running.catch(() => {}); // lỗi được xét ở dưới, sau khi bên kia commit
      const waiting = `select count(*) from pg_stat_activity where datname = '${p.db}' and wait_event_type = 'Lock'`;
      for (const end = Date.now() + 30_000; stage.sql(waiting, 'postgres') === '0';) { assert.ok(Date.now() < end, 'sao lưu không hề chờ khóa'); await sleep(50); }
      await other.query('commit');
      await running;
    } finally { await other.end(); }
    const { tables } = t.newestTicket(name);
    assert.equal(tables['public.khach'].rows, '1000', name);
    assert.deepEqual(Object.keys(tables), name === 'doi-bang' ? ['public.khach', 'public.moi'] : ['public.aaa', 'public.khach']);
  }
});

test('bảng bị khóa mãi: thử đủ số lần rồi dừng, kho không có thêm bản nào', async () => {
  const p = t.project('khoa-mai', customers(3));
  const other = new (loadPg(stage.root).Client)({ connectionString: p.url });
  await other.connect();
  try {
    await other.query('begin; lock table khach in access exclusive mode');
    const guard = setTimeout(() => { other.query('commit').catch(() => {}); }, 15_000); // code sai thì chờ mãi: thả khóa để test còn kết thúc
    await assert.rejects(backup({ ...t.input('backup', 'khoa-mai-may'), lock: { tries: 2, waitMs: 200, pauseMs: 10 } }), /đang nâng cấp/);
    clearTimeout(guard);
  } finally { await other.end(); }
  assert.deepEqual(t.list('khoa-mai'), []);
});

test('tài khoản bị lọc dòng, bản chép đứt giữa chừng, ổ đĩa không đủ chỗ: không gửi gì', async () => {
  const p = t.project('thieu', `${customers(5)} alter table khach enable row level security; create role chi_doc login password '${SECRETS.db}'; grant pg_read_all_data to chi_doc;`);
  await assert.rejects(backup({ ...t.input('backup', 'thieu-may'), onDumped: (folder) => fs.truncateSync(path.join(folder, 'app.dump'), 100) }), /pg_restore/);
  await assert.rejects(backup({ ...t.input('backup', 'thieu-may'), free: () => 10n }), /không đủ chỗ/);
  const url = new URL(p.url);
  url.username = 'chi_doc';
  fs.writeFileSync(path.join(stage.dir, 'db-thieu'), url.href);
  await assert.rejects(backup(t.input('backup', 'thieu-may')), /không đủ quyền đọc mọi bảng/);
  assert.deepEqual(t.list('thieu'), []);
});

test('Postgres khôi phục thử: không mạng, có trần RAM, tự tắt khi hết hạn dù không ai dừng nó', async () => {
  // Hết hạn ngay lúc còn đang khởi tạo: khi đó tiến trình số 1 của container dễ nuốt mất tín hiệu tắt.
  await assert.rejects(blankCluster(postgresImage(17), { life: 1 }), /đã tắt/);
  const { command } = await blankCluster(postgresImage(17), { life: 20 });
  const name = command([])[2];
  const [network, memory] = runFile('docker', ['inspect', name, '--format', '{{.HostConfig.NetworkMode}} {{.HostConfig.Memory}}']).stdout.trim().split(' ');
  assert.deepEqual([network, Number(memory)], ['none', 1024 ** 3]);
  for (const end = Date.now() + 40_000; runFile('docker', ['inspect', name]).code === 0;) { assert.ok(Date.now() < end, 'hết hạn mà vẫn chạy'); await sleep(500); }
});

test('mọi thứ đã in ra không có khóa, mật khẩu, tên khách; không còn thư mục tạm hay container',() => {
  assert.deepEqual(stage.strays(), []);
  printed += t.said.join('\n');
  assert.ok(printed.length > 500);
  for (const leak of [...Object.values(SECRETS), encodeURIComponent(SECRETS.db), PERSON, 'rest:http', 'postgres://']) assert.ok(!printed.includes(leak), 'lộ một giá trị phải giấu');
});
