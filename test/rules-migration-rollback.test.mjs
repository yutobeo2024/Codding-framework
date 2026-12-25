// Nâng cấp thử trên Postgres thật. App giả nhỏ, sổ migration bỏ qua mục có thời điểm cũ hơn mục đã chạy, y như Drizzle.
// Cần DATABASE_URL_TEST trỏ tới Postgres ở máy này; thiếu thì đỏ, không bỏ qua, vì bỏ qua là báo đạt cho phần chưa kiểm.
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { pickOldVersion } from '../core/lib/old-version.mjs';
import { changedRows, leftoverMessage, loadPg, urlProblem } from '../core/lib/pg-temp.mjs';
import { tableFates } from '../core/lib/sql-schema.mjs';
import { sqlStatements } from '../core/lib/sql.mjs';
import rule from '../core/rules/migration-rollback.mjs';
import { sqlHash } from '../core/rules/migration-safety.mjs';
import { EXAMPLE, exampleRepo, runRule as runOnExample } from './feature-repo.mjs';
import { CONFIG, commitAll, gitIn, gone, makeRepo, tmpDir, write } from './helpers.mjs';
import { messages, runRule } from './run-rule.mjs';

const URL_TEST = process.env.DATABASE_URL_TEST;
before(() => assert.ok(URL_TEST, 'cần DATABASE_URL_TEST trỏ tới một Postgres dành riêng cho test ở máy này'));

const MIGRATE = { apply: 'node db/migrate.mjs', seed: 'node db/seed.mjs', pgTest: 'node db/pg-test.mjs', released: 'v*' };
const config = (more = {}) => ({
  packages: [{ path: '.', testFast: 'node db/fast.mjs' }],
  migrations: [{ files: 'drizzle/*.sql', journal: 'drizzle/meta/_journal.json' }],
  heavy: { paths: ['db/**'], migrate: MIGRATE }, ...more,
});
const CONNECT = "import pg from 'pg';\nconst c = new pg.Client({ connectionString: process.env.DATABASE_URL_TEST });\nawait c.connect();\n";
const USE = (column) => `export async function use(query) {
  await query("insert into loans (id, device, due_on) values (1, 1, date '2026-03-01' + 14)");
  await query('select due_on${column ? `, ${column}` : ''} from loans');
}
`;
const FILES = {
  '.gitignore': 'node_modules\n',
  'package.json': '{"type":"module"}',
  'drizzle/0000_init.sql': "create table devices (id int primary key, name text);\ncreate table loans (id int primary key, device int references devices, borrowed_on date default '2026-03-01', due_on date, old_note text);\ncreate table rooms (id int);\n",
  'drizzle/meta/_journal.json': '{"entries":[{"tag":"0000_init","when":100}]}',
  'db/migrate.mjs': `import fs from 'node:fs';\n${CONNECT}await c.query('create schema if not exists so; create table if not exists so.da_chay (at int)');
const last = (await c.query('select coalesce(max(at), 0) m from so.da_chay')).rows[0].m;
for (const e of JSON.parse(fs.readFileSync('drizzle/meta/_journal.json', 'utf8')).entries) {
  if (e.when <= last) continue;
  await c.query(fs.readFileSync('drizzle/' + e.tag + '.sql', 'utf8'));
  await c.query('insert into so.da_chay values ($1)', [e.when]);
}
await c.end();
`,
  'db/seed.mjs': `${CONNECT}await c.query("insert into devices values (1, 'Máy'), (2, 'Máy'); insert into loans (id, device, due_on) values (1, 1, '2026-03-15'), (2, 2, null)");\nawait c.end();\n`,
  // Khóa cố định: chạy trên cơ sở dữ liệu đã có dữ liệu giả thì trùng khóa, là đỏ oan.
  'db/pg-test.mjs': `import { use } from './use.mjs';\n${CONNECT}await c.query("insert into devices values (1, 'x')");\nawait use((q) => c.query(q));\nawait c.end();\n`,
  'db/fast.mjs': `import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { use } from './use.mjs';
if (process.env.DATABASE_URL_TEST) throw new Error('test nhanh không được thấy Postgres');
const db = new PGlite();
for (const e of JSON.parse(fs.readFileSync('drizzle/meta/_journal.json', 'utf8')).entries) await db.exec(fs.readFileSync('drizzle/' + e.tag + '.sql', 'utf8'));
await db.exec("insert into devices values (1, 'x')");
await use((q) => db.query(q));
process.exit(0);
`,
  'db/use.mjs': USE('old_note'),
};

