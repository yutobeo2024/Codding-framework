// Trang bằng chứng hiện lời của người soát thứ hai: chỉ cho đúng bản đang xem, chưa kiểm chứng, không đụng tới ĐẠT.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { formatResult } from '../core/lib/second-report.mjs';
import { secondScope } from '../core/lib/second-scope.mjs';
import { check, EVIDENCE, evidenceRepo, page } from './evidence-helpers.mjs';
import { CONFIG, write } from './helpers.mjs';

const EVIL = '<script>alert(1)</script><a href="https://vi-du.invalid">bấm</a> & \'q\'';
const FINDING = { code: 'aaaaaaaaaa', severity: 'high', place: 'src/tien.ts:1', what: 'xem được của người khác', details: [] };

function scopeOf(root) {
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  return secondScope(buildContext({ root, mode: 'full', ci: false, config, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) }));
}
/** Ghi tệp kết quả cho đúng bản đang có rồi dựng trang. */
async function show(root, more = {}, edit = (t) => t) {
  const { id, codeId } = scopeOf(root);
  const text = formatResult({ id, codeId, reason: null, version: 'codex-cli 9.9.9', at: '2026-12-22T00:00:00.000Z', ms: 8700, tokens: 10, unsent: [], findings: [], remarks: [], extra: [], ...more });
  write(root, { [`soat/codex-${id}.md`]: edit(text) });
  const r = await check(root);
  assert.equal(r.status, 'ok', r.red);
  const html = page(root);
  assert.match(html, /ĐẠT: 2 trên 2 ví dụ đạt/, 'lời của máy khác không đổi kết luận');
  assert.match(html, /Chưa có người soát/, 'không thay được người soát chính');
  return { id, html, top: html.split('Chạy lúc')[0] };
}
const repo = () => { const root = evidenceRepo(); write(root, { 'src/tien.ts': 'export const FEE = 5;\n' }); return root; };

test('không có tệp, hay chỉ có tệp của bản khác: trang không nhắc tới người soát thứ hai', async () => {
  const root = repo();
  await check(root);
  assert.doesNotMatch(page(root), /Codex/);
  await show(root, { findings: [FINDING] });
  write(root, { 'src/tien.ts': 'export const FEE = 6;\n' });
  await check(root);
  assert.doesNotMatch(page(root), /Codex/);
});

test('có nghi ngờ: nói chưa kiểm chứng và không ảnh hưởng ĐẠT ngay ở đầu, kể từng nghi ngờ; chữ lạ không thành thẻ HTML', async () => {
  const root = repo();
  const { id, html, top } = await show(root, {
    findings: [{ ...FINDING, what: EVIL, place: `src/${EVIL}:1` }], unsent: [{ file: `du-lieu/${EVIL}.csv`, reason: 'là tệp dữ liệu' }], remarks: [`lưu ý ${EVIL}`],
  });
  assert.match(top, /href="#nguoi-soat-thu-hai">[\s\S]*Codex[\s\S]*1 nghi ngờ[\s\S]*chưa kiểm chứng[\s\S]*không ảnh hưởng/);
  const section = html.split('id="nguoi-soat-thu-hai"')[1];
  assert.match(section, new RegExp(`soat/codex-${id}\\.md[\\s\\S]*góp ý của máy, chưa kiểm chứng, không ảnh hưởng tới kết luận`));
  assert.match(section, /mức nặng[\s\S]*aaaaaaaaaa/);
  assert.match(section, /&#60;script&#62;alert\(1\)&#60;\/script&#62;/);
  assert.match(section, /Chưa đưa cho Codex: du-lieu\//);
  assert.match(section, /lưu ý &#60;script/);
  assert.doesNotMatch(html, /<script|\b(?:src|href)="(?!data:|#)/i);
});

test('chưa soát được, không thấy gì, tệp hỏng: nói đúng như vậy', async () => {
  const root = repo();
  const unread = await show(root, { reason: 'hết hạn mức' });
  assert.match(unread.top, /chưa soát được: hết hạn mức/);
  assert.doesNotMatch(unread.html, /nghi ngờ|không nêu gì/);
  const clean = await show(root);
  assert.match(clean.top, /không nêu gì/);
  assert.match(clean.html, /không có nghĩa là không còn lỗi/);
  const broken = await show(root, { findings: [FINDING] }, (t) => t.replace('Trạng thái: ', 'Trạng thái '));
  assert.match(broken.top, /tệp kết quả hỏng/);
  assert.doesNotMatch(broken.html, /xem được của người khác/);
});

test('việc Nặng: code không Nặng đổi sau khi Codex đọc thì trang nói ra', async () => {
  const root = repo();
  write(root, { 'harness.json': { ...CONFIG, evidence: EVIDENCE, heavy: { paths: ['src/**'] } } });
  assert.doesNotMatch((await show(root)).html, /đổi sau khi Codex đọc/);
  write(root, { 'khac.ts': 'export {};\n' });
  await check(root);
  assert.match(page(root), /đổi sau khi Codex đọc/);
});
