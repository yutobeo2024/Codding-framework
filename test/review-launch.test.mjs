// --launch xét MỌI tệp Nặng đang có, không theo mốc: code tiền có từ trước, hay commit thẳng vào nhánh chính, vẫn phải có người soát.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext, runCheck } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId, wholeId } from '../core/lib/heavy.mjs';
import { verdictBook } from '../core/lib/review-report.mjs';
import review from '../core/rules/review.mjs';
import { commitAll, gitIn, makeRepo, write } from './helpers.mjs';
import { messages } from './run-rule.mjs';

const HEAVY = { protectedTests: ['**/*.test.ts'], heavy: { paths: ['src/**'] } };
const FILES = { 'src/a.ts': 'export const FEE = 1;\n', 'src/b.ts': 'export const MAX = 14;\n', 'src/a.test.ts': 'x\n', 'khac.ts': 'x\n' };
const report = (id, { unread = 'Không có', rows = '' } = {}) => `Mã nội dung: ${id}\n\n## Tệp Nặng chưa xem\n${unread}\n${rows}`;

function context(root, { launch = true } = {}) {
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  return buildContext({ root, mode: 'full', launch, ci: false, config, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) });
}
async function run(root, options) {
  const r = { findings: [], notes: [], ...(await review.run(context(root, options))) };
  return { ...r, red: messages(r.findings), fixes: r.findings.map((f) => f.fix).join('\n') };
}
const save = (root, files) => { write(root, files); commitAll(root); };

test('ở nhánh chính, code Nặng có từ trước, commit vừa rồi là việc vặt: --full không đòi, --launch đòi, in mã và cách làm', async () => {
  const root = makeRepo(FILES, HEAVY);
  save(root, { 'ghi-chu.md': 'x' });
  assert.equal((await run(root, { launch: false })).status, 'ok');
  const r = await run(root);
  const id = wholeId(context(root));
  assert.match(r.red, new RegExp(`chưa có báo cáo soát.*toàn bộ phần Nặng.*2 tệp.*${id}`));
  assert.match(r.red, /src\/a\.ts, src\/b\.ts/);
  assert.doesNotMatch(r.red, /a\.test\.ts|khac\.ts/);
  assert.match(r.fixes, new RegExp(`người soát mới.*toàn bộ[\\s\\S]*Mã nội dung: ${id}`));
});

test('commit thẳng code Nặng vào nhánh chính, hay repo chỉ có một commit: --launch không miễn', async () => {
  const single = makeRepo(FILES, HEAVY);
  assert.match((await run(single)).red, /chưa có báo cáo soát/, 'chưa có mốc');
  save(single, { 'src/a.ts': 'export const FEE = 2;\n' });
  assert.match((await run(single, { launch: false })).reason, /đã gộp/);
  assert.match((await run(single)).red, /chưa có báo cáo soát/, 'đã nằm ở nhánh chính');
});

test('báo cáo ghi đúng mã toàn bộ: đạt, và còn hiệu lực ở các commit sau tới khi code Nặng đổi', async () => {
  const root = makeRepo(FILES, HEAVY);
  const id = wholeId(context(root));
  save(root, { 'soat/ra-mat.md': report(id) });
  const good = await run(root);
  assert.equal(good.status, 'ok', good.red);
  assert.match(good.reason, new RegExp(`soat/ra-mat\\.md.*${id}`));
  save(root, { 'ghi-chu.md': 'x', 'src/a.test.ts': 'y\n' });
  assert.equal((await run(root)).status, 'ok', 'báo cáo có sẵn ở mốc vẫn tính, thêm test thì không phải soát lại');
  save(root, { 'src/b.ts': 'export const MAX = 9999;\n' });
  assert.match((await run(root)).red, /chưa có báo cáo soát/);
});

test('báo cáo chỉ soát phần vừa đổi, hay còn tệp chưa xem: không đủ để ra mắt; lời phân xử trong đó vẫn dùng được', async () => {
  const root = makeRepo(FILES, HEAVY);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  save(root, { 'src/a.ts': 'export const FEE = 2;\n' });
  const part = contentId(context(root));
  assert.notEqual(part, wholeId(context(root)));
  const rows = '\n## Phân xử\n| Mã | Kết luận | Dòng quyết định | Lý do |\n|---|---|---|---|\n| aaaaaaaaaa | vô hại | src/a.ts:1 | đúng phí mới |\n';
  save(root, { 'soat/viec.md': report(part, { rows }) });
  assert.equal((await run(root, { launch: false })).status, 'ok');
  assert.match((await run(root)).red, new RegExp(`toàn bộ phần Nặng.*${wholeId(context(root))}`));
  assert.equal(verdictBook(context(root))('aaaaaaaaaa').ok, true);
  save(root, { 'soat/ra-mat.md': report(wholeId(context(root)), { unread: '- src/b.ts: hết giờ' }) });
  assert.match((await run(root)).red, /chưa xem src\/b\.ts/);
});

test('--launch in mã của toàn bộ phần Nặng ở đầu, không in mã của phần vừa đổi; --full như cũ', async () => {
  const root = makeRepo(FILES, HEAVY);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  save(root, { 'src/a.ts': 'export const FEE = 2;\n' });
  const [whole, part] = [wholeId(context(root)), contentId(context(root))];
  const top = async (launch) => (await runCheck({ root, mode: 'full', launch })).text.split('\n').slice(0, 3).join('\n');
  assert.match(await top(true), new RegExp(`Mã nội dung toàn bộ phần Nặng \\(2 tệp\\): ${whole}`));
  assert.doesNotMatch(await top(true), new RegExp(part));
  assert.match(await top(false), new RegExp(`Mã nội dung: ${part}`));
});
