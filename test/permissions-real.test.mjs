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

/** Sửa từng chỗ [tệp, đoạn cũ, đoạn mới], chạy luật một lần, trả mọi tệp về như cũ. */
async function broken(...edits) {
  const original = new Map();
  try {
    for (const [file, from, to] of edits) {
      const abs = path.join(root, file);
      const text = fs.readFileSync(abs, 'utf8').replaceAll('\r\n', '\n');
      assert.ok(text.includes(from), `${file} không còn đoạn cần phá: ${from}`);
      if (!original.has(abs)) original.set(abs, text);
      fs.writeFileSync(abs, text.replace(from, to));
    }
    const r = await runRule(rule, root);
    return { status: r.status, text: messages(r.findings) };
  } finally { for (const [abs, text] of original) fs.writeFileSync(abs, text); }
}

test('mẫu nguyên bản: xanh, đủ 15 ô', async () => {
  const r = await runRule(rule, root);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.match(r.reason, /15 ô/);
});

test('đọc: bỏ điều kiện "của người này" thì đỏ ở người khác', async () => {
  const r = await broken([LOANS, 'and(eq(loans.borrowerId, viewer.id), page.before', 'and(page.before']);
  assert.match(r.text, /GET \/api\/loans\), Người dùng khác: LỘ.*Máy chiếu An giữ/);
});

// Ba chỗ phá này nằm ở ba đường khác nhau, mỗi ô lại có dữ liệu riêng, nên chung một lượt chạy mà không che nhau.
test('ghi không lọc theo người, đường "được" trả thừa, đường mới và app.all chưa khai: đỏ đúng từng chỗ', async () => {
  const at = "  app.route('/api/loans', loanRoutes);\n";
  const { text } = await broken(
    [LOANS, 'and(eq(loans.id, loanId), eq(loans.borrowerId, viewer.id), isNull', 'and(eq(loans.id, loanId), isNull'],
    [LOANS, '.where(and(isNull(loans.id), page.after', '.where(and(page.after'],
    [APP, at, `${at}  app.get('/api/bao-cao', (c) => c.json({ ok: true }));\n  app.all('/api/xuat', (c) => c.json({ ok: true }));\n`],
  );
  assert.match(text, /return\), Người dùng khác: .*ĐÃ ĐỔI/);
  assert.match(text, /free-devices\).*LỘ/);
  assert.match(text, /GET \/api\/bao-cao có trong app/);
  assert.match(text, /ALL \/api\/xuat có trong app/);
});

test('sửa tệp dùng chung ngoài heavy.paths làm ai cũng vào được: đỏ', async () => {
  const r = await broken([APP, "app.use('/api/*', requireViewer);", "app.use('/api/*', async (c, next) => { c.set('viewer', { id: 1, name: 'Nguyễn An' }); await next(); });"]);
  assert.equal(r.status, 'fail');
  assert.match(r.text, /GET \/api\/loans\), Chưa đăng nhập/);
});

test('không báo oan khi đổi chữ báo lỗi', async () => {
  assert.equal((await broken([ROUTES, 'Không có thiết bị này', 'Thiết bị không tồn tại'])).status, 'ok');
});
