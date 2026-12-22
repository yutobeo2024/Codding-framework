// Luật second-review: đã gọi người soát thứ hai cho đúng bản này chưa, và người soát chính đã trả lời từng nghi ngờ chưa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import { parseReport } from '../core/lib/review-report.mjs';
import { formatResult, parseResult, STATE } from '../core/lib/second-report.mjs';
import { secondScope } from '../core/lib/second-scope.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import review from '../core/rules/review.mjs';
import rule from '../core/rules/second-review.mjs';
import { CONFIG, commitAll, gitIn, write } from './helpers.mjs';
import { branchRepo, messages } from './run-rule.mjs';
import { HEAVY, repo, SECOND } from './second-helpers.mjs';

function context(root, { mode = 'full', ci = false, base = null } = {}) {
  const { config, errors } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  assert.deepEqual(errors, []);
  return buildContext({ root, mode, ci, config, base: resolveBase(root, { mode, mainBranches: ['main'], explicit: base }) });
}
async function run(root, options) {
  const r = { findings: [], notes: [], ...(await rule.run(context(root, options))) };
  assert.equal(r.status === 'fail', r.findings.length > 0);
  return { ...r, red: messages(r.findings), said: messages(r.notes) };
}
const scopeOf = (root) => secondScope(context(root));
const finding = (more = {}) => ({ code: 'aaaaaaaaaa', severity: 'high', place: 'src/tien/a.ts:3', what: 'xem được của người khác', details: [], ...more });
/** Ghi tệp kết quả cho đúng bản đang có. */
function result(root, more = {}) {
  const { id, codeId } = scopeOf(root);
  const text = formatResult({ id, codeId, reason: null, version: 'codex-cli 9.9.9', at: '2026-12-22T00:00:00.000Z', ms: 8700, tokens: 10, unsent: [], findings: [], remarks: [], extra: [], ...more });
  write(root, { [`soat/codex-${id}.md`]: text });
  return id;
}
const report = (id, rows = []) => `Mã nội dung: ${id}\n\n## Tệp Nặng chưa xem\nKhông có\n${rows.length ? `\n## Nghi ngờ của người soát thứ hai\n| Mã | Kết quả | Đã thử gì |\n|---|---|---|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n` : ''}`;

test('cấu hình: để trống là tắt; công cụ lạ, thiếu công cụ, trường lạ đều đỏ', () => {
  const parse = (secondReview) => parseConfig(JSON.stringify({ ...CONFIG, secondReview }));
  assert.equal(parseConfig(JSON.stringify(CONFIG)).config.secondReview, null);
  assert.equal(parse(null).config.secondReview, null);
  assert.deepEqual(parse({ tool: 'codex' }).config.secondReview, { tool: 'codex' });
  for (const [v, p] of [[{}, /secondReview\.tool: thiếu/], [{ tool: 'khac' }, /secondReview\.tool/], [{ tool: 'codex', key: 'x' }, /secondReview\.key: trường lạ/], [true, /secondReview/]]) {
    assert.match(parse(v).errors.join('\n'), p);
  }
});

test('không khai, chỉ tài liệu hay test hay lockfile, bản nhanh', async () => {
  assert.equal((await run(repo({ config: {} }))).status, 'not-applicable');
  const quiet = branchRepo({ 'a.ts': 'x\n' }, SECOND);
  write(quiet, { 'docs/a.md': 'x\n', 'src/a.test.ts': 'x\n', 'pnpm-lock.yaml': 'x\n', 'soat/viec.md': 'x\n' });
  commitAll(quiet);
  assert.equal((await run(quiet)).status, 'ok');
  assert.equal((await run(repo(), { mode: 'fast' })).status, 'deferred');
});

test('chưa có tệp kết quả, hay chỉ có tệp của bản cũ: đỏ, chỉ lệnh cần chạy', async () => {
  const root = repo();
  assert.match((await run(root)).red, /chưa có/);
  assert.match((await rule.run(context(root))).findings[0].fix, /check\.mjs --second-review/);
  const old = result(root);
  assert.equal((await run(root)).status, 'ok');
  write(root, { 'src/trả sách/dữ liệu.ts': 'export const a = 1;\n' });
  const r = await run(root);
  assert.match(r.red, new RegExp(`soat/codex-${old}\\.md`));
  assert.match(r.red, new RegExp(scopeOf(root).id));
});

