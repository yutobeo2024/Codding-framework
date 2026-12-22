// Đề xuất heavy.paths theo tên: đủ chỗ đáng ngờ, không kéo theo giao diện, mẫu nào cũng khớp tệp thật.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { matchGlob } from '../core/lib/glob.mjs';
import { suggestHeavy } from '../init/heavy-suggest.mjs';

/** files: { đường dẫn: nội dung }. Trả { money, access, people } là các mẫu, tables là tên bảng. */
function suggest(files, browserRoots = []) {
  const { groups, paths } = suggestHeavy({ files: Object.keys(files), browserRoots, read: (p) => files[p] ?? null });
  for (const p of paths) assert.ok(Object.keys(files).some((f) => matchGlob(f, p)), `${p} không khớp tệp nào`);
  const by = Object.fromEntries(groups.map((g) => [g.id, g]));
  return { paths, tables: Object.fromEntries(groups.map((g) => [g.id, g.tables])), ...Object.fromEntries(['money', 'access', 'people'].map((id) => [id, by[id]?.paths ?? []])) };
}
const empty = (...names) => Object.fromEntries(names.map((n) => [n, 'export {};\n']));

test('theo tên thư mục và tên tệp, tiếng Anh lẫn tiếng Việt, chia ba nhóm', () => {
  const r = suggest(empty('src/payments/pay.ts', 'src/hoa-don/in.ts', 'src/server/auth.ts', 'src/lib/phanQuyen.ts', 'src/customers/list.ts', 'src/bệnh-nhân/a.ts', 'src/khac/a.ts'));
  assert.deepEqual(r.money, ['src/hoa-don/**', 'src/payments/**']);
  assert.deepEqual(r.access, ['src/lib/phanQuyen.ts', 'src/server/auth.ts']);
  assert.deepEqual(r.people, ['src/bệnh-nhân/**', 'src/customers/**']);
});

test('thư mục có cả giao diện: chỉ lấy phần không phải giao diện', () => {
  const r = suggest(empty('src/features/orders/api/routes.ts', 'src/features/orders/data/orders.ts', 'src/features/orders/ui/index.ts', 'src/features/orders/ui/List.tsx', 'src/web/login.ts'), ['src/web']);
  assert.deepEqual(r.money, ['src/features/orders/api/**', 'src/features/orders/data/**']);
  assert.deepEqual(r.access, []);
});

test('chỉ khớp trọn từ: tên có chứa chữ giống thì không tính', () => {
  assert.deepEqual(suggest(empty('src/border/a.ts', 'src/author/a.ts', 'src/feed/a.ts', 'src/tien-do/a.ts', 'src/so-luong.ts')).paths, []);
});

test('test, cấu hình, tệp của bộ khung và migration không thành đề xuất', () => {
  assert.deepEqual(suggest(empty('src/auth.test.ts', 'auth.config.ts', 'harness/payments/a.mjs', 'harness/auth.mjs', 'drizzle/0001_payments.sql', 'docs/payment.md')).paths, []);
});

test('theo tên bảng: tệp khai bảng, và tệp gõ thẳng SQL vào bảng chỉ có trong migration', () => {
  const r = suggest({
    'src/db/schema.ts': "export const a = pgTable('invoices', {});\nexport const b = pgTable('gadgets', {});\n",
    'drizzle/0000_a.sql': 'CREATE TABLE IF NOT EXISTS "public"."users" (id int);\ncreate table gadgets (id int);\n',
    'src/kho/truy-van.ts': 'export const q = `select * from users where id = $1`;\n',
    'src/kho/khac.ts': 'export const q = `select * from gadgets`;\n',
    'prisma/schema.prisma': 'model UserSession {\n  id Int\n}\n',
  });
  assert.deepEqual(r.money, ['src/db/schema.ts']);
  assert.deepEqual(r.people, ['src/kho/truy-van.ts']);
  assert.deepEqual(r.tables, { money: ['invoices'], access: ['UserSession'], people: ['UserSession', 'users'] });
});

test('mẫu đã nằm trong mẫu rộng hơn thì không lặp; thư mục kiểu [id] vẫn khớp', () => {
  const r = suggest(empty('src/auth/users/a.ts', 'src/auth/b.ts', 'app/api/orders/[id]/route.ts'));
  assert.deepEqual(r.paths, ['app/api/orders/**', 'src/auth/**']);
});