const entry = (tag, when) => ({ tag, when });
const journal = (...entries) => JSON.stringify({ entries: [entry('0000_init', 100), ...entries] });

/** Repo trên main đã có heavy.migrate, đang ở nhánh feat/x. */
function repo(files = FILES, more = {}) {
  const root = makeRepo(files, config(more));
  fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  return root;
}
function addMigration(root, sql, { tag = '0001_moi', when = 200, entries } = {}) {
  write(root, { [`drizzle/${tag}.sql`]: sql, 'drizzle/meta/_journal.json': journal(...(entries ?? [entry(tag, when)])) });
  commitAll(root);
}
async function check(root) {
  const r = await runRule(rule, root);
  return { ...r, text: messages(r.findings), noteText: messages(r.notes) };
}
async function trial(sql) {
  const root = repo();
  addMigration(root, sql);
  return check(root);
}

const pg = loadPg(EXAMPLE);
async function tempNames() {
  const c = new pg.Client({ connectionString: URL_TEST });
  await c.connect();
  try { return (await c.query("select datname from pg_database where datname like 'harness\\_thu\\_%'")).rows.map((r) => r.datname); } finally { await c.end(); }
}

test('chỉ thêm: xanh, ghi rõ so với bản nào và bảng nào chưa có dữ liệu; dọn sạch đồ thử, thư viện còn nguyên', async () => {
  const had = await tempNames();
  const root = repo();
  addMigration(root, 'alter table loans add column note text; create table fees (id int); create index x on loans (due_on);');
  const r = await check(root);
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.noteText, /chưa có thẻ phát hành.*chỉ chứng minh được là lùi được một PR/);
  assert.match(r.noteText, /chưa có dữ liệu giả.*rooms/);
  assert.deepEqual((await tempNames()).filter((n) => !had.includes(n)), []);
  assert.ok(!fs.existsSync(path.join(root, '.harness-moc')));
  assert.ok(createRequire(path.join(EXAMPLE, 'package.json')).resolve('pg'));
  assert.equal(gitIn(root, 'status', '--porcelain'), '');
});

test('không nâng cấp được trên bảng đã có dữ liệu: đỏ, dù dựng từ trắng vẫn chạy', async () => {
  assert.match((await trial('alter table loans add column place text not null;')).text, /không chạy được trên bảng đã có dữ liệu/);
  assert.match((await trial('alter table devices add unique (name);')).text, /không chạy được trên bảng đã có dữ liệu/);
});

test('mất dòng, sửa nội dung cũ: đỏ, nêu bảng và số dòng', async () => {
  assert.match((await trial('delete from loans;')).text, /bảng "loans": 2 trên 2 dòng cũ/);
  assert.match((await trial("update loans set due_on = '2026-01-01' where due_on is null;")).text, /bảng "loans": 1 trên 2 dòng cũ/);
});