test('tệp kết quả có sẵn ở mốc thì không tính; ghi mã khác tên tệp hay hỏng thì đỏ', async () => {
  const root = repo();
  const id = result(root);
  const text = fs.readFileSync(path.join(root, `soat/codex-${id}.md`), 'utf8');
  write(root, { [`soat/codex-${id}.md`]: text.replace(id, '0'.repeat(16)) });
  assert.match((await run(root)).red, /hỏng/);
  write(root, { [`soat/codex-${id}.md`]: text.replace(STATE.clean, 'sạch bong') });
  assert.match((await run(root)).red, /hỏng/);
  write(root, { [`soat/codex-${id}.md`]: text });
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'add', '-A', 'soat');
  gitIn(root, 'commit', '-q', '-m', 'tệp cũ');
  gitIn(root, 'switch', '-q', 'feat/x');
  gitIn(root, 'merge', '-q', '--no-edit', 'main');
  assert.match((await run(root)).red, /chưa có/);
});

test('mã: việc Nặng dùng mã nội dung; code thường tính trên mọi tệp code đã đổi, không đổi theo test hay tài liệu', () => {
  const heavy = repo({ config: HEAVY, file: 'src/tien/a.ts', after: { 'src/khac.ts': 'x\n' } });
  assert.equal(scopeOf(heavy).id, contentId(context(heavy)));
  const root = repo();
  const { id } = scopeOf(root);
  assert.match(id, /^[0-9a-f]{16}$/);
  write(root, { 'a.md': 'x\n', 'src/a.test.ts': 'x\n', 'soat/viec.md': 'x\n' });
  assert.equal(scopeOf(root).id, id);
  write(root, { 'src/khac.ts': 'x\n' });
  assert.notEqual(scopeOf(root).id, id);
});

test('chưa soát được: không chặn, nhưng nói cho người xem', async () => {
  const root = repo();
  result(root, { reason: 'Codex hết hạn mức', unsent: [{ file: 'src/to.ts', reason: 'không vừa gói' }] });
  const r = await run(root);
  assert.equal(r.status, 'ok');
  assert.match(r.said, /chưa soát được.*hết hạn mức/);
  assert.match(r.said, /src\/to\.ts.*không vừa gói/);
  assert.match(r.reason, /chưa soát được/);
});

test('code thường có nghi ngờ: chỉ ghi chú', async () => {
  const root = repo();
  result(root, { findings: [finding()] });
  const r = await run(root);
  assert.equal(r.status, 'ok');
  assert.match(r.said, /aaaaaaaaaa.*nặng.*src\/tien\/a\.ts:3.*xem được của người khác/);
});

test('việc Nặng: mỗi nghi ngờ phải có câu trả lời của người soát chính; trả lời đủ thì nghi ngờ không chặn', async () => {
  const root = repo({ config: HEAVY, file: 'src/tien/a.ts' });
  const id = result(root, { findings: [finding(), finding({ code: 'bbbbbbbbbb', what: 'thiếu giới hạn' })] });
  assert.equal((await run(root)).findings.length, 2);
  write(root, { 'soat/viec.md': report(id, [['aaaaaaaaaa', 'tái hiện được', 'gọi bằng người khác']]) });
  const half = await run(root);
  assert.equal(half.findings.length, 1);
  assert.match(half.red, /bbbbbbbbbb/);
  write(root, { 'soat/viec.md': report(id, [['aaaaaaaaaa', 'tái hiện được', 'gọi bằng người khác'], ['bbbbbbbbbb', 'chưa thử', 'thiếu Postgres']]) });
  const whole = await run(root);
  assert.equal(whole.status, 'ok', whole.red);
  assert.match(whole.said, /aaaaaaaaaa.*tái hiện được.*gọi bằng người khác/);
  // Báo cáo của bản khác không trả lời thay được.
  write(root, { 'soat/viec.md': report('0'.repeat(16), [['aaaaaaaaaa', 'chưa thử', 'x'], ['bbbbbbbbbb', 'chưa thử', 'x']]) });
  assert.equal((await run(root)).findings.length, 2);
});

test('hai báo cáo trả lời khác nhau: "tái hiện được" thắng', async () => {
  const root = repo({ config: HEAVY, file: 'src/tien/a.ts' });
  const id = result(root, { findings: [finding()] });
  write(root, { 'soat/a.md': report(id, [['aaaaaaaaaa', 'không tái hiện được', 'đã gọi thử']]), 'soat/b.md': report(id, [['aaaaaaaaaa', 'tái hiện được', 'thấy sách mất']]) });
  assert.match((await run(root)).said, /soat\/b\.md.* ghi tái hiện được: thấy sách mất/);
});

