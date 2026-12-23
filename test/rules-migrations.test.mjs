import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule from '../core/rules/migrations.mjs';
import { commitAll, write } from './helpers.mjs';
import { branchRepo, compare, messages, runRule } from './run-rule.mjs';

const config = { migrations: [{ files: 'drizzle/*.sql', journal: 'drizzle/meta/_journal.json' }] };
const entry = (idx, tag) => ({ idx, version: '7', when: 1700000000000 + idx, tag, breakpoints: true });
const journal = (...entries) => ({ version: '7', dialect: 'postgresql', entries });
const SQL = 'CREATE TABLE "orders" (\n  "id" serial PRIMARY KEY,\n  "total" integer NOT NULL\n);\n';
const J = 'drizzle/meta/_journal.json';
const before = {
  'drizzle/0000_a.sql': SQL, 'drizzle/0001_b.sql': 'ALTER TABLE "orders" ADD "note" text;\n',
  [J]: journal(entry(0, '0000_a'), entry(1, '0001_b')),
};
const run = (after) => compare(rule, before, after, { config });

test('không khai migrations: chưa áp dụng, có lý do', async () => {
  const r = await compare(rule, {}, { 'a.sql': 'x' });
  assert.equal(r.status, 'not-applicable');
  assert.ok(r.reason);
});

test('sửa, xóa, đổi tên migration cũ: đỏ', async () => {
  const edited = await run({ 'drizzle/0000_a.sql': SQL.replace('integer', 'bigint') });
  assert.deepEqual(edited.findings.map((f) => f.file), ['drizzle/0000_a.sql']);
  assert.match(edited.findings[0].fix, /migration mới/);
  assert.match(messages((await run({ 'drizzle/0001_b.sql': null })).findings), /0001_b\.sql.*xóa/);
  const renamed = await run({ 'drizzle/0000_a.sql': null, 'drizzle/0000_z.sql': SQL });
  assert.match(messages(renamed.findings), /0000_a\.sql.*0000_z\.sql/);
  const moved = await run({ 'drizzle/0000_a.sql': null, 'cu/0000_a.sql': SQL });
  assert.equal(moved.status, 'fail', 'dời ra khỏi thư mục migration cũng là đổi');
});

test('thêm migration mới kèm mục mới ở cuối mục lục: xanh', async () => {
  const r = await run({
    'drizzle/0002_c.sql': 'SELECT 1;\n',
    [J]: journal(entry(0, '0000_a'), entry(1, '0001_b'), entry(2, '0002_c')),
  });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.notes, []);
});

test('mục lục: sửa, bớt, chèn giữa, xóa tệp, hỏng JSON đều đỏ', async () => {
  const red = async (value) => {
    const r = await run({ [J]: value });
    assert.equal(r.status, 'fail');
    assert.equal(r.findings[0].file, J);
    return messages(r.findings);
  };
  assert.match(await red(journal(entry(0, '0000_a'), { ...entry(1, '0001_b'), when: 5 })), /0001_b/);
  assert.match(await red(journal(entry(0, '0000_a'))), /0001_b/);
  await red(journal(entry(0, '0000_a'), entry(1, 'chen'), entry(1, '0001_b')));
  await red(null);
  await red('{');
  await red({ version: '7' });
});

test('mục mới có thời điểm không sau mọi mục cũ: đỏ, vì bản đã chạy các mục cũ sẽ bỏ qua nó', async () => {
  const add = (...entries) => run({ 'drizzle/0002_c.sql': "INSERT INTO orders VALUES (1);\n", [J]: journal(entry(0, '0000_a'), entry(1, '0001_b'), ...entries) });
  for (const when of [entry(1).when, entry(0).when - 5]) {
    const r = await add({ ...entry(2, '0002_c'), when });
    assert.equal(r.status, 'fail', String(when));
    assert.match(messages(r.findings), /"0002_c".*bỏ qua/);
    assert.match(r.findings[0].fix, /tạo lại/);
  }
  // Hai mục cùng mới, lộn thứ tự với nhau: nâng cấp một lượt thì cả hai vẫn chạy, nên chỉ nêu.
  const swapped = await add({ ...entry(2, '0002_c'), when: entry(9).when }, { ...entry(3, '0003_d'), when: entry(5).when });
  assert.equal(swapped.status, 'ok', messages(swapped.findings));
  assert.match(messages(swapped.notes), /"0003_d".*"0002_c"/);
  // Mục lục không ghi thời điểm, hay các mục cũ vốn đã lộn xộn: không suy đoán.
  assert.equal((await add({ idx: 2, tag: '0002_c' })).status, 'ok');
});

test('mục cũ ghi thời điểm ở tương lai: chỉ rõ phải ghi when sau mục đó, vì tạo lại không hết đỏ; ghi đúng vậy thì xanh', async () => {
  const future = Date.now() + 90 * 86_400_000;
  const old = [entry(0, '0000_a'), { ...entry(1, '0001_b'), when: future }];
  const add = (when) => compare(rule, { ...before, [J]: journal(...old) }, { 'drizzle/0002_c.sql': 'SELECT 1;\n', [J]: journal(...old, { ...entry(2, '0002_c'), when }) }, { config });
  const { fix, message } = (await add(Date.now())).findings[0];
  assert.match(message, /tương lai/);
  assert.match(fix, new RegExp(`when.*"0002_c".*${future + 1}`));
  assert.match(fix, /không sửa mục "0001_b"/i);
  assert.doesNotMatch(fix, /rồi tạo lại để/);
  assert.equal((await add(future + 1)).status, 'ok');
});

test('mục lục: chỉ đổi thứ tự trường, khoảng trắng hay phần đầu tệp thì không đỏ', async () => {
  const flip = (e) => Object.fromEntries(Object.entries(e).reverse());
  assert.equal((await run({ [J]: JSON.stringify(journal(flip(entry(0, '0000_a')), entry(1, '0001_b'))) })).status, 'ok');
  const header = await run({ [J]: { ...journal(entry(0, '0000_a'), entry(1, '0001_b')), version: '8' } });
  assert.equal(header.status, 'ok');
  assert.match(messages(header.notes), /phần đầu/);
});

test('migration vừa tạo trên chính nhánh này còn sửa được, ở cả hai chế độ', async () => {
  const root = branchRepo(before, config);
  write(root, { 'drizzle/0002_c.sql': 'SELECT 1;\n' });
  commitAll(root);
  write(root, { 'drizzle/0002_c.sql': 'SELECT 2;\n' });
  commitAll(root);
  assert.equal((await runRule(rule, root)).status, 'ok');
  assert.equal((await runRule(rule, root, { mode: 'fast' })).status, 'ok');
});

test('chỉ đổi kiểu xuống dòng: không đỏ', async () => {
  assert.equal((await run({ 'drizzle/0000_a.sql': SQL.replaceAll('\n', '\r\n') })).status, 'ok');
});

test('tệp SQL ngoài mẫu: không xét', async () => {
  const r = await compare(rule, { 'db/seed.sql': SQL }, { 'db/seed.sql': 'SELECT 1;\n' }, { config });
  assert.equal(r.status, 'ok');
});