test('bản đang chạy hỏng trên cấu trúc mới: đỏ và nói là không lùi được', async () => {
  for (const sql of ['alter table loans rename column due_on to due_date;', 'alter table loans add constraint short check (due_on - borrowed_on <= 7) not valid;']) {
    const { text } = await trial(sql);
    assert.match(text, /chạy sai trên cấu trúc mới \(test nhanh/, sql);
    assert.match(text, /chạy sai trên cấu trúc mới \(test Postgres/, sql);
  }
});

test('migration bị bỏ qua vì thời điểm cũ hơn cái đã chạy: đỏ', async () => {
  const root = repo({ ...FILES, 'drizzle/0001_truoc.sql': 'alter table loans add column a text;', 'drizzle/meta/_journal.json': journal(entry('0001_truoc', 300)) });
  addMigration(root, 'alter table loans add column b text;', { tag: '0002_sau', entries: [entry('0001_truoc', 300), entry('0002_sau', 200)] });
  assert.match((await check(root)).text, /migration bị bỏ qua[\s\S]*thiếu ở bản nâng cấp: cột public\.loans\.b/);
});

test('lệnh sửa dữ liệu đã được duyệt đúng mã băm: in số dòng thay cho đỏ', async () => {
  const sql = "update loans set due_on = '2026-01-01' where due_on is null;";
  const exception = { rule: 'migration-safety', file: 'drizzle/0001_moi.sql', sha256: sqlHash(sql), reason: 'bù hạn trả', expires: '2099-01-01', approvedBy: 'chủ dự án' };
  const root = repo(FILES, { exceptions: [exception] });
  addMigration(root, sql);
  const r = await check(root);
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.noteText, /1 trên 2 dòng cũ.*đã được duyệt/);
  addMigration(root, `${sql}\nupdate loans set old_note = 'x';`);
  assert.equal((await check(root)).status, 'fail', 'thêm lệnh thì lời duyệt cũ hết tác dụng');
});

test('duyệt đổi tên bảng không phải là duyệt xóa bảng; chỉ đổi tên thì nói rõ dòng cũ còn đủ', async () => {
  const rename = 'alter table loans rename to loans_old;\ncreate table loans_moi (id int primary key, device int, due_on date, old_note text);\ncreate view loans as select * from loans_moi;';
  const drop = 'drop table loans_old;';
  const allow = (file, sql) => ({ rule: 'migration-safety', file: `drizzle/${file}.sql`, sha256: sqlHash(sql), reason: 'x', expires: '2099-01-01', approvedBy: 'chủ dự án' });
  const root = repo(FILES, { exceptions: [allow('0001_ten', rename), allow('0002_xoa', `${drop}\n`)] });
  write(root, { 'drizzle/0001_ten.sql': rename, 'drizzle/meta/_journal.json': journal(entry('0001_ten', 200)) });
  commitAll(root);
  const renamed = await check(root);
  assert.equal(renamed.status, 'ok', renamed.text);
  assert.match(renamed.noteText, /bảng "loans" đổi tên thành "loans_old", còn đủ 2 dòng cũ, do lệnh đã được duyệt/);

  const both = { 'drizzle/meta/_journal.json': journal(entry('0001_ten', 200), entry('0002_xoa', 300)) };
  write(root, { ...both, 'drizzle/0002_xoa.sql': drop });
  commitAll(root);
  const sneaky = await check(root);
  assert.equal(sneaky.status, 'fail', sneaky.noteText);
  assert.match(sneaky.text, /bảng "loans" \(đã đổi tên thành "loans_old"\) mất cùng 2 dòng/);

  write(root, { 'drizzle/0002_xoa.sql': `${drop}\n` });
  commitAll(root);
  const allowed = await check(root);
  assert.equal(allowed.status, 'ok', allowed.text);
  assert.match(allowed.noteText, /mất cùng 2 dòng, do lệnh đã được duyệt/);
});

test('số phận của bảng cũ: theo tên mới, lệnh xóa nào, đã duyệt chưa; dựng lại bảng cùng tên vẫn tính là đã xóa', () => {
  const fate = (list) => tableFates(list.flatMap(([sql, approved]) => sqlStatements(sql).map(({ tokens }) => ({ tokens, approved }))), ['a', 'app.b']);
  assert.deepEqual(fate([]).get('a'), { now: 'a', renameApproved: true, dropApproved: null });
  assert.deepEqual(fate([['alter table a rename to x', true], ['alter table x rename to y', false]]).get('a'), { now: 'y', renameApproved: false, dropApproved: null });
  assert.deepEqual(fate([['alter table app.b rename to c; drop table if exists app.c cascade', true]]).get('app.b'), { now: 'app.c', renameApproved: true, dropApproved: true });
  assert.equal(fate([['create table n (id int); drop table a; alter table n rename to a; drop table a', false]]).get('a').dropApproved, false);
  assert.equal(fate([['drop table a', true], ['create table a (id int); drop table a', false]]).get('a').dropApproved, true);
});

test('bỏ dùng cột rồi xóa cột: cùng một lần phát hành thì đỏ, ở lần sau thì xanh', async () => {
  const root = repo();
  gitIn(root, 'tag', 'v1');
  gitIn(root, 'switch', '-q', 'main');
  write(root, { 'db/use.mjs': USE(null) });
  commitAll(root, 'bỏ dùng cột old_note');
  gitIn(root, 'switch', '-q', '-C', 'feat/x');
  addMigration(root, 'alter table loans drop column old_note;');
  const same = await check(root);
  assert.match(same.text, /bản phát hành v1 chạy sai trên cấu trúc mới/);
  // Thẻ cùng giây thì không biết cái nào sau, nên ghi rõ giờ.
  write(root, {});
  process.env.GIT_COMMITTER_DATE = '2099-01-01T00:00:00Z';
  try { gitIn(root, '-c', 'tag.gpgSign=false', 'tag', '-a', '-m', 'v2', 'v2', 'main'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  const next = await check(root);
  assert.equal(next.status, 'ok', next.text);
  assert.match(next.reason, /bản phát hành v2/);
});

test('thẻ phát hành đã chứa chính migration đang xét: bỏ qua, so với thẻ trước đó và nói ra', async () => {
  const root = repo();
  gitIn(root, 'tag', 'v1.0.0');
  addMigration(root, 'alter table loans rename column old_note to note;');
  // Bản mới tự sửa theo cột mới, nên so nó với chính nó thì lúc nào cũng xanh.
  write(root, { 'db/use.mjs': USE('note') });
  commitAll(root);
  process.env.GIT_COMMITTER_DATE = '2099-01-01T00:00:00Z';
  try { gitIn(root, '-c', 'tag.gpgSign=false', 'tag', '-a', '-m', 'v1.1.0', 'v1.1.0'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  const r = await check(root);
  assert.match(r.text, /bản phát hành v1\.0\.0 chạy sai trên cấu trúc mới/, r.reason);
  assert.match(r.noteText, /bỏ qua thẻ v1\.1\.0 vì đã chứa migration đang xét/);

  gitIn(root, 'tag', '-d', 'v1.0.0');
  assert.match(pickOldVersion(root, gitIn(root, 'rev-parse', 'main'), 'v*', ['drizzle/0001_moi.sql']).note, /bỏ qua thẻ v1\.1\.0.*chỉ chứng minh được là lùi được một PR/);
});

test('test của bản cũ hỏng sẵn, không do migration: chưa kiểm được kèm lý do, không đổ cho migration', async () => {
  // Tệp sinh ra bị git bỏ qua nên bản chép không có, như mã do Prisma sinh.
  const ignored = { '.gitignore': 'node_modules\nsinh-ra.mjs\n' };
  const fast = repo({ ...FILES, ...ignored, 'db/fast.mjs': "await import('../sinh-ra.mjs');\nprocess.exit(0);\n" });
  write(fast, { 'sinh-ra.mjs': 'export {};\n' });
  addMigration(fast, 'alter table loans add column note text;');
  const a = await check(fast);
  assert.equal(a.status, 'unchecked', a.text);
  assert.match(a.reason, /test nhanh của bản ở nhánh chính hỏng sẵn trên cấu trúc cũ/);
  assert.match(a.noteText, /sinh-ra\.mjs/);
  assert.ok(!fs.existsSync(path.join(fast, '.harness-moc')), 'bản chép đối chứng cũng phải được dọn');

  // Test Postgres hỏng sẵn, mà test nhanh lại hỏng thật vì migration: vẫn đỏ, và nói cả phần chưa kiểm được.
  const both = repo({ ...FILES, 'db/pg-test.mjs': "throw new Error('hỏng từ trước');\n" });
  addMigration(both, 'alter table loans rename column old_note to note;');
  const b = await check(both);
  assert.equal(b.status, 'fail');
  assert.match(b.text, /test nhanh của nó/);
  assert.doesNotMatch(b.text, /test Postgres của nó/);
  assert.match(b.noteText, /test Postgres của bản ở nhánh chính hỏng sẵn trên cấu trúc cũ[\s\S]*hỏng từ trước/);
});

test('test ở bản phát hành hỏng sẵn: nói thẳng phải phát hành bản vá test trước, và làm đúng vậy thì đạt', async () => {
  const root = makeRepo({ ...FILES, 'db/fast.mjs': "throw new Error('test này hỏng từ khi phát hành');\n" }, config());
  fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  gitIn(root, 'tag', 'v1.0.0');
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  write(root, { 'db/fast.mjs': FILES['db/fast.mjs'] });
  addMigration(root, 'alter table loans add column note text;');
  const stuck = await check(root);
  assert.equal(stuck.status, 'unchecked', stuck.text);
  for (const text of [stuck.reason, stuck.noteText]) assert.match(text, /phát hành riêng bản vá test trước.*thẻ mới.*rồi mới thêm migration/);
  assert.match(stuck.noteText, /sửa test ở nhánh này không có tác dụng/);

  gitIn(root, 'switch', '-q', 'main');
  write(root, { 'db/fast.mjs': FILES['db/fast.mjs'] });
  commitAll(root);
  gitIn(root, 'tag', 'v1.0.1');
  gitIn(root, 'switch', '-q', '-c', 'feat/y');
  addMigration(root, 'alter table loans add column note text;');
  const r = await check(root);
  assert.equal(r.status, 'ok', `${r.text}\n${r.noteText}`);
  assert.match(r.reason, /v1\.0\.1/);
});

test('hai thẻ phát hành cùng một giây: lấy số phiên bản cao hơn, 1.0.10 đứng sau 1.0.9', () => {
  const root = makeRepo(FILES, config());
  for (const tag of ['v1.0.2', 'v1.0.9', 'v1.0.10']) {
    gitIn(root, 'tag', tag);
    assert.equal(pickOldVersion(root, gitIn(root, 'rev-parse', 'HEAD'), 'v*').tag, tag);
  }
  for (const tag of ['v1.0.10-rc.1', 'v1.0.10-beta']) gitIn(root, 'tag', tag);
  assert.equal(pickOldVersion(root, gitIn(root, 'rev-parse', 'HEAD'), 'v*').tag, 'v1.0.10', 'bản thử không thắng bản chính');
});

test('đồ thử có từ trước: nói có thể của lần kiểm đang chạy, không xui xóa', () => {
  assert.match(leftoverMessage(['a', 'b']), /có thể của lần kiểm đang chạy.*máy không tự xóa: a, b$/);
});

test('còn sót từ lần bị ngắt: nêu tên, không tự xóa', async () => {
  const root = repo();
  write(root, { '.gitignore': 'node_modules\n.harness-moc\n', '.harness-moc/cu/a.txt': 'x' });
  addMigration(root, 'alter table loans add column note text;');
  const r = await check(root);
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.noteText, /còn sót.*\.harness-moc\/cu/);
  assert.ok(fs.existsSync(path.join(root, '.harness-moc/cu/a.txt')));
});

test('chưa thử được thì không bao giờ là đạt', async () => {
  const empty = repo({ ...FILES, 'db/seed.mjs': '' });
  addMigration(empty, 'alter table loans add column note text;');
  assert.match((await check(empty)).reason, /không ghi dòng nào/);

  const root = repo();
  addMigration(root, 'alter table loans add column note text;');
  const withUrl = async (url) => {
    if (url) process.env.DATABASE_URL_TEST = url; else delete process.env.DATABASE_URL_TEST;
    try { return await check(root); } finally { process.env.DATABASE_URL_TEST = URL_TEST; }
  };
  assert.equal((await withUrl(null)).status, 'unchecked');
  const far = await withUrl('postgres://u:mat-khau-that@db.example.invalid/app');
  assert.match(far.text, /trỏ sang máy khác/);
  assert.doesNotMatch(far.text, /mat-khau-that|example\.invalid/);
});

test('.env ở gốc repo có địa chỉ thật: mọi lệnh vẫn chỉ nối tới cơ sở dữ liệu thử, dù code ưu tiên DATABASE_URL', async () => {
  const log = path.join(tmpDir('nhat-ky'), 'da-noi.txt');
  // Địa chỉ giả, không tồn tại. Gặp nó thì lệnh chỉ ghi lại rồi thoát, không nối.
  const head = `import { appendFileSync } from 'node:fs';
try { process.loadEnvFile('.env'); } catch { /* bản chép không có tệp này */ }
const url = process.env.DATABASE_URL ?? process.env.DATABASE_URL_TEST;
appendFileSync(${JSON.stringify(log)}, new URL(url).pathname.replace(/_[0-9a-f]{8}$/, '') + '\\n');
if (url.includes('CSDL-THAT')) process.exit(0);
`;
  const useUrl = (file) => head + FILES[file].replace('process.env.DATABASE_URL_TEST', 'url');
  const root = repo({ ...FILES, '.gitignore': 'node_modules\n.env\n', 'db/migrate.mjs': useUrl('db/migrate.mjs'), 'db/seed.mjs': useUrl('db/seed.mjs'), 'db/pg-test.mjs': useUrl('db/pg-test.mjs') });
  write(root, { '.env': 'DATABASE_URL=postgres://gia@127.0.0.1:1/CSDL-THAT\n' });
  addMigration(root, 'alter table loans add column note text;');
  const r = await check(root);
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['cu', 'cu', 'cu', 'trang', 'trang'].map((n) => `/harness_thu_${n}`));
  assert.equal(r.status, 'ok', r.text);
});

test('lệnh treo: hết giờ thì dọn cả tiến trình con, không để nó giữ cơ sở dữ liệu thử', async () => {
  const pid = path.join(tmpDir('nhat-ky'), 'ma.txt');
  const child = `require("fs").writeFileSync(${JSON.stringify(pid)}, String(process.pid)); setTimeout(() => {}, 30000)`;
  const root = repo({ ...FILES, 'db/seed.mjs': `import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, ['-e', ${JSON.stringify(child)}]);\n` });
  addMigration(root, 'alter table loans add column note text;');
  const r = await runRule({ ...rule, run: (ctx) => rule.run(ctx, { timeoutMs: 6000 }) }, root);
  assert.match(messages(r.findings), /seed\.mjs" chạy quá/);
  assert.ok(await gone(Number(fs.readFileSync(pid, 'utf8'))), 'tiến trình con vẫn chạy tiếp');
});

test('không có gì để thử thì nói đúng như vậy', async () => {
  const plain = makeRepo(FILES, { ...CONFIG, ...config(), heavy: { paths: ['db/**'] } });
  assert.equal((await check(plain)).status, 'not-applicable');
  const same = repo();
  write(same, { 'db/use.mjs': USE(null) });
  commitAll(same);
  assert.deepEqual([(await check(same)).status, (await check(same)).reason], ['ok', 'không có migration mới']);
  const many = repo({ ...FILES, 'apps/a/package.json': '{}' }, { packages: [{ path: 'apps/a' }] });
  addMigration(many, 'alter table loans add column note text;');
  assert.match((await check(many)).reason, /package nằm ngoài gốc/);
});

test('địa chỉ: chỉ nhận máy này, kể cả khi tham số host giấu ở cuối', () => {
  for (const ok of ['postgres://a@localhost:5432/x', 'postgresql://127.0.0.1/x', 'postgres://a:b@[::1]:5432/x']) assert.equal(urlProblem(ok), null, ok);
  for (const bad of ['postgres://10.0.0.5/x', 'postgres://localhost/x?host=db.example.invalid', 'postgres:///x', 'postgres://localhost.example.invalid/x', 'mysql://localhost/x', 'x']) assert.ok(urlProblem(bad), bad);
});

test('so dòng cũ: thêm dòng, thêm cột, đổi thứ tự thì không tính; hai dòng giống nhau mất một thì tính', () => {
  const table = (columns, ...rows) => new Map([['t', { columns, rows }]]);
  const old = table(['a'], { a: '1' }, { a: '1' }, { a: null });
  assert.deepEqual(changedRows(old, table(['a', 'b'], { a: null, b: '1' }, { a: '1', b: '2' }, { a: '9', b: '9' }, { a: '1', b: null })), []);
  assert.deepEqual(changedRows(old, table(['a'], { a: '1' }, { a: null })), [{ table: 't', changed: 1, gone: false }]);
  assert.deepEqual(changedRows(old, new Map()), [{ table: 't', changed: 3, gone: true }]);
});

test('app mẫu thật: thêm cột thì xanh; siết hạn mượn còn 7 ngày thì đỏ', async () => {
  const root = exampleRepo();
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  const file = path.join(root, 'drizzle/meta/_journal.json');
  const meta = JSON.parse(fs.readFileSync(file, 'utf8'));
  meta.entries.push({ ...meta.entries[0], idx: 1, when: meta.entries[0].when + 1000, tag: '0001_x' });
  write(root, { 'drizzle/meta/_journal.json': meta, 'drizzle/0001_x.sql': 'ALTER TABLE "loans" ADD COLUMN "note" text;' });
  const good = await runOnExample(rule, root);
  assert.equal(good.status, 'ok', messages(good.findings));
  write(root, { 'drizzle/0001_x.sql': 'ALTER TABLE "loans" ADD CONSTRAINT "short" CHECK ("due_on" - ("borrowed_at" at time zone \'Asia/Ho_Chi_Minh\')::date <= 7) NOT VALID;' });
  assert.match(messages((await runOnExample(rule, root)).findings), /chạy sai trên cấu trúc mới \(test nhanh/);
});
