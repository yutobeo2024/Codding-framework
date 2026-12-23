// Luật postgres-tests trên Postgres thật: mỗi lần chạy một cơ sở dữ liệu trống, xong hay hỏng đều bỏ đi.
// Cần DATABASE_URL_TEST trỏ tới Postgres ở máy này; thiếu thì đỏ, không bỏ qua.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { loadPg } from '../core/lib/pg-temp.mjs';
import rule from '../core/rules/postgres-tests.mjs';
import { EXAMPLE, exampleRepo, runRule as runOnExample } from './feature-repo.mjs';
import { gone, tmpDir, write } from './helpers.mjs';
import { branchRepo, messages, runRule } from './run-rule.mjs';

const URL_TEST = process.env.DATABASE_URL_TEST;
const pg = loadPg(EXAMPLE);
// Phép thử có cơ sở dữ liệu gốc của riêng nó, để ca "cấu trúc cũ còn sót" không để lại gì trong cơ sở dữ liệu dùng chung.
const OWN = `goc_postgres_tests_${randomBytes(4).toString('hex')}`;
const ownUrl = () => { const u = new URL(URL_TEST); u.pathname = `/${OWN}`; return u.href; };

async function query(url, sql, values) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return (await c.query(sql, values)).rows; } finally { await c.end(); }
}
before(async () => {
  assert.ok(URL_TEST, 'cần DATABASE_URL_TEST trỏ tới một Postgres dành riêng cho test ở máy này');
  await query(URL_TEST, `create database ${OWN}`);
});
after(() => query(URL_TEST, `drop database if exists ${OWN} with (force)`));

const log = () => path.join(tmpDir('nhat-ky'), 'ten.txt');
/** Lệnh test giả: ghi tên cơ sở dữ liệu nó thấy, dựng bảng như một migration, rồi làm tiếp phần after. */
const script = (file, more = '') => `import fs from 'node:fs';
import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL_TEST });
await c.connect();
fs.appendFileSync(${JSON.stringify(file)}, (await c.query('select current_database() n')).rows[0].n + '\\n');
await c.query('create table loans (id int)');
${more}
await c.end();
`;
function repo(code, { linked = true } = {}) {
  const root = branchRepo({ '.gitignore': 'node_modules\n', 'package.json': '{"type":"module"}', 'a.pg.test.ts': 'x', 'chay.mjs': code }, { packages: [{ path: '.', test: 'node chay.mjs' }] });
  if (linked) fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  return root;
}
async function check(root, { url = ownUrl(), timeoutMs } = {}) {
  process.env.DATABASE_URL_TEST = url;
  try {
    const r = await runRule(timeoutMs ? { ...rule, run: (ctx) => rule.run(ctx, { timeoutMs }) } : rule, root);
    return { ...r, text: messages(r.findings), noteText: messages(r.notes) };
  } finally { process.env.DATABASE_URL_TEST = URL_TEST; }
}
const names = (file) => fs.readFileSync(file, 'utf8').trim().split('\n');
/** Chỉ hỏi đúng những tên lệnh test đã thấy: phép kiểm khác có thể đang chạy cùng lúc. */
const alive = (list) => query(URL_TEST, 'select datname from pg_database where datname = any($1)', [list]);

test('chạy hai lần liền: lần sau không thấy cấu trúc của lần trước, cơ sở dữ liệu gốc không bị đụng, đồ tạm được bỏ', async () => {
  const file = log();
  const root = repo(script(file));
  for (let i = 0; i < 2; i++) {
    const r = await check(root);
    assert.equal(r.status, 'ok', r.text);
  }
  assert.equal(new Set(names(file)).size, 2);
  for (const n of names(file)) assert.match(n, /^harness_pgtest_/);
  assert.deepEqual(await alive(names(file)), []);
  assert.deepEqual(await query(ownUrl(), "select relname from pg_class where relname = 'loans'"), []);
});

test('test hỏng: đỏ, nói test chạy trên cơ sở dữ liệu trống, và vẫn dọn', async () => {
  const file = log();
  const r = await check(repo(script(file, "throw new Error('hỏng thật');")));
  assert.equal(r.status, 'fail');
  assert.match(r.text, /hỏng thật/);
  assert.match(r.findings[0].fix, /cơ sở dữ liệu trống/);
  assert.deepEqual(await alive(names(file)), []);
});

test('quá giờ: đỏ, dừng cả tiến trình con còn giữ kết nối, và vẫn dọn', async () => {
  const file = log();
  const pid = `${file}.pid`;
  const root = repo(`import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, ['con.mjs']);\n`);
  write(root, { 'con.mjs': script(file, `fs.writeFileSync(${JSON.stringify(pid)}, String(process.pid)); await new Promise((r) => setTimeout(r, 40000));`) });
  const r = await check(root, { timeoutMs: 8000 });
  assert.match(r.text, /chạy quá/);
  assert.ok(await gone(Number(fs.readFileSync(pid, 'utf8'))), 'tiến trình con vẫn chạy tiếp');
  assert.deepEqual(await alive(names(file)), []);
});

test('không tạo được cơ sở dữ liệu tạm: đỏ, chỉ đúng chỗ, không lộ mật khẩu; lệnh test không chạy', async () => {
  const file = log();
  const r = await check(repo(script(file)), { url: ['postgres://nguoi', ':matkhaugia', '@127.0.0.1:1/x'].join('') });
  assert.equal(r.status, 'fail');
  assert.match(r.text, /không tạo được cơ sở dữ liệu tạm.*ECONNREFUSED/);
  assert.match(r.findings[0].fix, /quyền tạo cơ sở dữ liệu/);
  assert.doesNotMatch(JSON.stringify(r), /matkhaugia/);
  assert.ok(!fs.existsSync(file));
});

test('app mẫu thật: xanh trên cơ sở dữ liệu tạm, không dùng tới cơ sở dữ liệu gốc', async () => {
  process.env.DATABASE_URL_TEST = ownUrl();
  try {
    const r = await runOnExample(rule, exampleRepo());
    assert.equal(r.status, 'ok', messages(r.findings));
    assert.doesNotMatch(messages(r.notes), /chạy thẳng/);
  } finally { process.env.DATABASE_URL_TEST = URL_TEST; }
  assert.deepEqual(await query(ownUrl(), "select relname from pg_class where relname in ('loans', 'devices')"), []);
});

test('repo không cài pg thì không tạo được bản tạm: chạy thẳng như cũ và nói ra', async () => {
  const r = await check(repo('process.exit(0);\n', { linked: false }));
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.noteText, /chạy thẳng trên cơ sở dữ liệu trong DATABASE_URL_TEST.*pg/);
});
