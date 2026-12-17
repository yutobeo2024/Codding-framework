import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule, { countLines } from '../core/rules/max-lines.mjs';
import { commitAll, gitIn, lines, makeRepo, write } from './helpers.mjs';
import { branchRepo, compare, messages, runRule } from './run-rule.mjs';

// Mỗi dòng một khác để git dò được đổi tên.
const long = (n) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n');

test('đếm dòng: CRLF như LF; dòng cuối không xuống dòng vẫn tính', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\r\nb\r\n'), 2);
  assert.equal(countLines('a\nb'), 2);
  assert.equal(countLines('a\n\n'), 2);
});

test('tệp mới: 401 dòng đỏ, 400 dòng xanh, cả CRLF và không có dòng trống cuối', async () => {
  const r = await compare(rule, {}, {
    'src/dài 401.ts': lines(401),
    'src/crlf401.ts': lines(401).replaceAll('\n', '\r\n'),
    'src/khong-cuoi401.ts': long(401),
    'src/ok400.ts': lines(400),
    'src/ok-crlf.ts': lines(400).replaceAll('\n', '\r\n'),
    'src/ok-khong-cuoi.ts': long(400),
  });
  assert.deepEqual(r.findings.map((f) => f.file).sort(), ['src/crlf401.ts', 'src/dài 401.ts', 'src/khong-cuoi401.ts']);
  assert.match(r.findings[0].message, /401 dòng.*400/);
  assert.match(r.findings[0].fix, /nghiệp vụ/);
});

test('tệp đang trong hạn mà vượt hạn: đỏ', async () => {
  assert.equal((await compare(rule, { 'a.ts': long(399) }, { 'a.ts': long(401) })).status, 'fail');
});

test('tệp vốn quá dài: thêm 1 dòng đỏ, bớt 1 dòng xanh, giữ nguyên số dòng xanh', async () => {
  const before = { 'a.py': long(5000) };
  const red = await compare(rule, before, { 'a.py': long(5001) });
  assert.match(messages(red.findings), /5001 dòng.*5000/);
  assert.equal((await compare(rule, before, { 'a.py': long(4999) })).status, 'ok');
  assert.equal((await compare(rule, before, { 'a.py': long(5000).replace('v7 ', 'doi ') })).status, 'ok');
});

test('tệp quá dài chỉ đổi tên, kể cả sang package khác: xanh; đổi tên kèm thêm dòng: đỏ', async () => {
  const before = { 'packages/a/x.ts': long(900) };
  assert.equal((await compare(rule, before, { 'packages/a/x.ts': null, 'packages/b/y.ts': long(900) })).status, 'ok');
  assert.equal((await compare(rule, before, { 'packages/a/x.ts': null, 'packages/b/y.ts': long(901) })).status, 'fail');
});

test('không tính: tệp test, migration, mã máy sinh, tệp không phải mã nguồn', async () => {
  const r = await compare(rule, {}, {
    'src/a.test.ts': lines(500), 'drizzle/0001.sql': lines(900), 'src/api.generated.ts': lines(900),
    'README.md': lines(900), 'pnpm-lock.yaml': lines(900), 'data.json': lines(900),
  });
  assert.equal(r.status, 'ok');
});

test('đổi tên từ chỗ không tính sang mã nguồn thì tính như tệp mới', async () => {
  const r = await compare(rule, { 'src/a.generated.ts': long(900) }, { 'src/a.generated.ts': null, 'src/a.ts': long(900) });
  assert.equal(r.status, 'fail');
});

test('repo tự đặt hạn; tệp cũ không bị chạm thì không đỏ', async () => {
  const config = { maxLines: { limit: 10 } };
  assert.equal((await compare(rule, { 'cu.ts': lines(50) }, { 'moi.ts': lines(10) }, { config })).status, 'ok');
  assert.equal((await compare(rule, {}, { 'moi.ts': lines(11) }, { config })).status, 'fail');
});

test('xóa tệp dài: xanh', async () => {
  assert.equal((await compare(rule, { 'a.ts': long(900) }, { 'a.ts': null })).status, 'ok');
});

test('--fast: bản đã add dài mà bản ngoài đĩa ngắn vẫn đỏ, và ngược lại', async () => {
  const root = branchRepo({ 'a.ts': 'x\n' });
  write(root, { 'a.ts': lines(401) });
  gitIn(root, 'add', '-A');
  write(root, { 'a.ts': 'x\n' });
  assert.equal((await runRule(rule, root, { mode: 'fast' })).status, 'fail');
  gitIn(root, 'add', '-A');
  write(root, { 'a.ts': lines(401) });
  assert.equal((await runRule(rule, root, { mode: 'fast' })).status, 'ok');
});

test('đẩy nhiều commit lên nhánh chính: lỗi ở commit đầu vẫn đỏ', async () => {
  const root = makeRepo();
  gitIn(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  write(root, { 'a.ts': lines(401) });
  commitAll(root);
  write(root, { 'b.ts': 'x\n' });
  commitAll(root);
  write(root, { 'c.ts': 'x\n' });
  commitAll(root);
  assert.deepEqual((await runRule(rule, root)).findings.map((f) => f.file), ['a.ts']);
});

test('repo vừa có commit đầu tiên: lấy làm mốc, không đỏ', async () => {
  assert.equal((await runRule(rule, makeRepo({ 'a.ts': lines(900) }))).status, 'ok');
});
