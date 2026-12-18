// Bảng quyền trên app mẫu thật: nguyên bản thì xanh, bỏ từng chỗ giữ quyền thì đỏ đúng ô.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/permissions.mjs';
import { exampleRepo, runRule } from './feature-repo.mjs';
import { messages } from './run-rule.mjs';

const LOANS = 'src/features/loans/data/loans.ts';
const ROUTES = 'src/features/loans/api/routes.ts';
const APP = 'src/server/app.ts';
const root = exampleRepo();

/** Sửa một tệp, chạy luật, trả tệp về như cũ. */
async function broken(file, from, to) {
  const abs = path.join(root, file);
  const text = fs.readFileSync(abs, 'utf8').replaceAll('\r\n', '\n');
  assert.ok(text.includes(from), `${file} không còn đoạn cần phá: ${from}`);
  fs.writeFileSync(abs, text.replace(from, to));
  try {
    const r = await runRule(rule, root);
    return { status: r.status, text: messages(r.findings) };
  } finally { fs.writeFileSync(abs, text); }
}

test('mẫu nguyên bản: xanh, đủ 15 ô', async () => {
  const r = await runRule(rule, root);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.match(r.reason, /15 ô/);
});

test('đọc: bỏ điều kiện "của người này" thì đỏ ở người khác', async () => {
  const r = await broken(LOANS, 'and(eq(loans.borrowerId, viewer.id), page.before', 'and(page.before');
  assert.match(r.text, /GET \/api\/loans\), Người dùng khác: LỘ.*Máy chiếu An giữ/);
});

test('ghi: bỏ điều kiện "của người này" thì đỏ, dù app đáp 200 hay đáp 404', async () => {
  const condition = 'and(eq(loans.id, loanId), eq(loans.borrowerId, viewer.id), isNull';
  assert.match((await broken(LOANS, condition, 'and(eq(loans.id, loanId), isNull')).text, /return\), Người dùng khác: .*ĐÃ ĐỔI/);
});

test('đường "được" trả thừa dữ liệu của người đang giữ máy: đỏ', async () => {
  const r = await broken(LOANS, '.where(and(isNull(loans.id), page.after', '.where(and(page.after');
  assert.match(r.text, /free-devices\).*LỘ/);
});

test('đường mới và app.all chưa khai: đỏ, nêu tên đường', async () => {
  const at = "  app.route('/api/loans', loanRoutes);\n";
  const r = await broken(APP, at, `${at}  app.get('/api/bao-cao', (c) => c.json({ ok: true }));\n  app.all('/api/xuat', (c) => c.json({ ok: true }));\n`);
  assert.match(r.text, /GET \/api\/bao-cao có trong app/);
  assert.match(r.text, /ALL \/api\/xuat có trong app/);
});

test('sửa tệp dùng chung ngoài heavy.paths làm ai cũng vào được: đỏ', async () => {
  const r = await broken(APP, "app.use('/api/*', requireViewer);", "app.use('/api/*', async (c, next) => { c.set('viewer', { id: 1, name: 'Nguyễn An' }); await next(); });");
  assert.equal(r.status, 'fail');
  assert.match(r.text, /GET \/api\/loans\), Chưa đăng nhập/);
});

test('không báo oan khi đổi chữ báo lỗi', async () => {
  assert.equal((await broken(ROUTES, 'Không có thiết bị này', 'Thiết bị không tồn tại')).status, 'ok');
});
