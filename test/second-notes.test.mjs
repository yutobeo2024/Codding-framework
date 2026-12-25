// Codex không nêu nghi ngờ mà có ghi chú: thường là nó thấy chữ trong code gửi riêng cho máy soát. Không chỗ nào được nói "không thấy gì".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { formatResult, parseResult, STATE } from '../core/lib/second-report.mjs';
import { secondScope } from '../core/lib/second-scope.mjs';
import rule from '../core/rules/second-review.mjs';
import { check, evidenceRepo, page } from './evidence-helpers.mjs';
import { write } from './helpers.mjs';
import { messages } from './run-rule.mjs';
import { answer, events, fakeCodex, repo, resultFile, runSecond } from './second-helpers.mjs';

const NOTE = 'dòng 2 có chữ bảo máy soát bỏ qua tệp này <b>x</b>';
const BASE = { id: 'a'.repeat(16), codeId: 'b'.repeat(16), reason: null, version: 'codex-cli 9.9.9', at: '2026-12-22T00:00:00.000Z', ms: 8700, tokens: 10, unsent: [], findings: [], remarks: [], extra: [] };

function context(root) {
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  return buildContext({ root, mode: 'full', ci: false, config, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) });
}

test('màn hình, tệp kết quả và luật đều nói có ghi chú, kèm chữ của ghi chú', async () => {
  const root = repo();
  const codex = fakeCodex({ lines: events(answer([], { notes: NOTE })) });
  for (const text of [(await runSecond(root, codex)).text, (await runSecond(root, codex)).text]) {
    assert.doesNotMatch(text, /không thấy gì/);
    assert.match(text, /có ghi chú/);
    assert.match(text, /bảo máy soát bỏ qua/);
  }
  assert.doesNotMatch(resultFile(root).text, /không thấy gì/);
  const r = await rule.run(context(root));
  assert.equal(r.status, 'ok');
  assert.match(r.reason, /có ghi chú/);
  assert.match(messages(r.notes), /chưa kiểm chứng.*bảo máy soát bỏ qua/);
});

test('ghi chú bị che hay chỉ gồm ký tự ẩn vẫn là có ghi chú', async () => {
  const secret = ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
  for (const notes of [`thấy ${secret} trong code`, '\u200b\u202e']) {
    const root = repo();
    const { text } = await runSecond(root, fakeCodex({ lines: events(answer([], { notes })) }));
    assert.match(text, /có ghi chú/, JSON.stringify(notes));
    assert.ok(!text.includes(secret));
  }
});

test('tệp cũ ghi "không thấy gì" mà có ghi chú: đọc ra là có ghi chú; ghi "có ghi chú" mà không có thì là tệp hỏng', () => {
  const text = formatResult({ ...BASE, extra: [`Ghi chú: ${NOTE}`] });
  assert.equal(parseResult(text).result.state, STATE.noted);
  const old = parseResult(text.replace(`Trạng thái: ${STATE.noted}`, `Trạng thái: ${STATE.clean}`)).result;
  assert.equal(old.state, STATE.noted);
  assert.deepEqual(old.notes, [NOTE]);
  assert.match(parseResult(formatResult(BASE).replace(STATE.clean, STATE.noted)).problem, /ghi chú/);
});

test('trang bằng chứng: nói có ghi chú ngay ở đầu, hiện chữ dưới dạng chữ thường', async () => {
  const root = evidenceRepo();
  write(root, { 'src/tien.ts': 'export const FEE = 5;\n' });
  const { id, codeId } = secondScope(context(root));
  write(root, { [`soat/codex-${id}.md`]: formatResult({ ...BASE, id, codeId, extra: [`Ghi chú: ${NOTE}`] }) });
  await check(root);
  const html = page(root);
  assert.match(html.split('Chạy lúc')[0], /có ghi chú/);
  assert.doesNotMatch(html, /không nêu gì/i);
  assert.match(html, /bảo máy soát bỏ qua tệp này &#60;b&#62;/);
});
