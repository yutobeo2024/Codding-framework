// Lời bỏ qua kiem-du: trang nói lỗi nào đang bị che, và lời bỏ qua review, migration-safety chỉ đúng với nội dung lúc ghi.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { commitAll, gitIn, write } from './helpers.mjs';
import { launch, repo, rules, withReal, words } from './launch-helpers.mjs';

const skip = (cell) => ({ 'ra-mat.md': words({ skipped: [[cell, 'chờ người soát tuần sau', '2026-12-05']] }) });
const reasonsOf = (r) => r.of['kiem-du'].reasons.join('\n');
const codeOf = (r, rule) => new RegExp(`kiem-du: ${rule}@([0-9a-f]{16})`).exec(reasonsOf(r))?.[1];

test('mục bỏ qua: trang và chữ in ra nói lỗi đang bị che là gì, dài quá thì rút gọn và nói còn bao nhiêu', async () => {
  const root = repo();
  write(root, skip('kiem-du: commands'));
  const many = Array.from({ length: 15 }, (_, i) => `{ file: 'src/a.ts', line: ${i + 1}, message: 'lint thứ ${i + 1}\\ndòng hai\\ndòng ba\\ndòng bốn' }`).join(',');
  const r = await launch(root, { rulesDir: rules({ commands: `{ status: 'fail', findings: [${many}] }` }) });
  assert.equal(r.of['kiem-du'].state, 'skipped');
  for (const text of [reasonsOf(r), r.html]) {
    assert.match(text, /đang bị che[\s\S]*src\/a\.ts:1: lint thứ 1/);
    assert.match(text, /còn 5 lỗi nữa/);
    assert.doesNotMatch(text, /lint thứ 11|dòng bốn/);
  }
  const waiting = await launch(root, { rulesDir: rules({ commands: "{ status: 'unchecked', reason: 'máy chưa có pnpm' }" }) });
  assert.match(reasonsOf(waiting), /đang bị che[\s\S]*chưa kiểm được: máy chưa có pnpm/);
});

test('bỏ qua review phải kèm mã; code Nặng đổi thì hết hiệu lực và lời báo đưa mã mới', async () => {
  const root = repo();
  const rulesDir = withReal(['review']);
  write(root, skip('kiem-du: review'));
  const bare = await launch(root, { rulesDir });
  assert.equal(bare.of['kiem-du'].state, 'missing');
  const code = codeOf(bare, 'review');
  assert.ok(code, reasonsOf(bare));
  write(root, skip(`kiem-du: review@${code}`));
  assert.equal((await launch(root, { rulesDir })).of['kiem-du'].state, 'skipped');
  commitAll(root);
  write(root, { 'ghi-chu.md': 'x' });
  commitAll(root);
  assert.equal((await launch(root, { rulesDir })).of['kiem-du'].state, 'skipped', 'commit việc khác thì lời bỏ qua còn nguyên');
  write(root, { 'src/tien.ts': 'export const FEE = 90;\n' });
  const changed = await launch(root, { rulesDir });
  assert.equal(changed.of['kiem-du'].state, 'missing');
  assert.match(reasonsOf(changed), /2026-12-05 đã hết hiệu lực/);
  assert.notEqual(codeOf(changed, 'review'), code);
});

test('đã bỏ qua vì chưa ai soát, rồi người soát tìm ra lỗi nặng: lời cũ hết hiệu lực; bỏ qua tiếp thì trang vẫn kể', async () => {
  const root = repo();
  const rulesDir = withReal(['review']);
  write(root, skip('kiem-du: review'));
  const code = codeOf(await launch(root, { rulesDir }), 'review');
  write(root, { ...skip(`kiem-du: review@${code}`), 'soat/a.md': `Mã nội dung: ${code}\n\n## Tệp Nặng chưa xem\nKhông có\n\n## Phát hiện\n- src/tien.ts:1 · Quan trọng · ai cũng đổi được phí\n` });
  const found = await launch(root, { rulesDir });
  assert.equal(found.of['kiem-du'].state, 'missing');
  write(root, skip(`kiem-du: review@${codeOf(found, 'review')}`));
  const again = await launch(root, { rulesDir });
  assert.equal(again.of['kiem-du'].state, 'skipped');
  assert.match(again.html, /ai cũng đổi được phí/);
});

test('bỏ qua migration-safety gắn với nội dung tệp SQL bị nêu; thêm lệnh xóa mới thì hết hiệu lực', async () => {
  const root = repo();
  const rulesDir = withReal(['migration-safety']);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  write(root, { 'drizzle/0001_b.sql': 'alter table users drop column name;\n', ...skip('kiem-du: migration-safety') });
  const code = codeOf(await launch(root, { rulesDir }), 'migration-safety');
  write(root, skip(`kiem-du: migration-safety@${code}`));
  commitAll(root);
  const on = await launch(root, { rulesDir });
  assert.equal(on.of['kiem-du'].state, 'skipped', on.text);
  assert.match(on.html, /drizzle\/0001_b\.sql:1: xóa cột/);
  write(root, { 'src/tien.ts': 'export const FEE = 2;\n' });
  assert.equal((await launch(root, { rulesDir })).of['kiem-du'].state, 'skipped', 'code khác đổi thì không liên quan');
  write(root, { 'drizzle/0002_c.sql': 'delete from users;\n' });
  const more = await launch(root, { rulesDir });
  assert.equal(more.of['kiem-du'].state, 'missing');
  assert.match(reasonsOf(more), /drizzle\/0002_c\.sql:1: DELETE/);
});

test('phép kiểm hỏng thì không bỏ qua được; mã sai dạng, hay kèm mã cho luật không cần mã, thì dòng không có tác dụng', async () => {
  const root = repo();
  write(root, skip('kiem-du: review'));
  const broken = await launch(root, { rulesDir: rules({ review: '(() => { throw new Error("hỏng"); })()' }) });
  assert.equal(broken.of['kiem-du'].state, 'missing');
  assert.match(reasonsOf(broken), /không chạy trọn nên không bỏ qua được/);
  for (const [cell, pattern] of [['kiem-du: review@abc', /mã "abc" sai dạng/], ['kiem-du: commands@0123456789abcdef', /"commands" không dùng mã/], ['kiem-du: secrets@0123456789abcdef', /"secrets" không được bỏ qua/]]) {
    write(root, skip(cell));
    assert.match((await launch(root)).text, pattern, cell);
  }
});
