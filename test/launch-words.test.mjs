// Trang ra mắt không được giữ kết luận cũ, và nói rõ khi lời của chủ dự án chưa vào git hay đã quá lâu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { commitAll, write } from './helpers.mjs';
import { approvalOf, launch, repo, words } from './launch-helpers.mjs';

const reasonsOf = (r, id) => r.of[id].reasons.join('\n');

test('--launch hỏng giữa chừng: trang cũ không còn, không ai đọc nhầm kết luận lần trước', async () => {
  const root = repo();
  assert.notEqual((await launch(root)).html, null);
  await assert.rejects(launch(root, { audit: () => { throw new Error('hỏng'); } }), /hỏng/);
  assert.equal(fs.existsSync(path.join(root, 'ra-mat.html')), false);
});

test('ra-mat.md chưa commit, mới tạo hay sửa dở: chữ in ra cũng nói; đã commit thì thôi', async () => {
  const root = repo();
  assert.doesNotMatch((await launch(root)).text, /chưa commit/, 'chưa có tệp thì không có gì để nói');
  for (const date of ['2026-12-20', '2026-12-21']) {
    write(root, { 'ra-mat.md': words({ date }) });
    const { text } = await launch(root);
    assert.match(text, /ra-mat\.md có lời chưa commit/);
    assert.match(text, /Có 1 tệp sửa dở chưa lưu vào bản code này/);
    commitAll(root);
    assert.doesNotMatch((await launch(root)).text, /chưa commit|sửa dở/);
  }
});

test('lời của chủ dự án quá 180 ngày: nhắc ở việc tự làm, bảng đã duyệt và mục bỏ qua, nhưng không chặn', async () => {
  const root = repo({}, { launch: null });
  const approved = [approvalOf(await launch(root))];
  const at = async (date) => {
    write(root, { 'ra-mat.md': words({ date, approved, skipped: [['loi-kin', 'chưa có khách', date]] }) });
    return launch(root);
  };
  const old = await at('2026-06-20');
  assert.deepEqual(['sao-luu', 'du-lieu-ca-nhan', 'loi-kin'].map((id) => old.of[id].state), ['ok', 'ok', 'skipped']);
  for (const id of ['sao-luu', 'du-lieu-ca-nhan', 'loi-kin']) assert.match(reasonsOf(old, id), /2026-06-20 đã quá 180 ngày/, id);
  assert.doesNotMatch((await at('2026-07-01')).text, /180 ngày/);
});