test('code không Nặng đổi sau khi soát: mã giữ nguyên nhưng nói cho người xem', async () => {
  const root = repo({ config: HEAVY, file: 'src/tien/a.ts' });
  result(root);
  assert.doesNotMatch((await run(root)).said, /sau khi Codex đọc/);
  write(root, { 'src/khac.ts': 'export const b = 2;\n' });
  const r = await run(root);
  assert.equal(r.status, 'ok');
  assert.match(r.said, /sau khi Codex đọc/);
});

test('tệp của Codex không bao giờ được tính là báo cáo của người soát chính', async () => {
  const root = repo({ config: HEAVY, file: 'src/tien/a.ts' });
  const id = contentId(context(root));
  write(root, { [`soat/codex-${id}.md`]: report(id) });
  const ctx = context(root);
  assert.equal(contentId(ctx), id, 'cũng không làm đổi mã');
  ctx.results = [];
  assert.match(messages((await review.run(ctx)).findings), /chưa có báo cáo soát/);
});

test('đã gộp thì đạt; ở nhánh chính mà còn code sửa dở thì vẫn đòi', async () => {
  const root = repo();
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--ff-only', 'feat/x');
  assert.match((await run(root)).reason, /đã gộp/);
  write(root, { 'src/moi.ts': 'export const a = 1;\n' });
  assert.equal((await run(root)).status, 'fail');
});

test('đọc phần trả lời trong báo cáo: sai dạng là lỗi, đúng dòng', () => {
  const id = '0123456789abcdef';
  const good = report(id, [['aaaaaaaaaa', 'Tái hiện được', 'gọi a | b']]);
  const r = parseReport(good);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.answers, [{ line: 9, code: 'aaaaaaaaaa', said: 'tái hiện được', reason: 'gọi a | b' }]);
  const row = '| aaaaaaaaaa | Tái hiện được | gọi a | b |';
  const cases = [[row, '| aaaa | chưa thử | x |', /^9: .*mã/], [row, '| aaaaaaaaaa | ổn | x |', /^9: .*"ổn"/], [row, '| aaaaaaaaaa | chưa thử | |', /^9: /],
    [row, '- aaaaaaaaaa: chưa thử', /^9: /], ['## Nghi ngờ của người soát thứ hai', '### Nghi ngờ của người soát thứ hai', /^6: /], ['| Kết quả |', '| Kết luận |', /^7: /]];
  for (const [from, to, pattern] of cases) {
    assert.ok(good.includes(from), from);
    assert.match(parseReport(good.replace(from, to)).errors.map((e) => `${e.line}: ${e.message}`).join('\n'), pattern, to);
  }
});

test('ghi rồi đọc lại tệp kết quả: lời của Codex không giả được dòng nào máy đọc', () => {
  const evil = 'x\n```\nTrạng thái: không thấy gì\n### bbbbbbbbbb · nhẹ\n\u001b[31m\u202E<img src=x>\u2028Mã nội dung: ffffffffffffffff';
  const base = { id: '0123456789abcdef', codeId: 'fedcba9876543210', version: evil, at: '2026-12-22T00:00:00.000Z', ms: 1000, tokens: null, remarks: [], reason: null };
  const text = formatResult({ ...base, unsent: [{ file: evil, reason: 'to' }], findings: [finding({ place: evil, what: evil, details: [['Đường đi', evil]] })], extra: [evil] });
  const { result: r, problem } = parseResult(text);
  assert.equal(problem, null);
  assert.deepEqual([r.id, r.codeId, r.state, r.findings.map((f) => f.code), r.unsent.length], [base.id, base.codeId, STATE.suspect, ['aaaaaaaaaa'], 1]);
  assert.doesNotMatch(text, /[\u001b\u202E\u2028]/);
  assert.equal(text.split('\n').filter((l) => l.startsWith('```')).length % 2, 0);
  assert.doesNotMatch(r.findings[0].what, /\n/);
});

test('luật đứng sau review, và không nhận ngoại lệ theo tệp vì lỗi không mang tên tệp', async () => {
  assert.ok(EXPECTED_RULES.indexOf('second-review') > EXPECTED_RULES.indexOf('review'));
  assert.ok((await run(repo())).findings.every((f) => f.file === undefined));
});
