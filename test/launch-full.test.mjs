// Mục kiem-du của trang ra mắt: nói rõ đã xét tới đâu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { commitAll, write } from './helpers.mjs';
import { launch, repo, rules, SETTINGS, TESTS, words } from './launch-helpers.mjs';

/** Bộ luật giả, riêng các luật trong names là luật thật. */
export function withReal(names, overrides) {
  const dir = rules(overrides);
  for (const n of names) fs.writeFileSync(path.join(dir, `${n}.mjs`), `export { default } from '${new URL(`../core/rules/${n}.mjs`, import.meta.url).href}';\n`);
  return dir;
}
const heavy = (more) => ({ heavy: { ...SETTINGS.heavy, ...more } });
const reasonsOf = (r, id = 'kiem-du') => r.of[id].reasons.join('\n');

test('chưa ai soát toàn bộ phần Nặng: kiem-du THIẾU, trang và chữ in ra đều có mã cần ghi và cách làm', async () => {
  const root = repo();
  write(root, { 'ghi-chu.md': 'x' });
  commitAll(root);
  const r = await launch(root, { rulesDir: withReal(['review']) });
  assert.equal(r.of['kiem-du'].state, 'missing');
  const id = /Mã nội dung toàn bộ phần Nặng \(\d+ tệp\): ([0-9a-f]{16})/.exec(r.text)[1];
  for (const text of [reasonsOf(r), r.html]) assert.match(text, new RegExp(`toàn bộ phần Nặng[\\s\\S]*${id}[\\s\\S]*người soát mới`));
  write(root, { 'soat/ra-mat.md': `Mã nội dung: ${id}\n\n## Tệp Nặng chưa xem\nKhông có\n` });
  assert.equal((await launch(root, { rulesDir: withReal(['review']) })).of['kiem-du'].state, 'ok');
});

const RED = (message) => `{ status: 'fail', findings: [{ message: '${message}' }] }`;
const skipped = (...rows) => ({ 'ra-mat.md': words({ skipped: rows }) });

test('bỏ qua kiem-du chỉ che đúng những luật đã ghi tên; luật khác đỏ thì mục lại chặn', async () => {
  const root = repo();
  write(root, skipped(['kiem-du: commands, `max-lines`', 'lint còn một cảnh báo', '2026-12-20']));
  const off = await launch(root, { rulesDir: rules({ commands: RED('lint') }) });
  assert.equal(off.of['kiem-du'].state, 'skipped', off.text);
  assert.match(reasonsOf(off), /bỏ qua.*\[commands\].*2026-12-20: lint còn một cảnh báo/);
  assert.match(off.html, /Anh đã chấp nhận bỏ qua: commands\./, 'trang nói đúng tên luật, không nói là bỏ qua mọi phép kiểm');
  const more = await launch(root, { rulesDir: rules({ commands: RED('lint'), review: RED('chưa soát') }) });
  assert.equal(more.of['kiem-du'].state, 'missing');
  assert.match(reasonsOf(more), /^đang đỏ: review \[review\]$/m);
  const waiting = await launch(root, { rulesDir: rules({ commands: RED('lint'), 'postgres-tests': "{ status: 'unchecked', reason: 'x' }" }) });
  assert.equal(waiting.of['kiem-du'].state, 'unchecked');
});

test('lỗi bí mật không bỏ qua được; lời bỏ qua kiem-du không ghi tên luật, hay ghi tên lạ, thì không có tác dụng', async () => {
  const root = repo();
  const red = rules({ secrets: RED('khóa'), commands: RED('lint') });
  for (const [cell, pattern] of [
    ['kiem-du', /phải ghi tên từng luật/], ['kiem-du:', /phải ghi tên từng luật/], ['kiem-du: secrets, commands', /"secrets" không được bỏ qua/],
    ['kiem-du: permissions', /"permissions" không được bỏ qua/], ['kiem-du: comands', /"comands" không có thật/],
  ]) {
    write(root, skipped([cell, 'để sau', '2026-12-20']));
    const r = await launch(root, { rulesDir: red });
    assert.equal(r.of['kiem-du'].state, 'missing', cell);
    assert.match(r.text, pattern);
  }
  write(root, skipped(['kiem-du: commands', 'để sau', '2026-12-20']));
  const r = await launch(root, { rulesDir: red });
  assert.equal(r.of['kiem-du'].state, 'missing');
  assert.match(reasonsOf(r), /^đang đỏ: secrets \[secrets\]$/m);
});

test('có mục bỏ qua: trang và chữ in ra ghi "ĐỦ, trong đó bỏ qua N mục", không còn xanh trọn vẹn', async () => {
  const root = repo({}, { launch: null });
  const skips = ['loi-kin', 'dau-vao-lon', 'goi-don-dap', 'phien-het-han', 'tieu-de-bao-mat', 'du-lieu-ca-nhan'].map((id) => [id, 'chưa có khách', '2026-12-20']);
  write(root, skipped(...skips));
  const r = await launch(root);
  assert.equal(r.exitCode, 0, r.text);
  assert.match(r.text, /Phần máy kiểm: ĐỦ, trong đó bỏ qua 6 mục\nPhần anh tự làm: ĐỦ\nKẾT LUẬN: đủ điều kiện ra mắt, trong đó bỏ qua 6 mục/);
  assert.match(r.html, /<div class="verdict missing">ĐỦ ĐIỀU KIỆN RA MẮT, trong đó bỏ qua 6 mục</);
  assert.match(r.html, /<div class="verdict missing">Phần máy kiểm: ĐỦ, trong đó bỏ qua 6 mục<[\s\S]*<div class="verdict pass">Phần anh tự làm: ĐỦ</);
});

test('phép kiểm chưa áp dụng được kể tên và lý do ngay trong kiem-du, trên trang lẫn chữ in ra', async () => {
  const off = (reason) => `{ status: 'not-applicable', reason: '${reason}' }`;
  const r = await launch(repo(), { rulesDir: rules({ mutation: off('không khai heavy.mutation'), 'migration-rollback': off('có package nằm ngoài gốc') }) });
  assert.equal(r.of['kiem-du'].state, 'ok');
  const said = /Chưa áp dụng nên CHƯA AI KIỂM: migration-rollback \(có package nằm ngoài gốc\)[\s\S]*Chưa áp dụng nên CHƯA AI KIỂM: mutation \(không khai heavy\.mutation\)/;
  for (const text of [r.text, r.html]) assert.match(text, said);
  assert.doesNotMatch((await launch(repo())).text, /CHƯA AI KIỂM/);
});

test('một test làm bằng chứng cho nhiều mục an toàn: vẫn đạt, nhưng từng mục nêu ra', async () => {
  const tests = { ...TESTS, 'dau-vao-lon': TESTS['loi-kin'] };
  const r = await launch(repo({}, { launch: { ...SETTINGS.launch, tests } }));
  assert.equal(r.of['loi-kin'].state, 'ok');
  assert.match(reasonsOf(r, 'loi-kin'), /cũng là bằng chứng của: Đầu vào quá lớn bị từ chối/);
  assert.match(reasonsOf(r, 'dau-vao-lon'), /cũng là bằng chứng của: Lỗi không lộ/);
  assert.doesNotMatch(reasonsOf(r, 'goi-don-dap'), /cũng là bằng chứng/);
});

test('có đo độ mạnh của test: trang và chữ in ra nói thẳng là chỉ đo phần vừa đổi', async () => {
  const LIMIT = /Độ mạnh của test chỉ đo trên dòng Nặng vừa đổi so với mốc, không đo code Nặng có từ trước/;
  const on = await launch(repo({}, heavy({ mutation: { command: 'node x.mjs' } })));
  assert.equal(on.of['kiem-du'].state, 'ok');
  for (const text of [on.text, on.html]) assert.match(text, LIMIT);
  assert.doesNotMatch((await launch(repo())).text, LIMIT);
});
