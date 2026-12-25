// Người soát bắt buộc ở mức Nặng: báo cáo soat/<tên>.md, lời phân xử, và cách luật review đọc kết quả của luật mutation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext, runCheck } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import { parseReport } from '../core/lib/review-report.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import evidence from '../core/rules/evidence.mjs';
import mutation from '../core/rules/mutation.mjs';
import review from '../core/rules/review.mjs';
import { EVIDENCE, check as checkEvidence, evidenceRepo, page } from './evidence-helpers.mjs';
import { commitAll, gitIn, tmpDir, write } from './helpers.mjs';
import { branchRepo, messages } from './run-rule.mjs';

const TOOL = `import fs from 'node:fs';
fs.copyFileSync('bao-cao.json', process.env.HARNESS_MUTATION_OUT);
`;
const PLAIN = { protectedTests: ['**/*.test.ts'], heavy: { paths: ['src/**'] } };
const WITH_TOOL = { ...PLAIN, heavy: { paths: ['src/**'], mutation: { command: 'node cong-cu.mjs' } } };
const OLD = 'export const MAX = 14;\nexport const FEE = 5;\n';
const NOW = 'export const MAX = 30;\nexport const FEE = 5;\n';

/** Báo cáo đúng dạng. rows: [mã, kết luận, dòng quyết định, lý do]. */
export const report = (id, rows = [], unread = 'Không có') => `# Báo cáo soát

Mã nội dung: ${id}

## Phát hiện
Không thấy lỗi.

## Tệp Nặng chưa xem
${unread}
${rows.length ? `\n## Phân xử\n| Mã | Kết luận | Dòng quyết định | Lý do |\n|---|---|---|---|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n` : ''}`;

function repo(config = PLAIN, { before = {}, after = { 'src/a.ts': NOW } } = {}) {
  const root = branchRepo({ '.gitignore': 'bao-cao.json\n', 'cong-cu.mjs': TOOL, 'src/a.ts': OLD, ...before }, config);
  write(root, after);
  commitAll(root);
  return root;
}

function context(root, { mode = 'full', ci = false, base: explicit = null } = {}) {
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  return buildContext({ root, mode, ci, config, base: resolveBase(root, { mode, mainBranches: ['main'], explicit }) });
}
const idOf = (root) => contentId(context(root));

/** Chạy mutation rồi review như check làm. */
async function run(root, options) {
  const ctx = context(root, options);
  if (!fs.existsSync(path.join(root, 'bao-cao.json'))) write(root, { 'bao-cao.json': { files: {} } });
  const measured = { findings: [], notes: [], ...(await mutation.run(ctx)), id: 'mutation' };
  ctx.results = [measured];
  const r = { findings: [], notes: [], ...(await review.run(ctx)) };
  assert.equal(r.status === 'fail', r.findings.length > 0);
  return { ...r, measured, red: messages(r.findings), sites: measured.notes.filter((n) => n.site).map((n) => n.site) };
}

test('chưa khai, không Nặng, bản nhanh', async () => {
  assert.equal((await run(repo({}))).status, 'not-applicable');
  assert.equal((await run(repo(PLAIN, { after: { 'ghi-chu.md': 'x' } }))).status, 'ok');
  assert.equal((await run(repo(), { mode: 'fast' })).status, 'deferred');
});

test('mốc chưa khai heavy (vừa cài hoặc vừa bật): chưa đòi báo cáo; khai rồi, hay mốc hỏng, thì vẫn đòi', async () => {
  const declared = { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], ...PLAIN };
  const from = (old) => repo(PLAIN, { before: { 'harness.json': old }, after: { 'src/a.ts': NOW, 'harness.json': declared } });
  for (const old of [{ version: '1.0.0' }, { version: '1.0.0', heavy: null }]) {
    for (const mode of ['fast', 'full']) {
      const r = await run(from(old), { mode });
      assert.equal(r.status, 'not-applicable', r.red);
      assert.match(r.reason, /bản trước chưa khai heavy/);
    }
  }
  for (const old of [declared, '{ hỏng']) assert.match((await run(from(old))).red, /chưa có báo cáo soát/);
});

test('thiếu báo cáo, hoặc báo cáo của bản cũ: đỏ, in mã đúng và mã đang ghi', async () => {
  const root = repo();
  const id = idOf(root);
  assert.match((await run(root)).red, new RegExp(`chưa có báo cáo soát.*${id}`));
  write(root, { 'soat/viec.md': report(id) });
  const good = await run(root);
  assert.equal(good.status, 'ok', good.red);
  assert.match(good.reason, /soat\/viec\.md.*không biết người soát có độc lập/);
  write(root, { 'src/a.ts': NOW.replace('30', '31') });
  assert.match((await run(root)).red, new RegExp(`soat/viec\\.md ghi mã ${id}.*${idOf(root)}`));
});

test('code Nặng trong kho con đổi sau khi soát: mã đổi, báo cáo cũ hết hiệu lực; bản tải không kèm kho con cho cùng mã', async () => {
  const root = repo();
  const sub = path.join(root, 'src', 'loi');
  fs.mkdirSync(sub);
  gitIn(sub, 'init', '-q', '-b', 'main');
  gitIn(sub, 'config', 'user.name', 'Thử');
  gitIn(sub, 'config', 'user.email', 'thu@example.invalid');
  const save = (fee) => {
    write(sub, { 'phi.ts': `export const phi = ${fee};\n` });
    const dirty = idOf(root);
    commitAll(sub);
    gitIn(root, '-c', 'advice.addEmbeddedRepo=false', 'add', 'src/loi');
    commitAll(root);
    return dirty;
  };
  save(1);
  const first = idOf(root);
  write(root, { 'soat/a.md': report(first) });
  commitAll(root);
  assert.equal((await run(root)).status, 'ok');

  assert.notEqual(save(999), first, 'sửa dở trong kho con cũng phải đổi mã');
  const second = idOf(root);
  assert.notEqual(second, first);
  assert.match((await run(root)).red, /báo cáo soát là của bản khác/);

  const bare = path.join(tmpDir('khong-kem'), 'kho');
  gitIn(root, 'clone', '-q', '--no-recurse-submodules', root, bare);
  gitIn(bare, 'checkout', '-q', '-B', 'main', gitIn(root, 'rev-parse', 'main').trim());
  gitIn(bare, 'checkout', '-q', '-B', 'viec', gitIn(root, 'rev-parse', 'HEAD').trim());
  gitIn(bare, 'update-ref', 'refs/remotes/origin/main', 'main');
  assert.equal(idOf(bare), second, 'CI không tải kho con vẫn phải ra đúng mã đó');
});

test('chỉ thêm test, hay nhánh chính nhận việc khác: không phải soát lại', async () => {
  const root = repo();
  write(root, { 'soat/viec.md': report(idOf(root)), 'src/a.test.ts': 'x\n' });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'main');
  write(root, { 'khac.md': 'việc khác\n' });
  commitAll(root);
  gitIn(root, 'switch', '-q', '--detach');
  gitIn(root, 'merge', '-q', '--no-ff', '-m', 'gộp thử', 'feat/x');
  const r = await run(root, { ci: true });
  assert.equal(r.status, 'ok', r.red);
  assert.doesNotMatch(r.reason, /đã gộp/);
});

test('báo cáo có sẵn ở mốc thì không tính, dù trùng mã', async () => {
  const probe = repo();
  const id = idOf(probe);
  const root = repo(PLAIN, { before: { 'soat/cu.md': report(id) } });
  assert.equal(idOf(root), id);
  assert.match((await run(root)).red, /chưa có báo cáo soát/);
});

test('báo cáo không bao giờ tính vào mức Nặng, dù paths khai rộng', async () => {
  const root = repo({ ...PLAIN, heavy: { paths: ['**'] } });
  const id = idOf(root);
  write(root, { 'soat/viec.md': report(id) });
  assert.equal(idOf(root), id);
  assert.equal((await run(root)).status, 'ok');
});

test('còn tệp chưa xem, thiếu mục đó, hay sai dạng: đỏ, chỉ đúng chỗ', async () => {
  const root = repo();
  const id = idOf(root);
  const redOf = async (text) => { write(root, { 'soat/viec.md': text }); return (await run(root)).red; };
  assert.match(await redOf(report(id, [], '- src/a.ts: hết thời gian')), /chưa xem.*src\/a\.ts.*hết thời gian/);
  assert.match(await redOf(report(id).replace('## Tệp Nặng chưa xem\nKhông có\n', '')), /thiếu mục "## Tệp Nặng chưa xem"/);
  assert.match(await redOf(report(id).replace('Mã nội dung: ', 'Mã nội dung ')), /soat\/viec\.md:3.*Mã nội dung/);
  // Hai báo cáo cùng mã: một bản nói chưa xem thì vẫn còn chỗ chưa xem.
  write(root, { 'soat/viec.md': report(id), 'soat/hai.md': report(id, [], '- src/a.ts: chưa kịp') });
  assert.match((await run(root)).red, /soat\/hai\.md.*src\/a\.ts/);
});

test('đọc báo cáo: NFD, BOM, CRLF đều nhận; chữ trong khối code không tính', () => {
  const id = '0123456789abcdef';
  const text = report(id, [['aaaaaaaaaa', 'vô hại', 'src/a.ts:1', 'vì a || b vẫn đúng']]);
  for (const t of [text, text.normalize('NFD'), `\uFEFF${text.replaceAll('\n', '\r\n')}`, `\`\`\`\nMã nội dung: ffffffffffffffff\n## Phân xử\n\`\`\`\n${text}`]) {
    const r = parseReport(t);
    assert.deepEqual(r.errors, []);
    assert.equal(r.id, id);
    assert.deepEqual(r.unread, []);
    assert.deepEqual(r.verdicts.map(({ site, verdict, place, reason }) => [site, verdict, place, reason]), [['aaaaaaaaaa', 'vô hại', 'src/a.ts:1', 'vì a || b vẫn đúng']]);
  }
});

test('đọc báo cáo: dòng trông giống mà sai dạng là lỗi, chỉ đúng dòng', () => {
  const id = '0123456789abcdef';
  const row = '| aaaaaaaaaa | vô hại | src/a.ts:1 | đúng |';
  const text = report(id, [['aaaaaaaaaa', 'vô hại', 'src/a.ts:1', 'đúng']]);
  const errors = (from, to) => { assert.ok(text.includes(from), from); return parseReport(text.replace(from, to)).errors.map((e) => `${e.line}: ${e.message}`).join('\n'); };
  assert.equal(errors(row, row), '');
  const cases = [
    [`Mã nội dung: ${id}`, 'Mã nội dung: 0123', /^3: /], [`Mã nội dung: ${id}`, `**Mã nội dung:** ${id}`, /^3: /],
    [`Mã nội dung: ${id}`, '', /không có dòng "Mã nội dung/], ['Không có\n', 'xem hết rồi\n', /^9: /], ['Không có\n', '\n', /^8: .*trống/],
    ['Không có\n', '- src/a.ts\n', /^9: /], ['Không có\n', 'Không có\n- src/a.ts: chưa kịp\n', /vừa ghi "Không có"/],
    ['## Tệp Nặng chưa xem', '### Tệp Nặng chưa xem', /^8: /], ['## Phân xử', '**Phan xu**', /^11: /],
    ['| Mã | Kết luận |', '| Mã chỗ | Kết luận |', /^12: /], [row, row.replace('aaaaaaaaaa', 'aaaa'), /^14: .*mã/], [row, row.replace('vô hại', 'ổn'), /^14: .*"ổn"/],
    [row, '- aaaaaaaaaa: vô hại', /^14: /], ['## Phát hiện', `## Phân xử\n${row}\n## Phát hiện`, /hai mục/], ['## Phát hiện', '```\n## Phát hiện', /^5: .*không đóng/],
  ];
  for (const [from, to, pattern] of cases) assert.match(errors(from, to), pattern, to);
});

const at = (line, column, length, to = 'false') => ({ mutatorName: 'X', replacement: to, location: { start: { line, column }, end: { line, column: column + length } } });
const measuredAs = (root, source, mutants) => write(root, { 'bao-cao.json': { files: { 'src/a.ts': { source, mutants } } } });

test('dòng máy không làm sai được: đỏ tới khi có lời vô hại hợp lệ; có hại, chưa rõ, dòng không có thật không gỡ được', async () => {
  const root = repo(WITH_TOOL);
  const id = idOf(root);
  const waiting = await run(root);
  assert.equal(waiting.measured.status, 'ok', 'luật mutation chỉ nêu, luật review mới chặn');
  const [site] = waiting.sites;
  const withRows = async (...rows) => { write(root, { 'soat/viec.md': report(id, rows) }); return run(root); };
  assert.match((await withRows()).red, new RegExp(`máy không có cách làm sai dòng này: "export const MAX = 30;".*${site}`));
  const bad = [
    [[site, 'chưa rõ', 'src/a.ts:1', 'chưa hiểu'], /chưa rõ/], [[site, 'có hại', 'src/a.ts:1', 'sai hạn mức'], /có hại/],
    [[site, 'vô hại', 'src/a.ts:99', 'đúng'], /src\/a\.ts:99/], [[site, 'vô hại', 'src/khong-co.ts:1', 'đúng'], /khong-co/],
    [[site, 'vô hại', 'src/a.ts:3', 'đúng'], /src\/a\.ts:3.*trống/], [[site, 'vô hại', '', 'đúng'], /dòng quyết định/],
    [[site, 'vô hại', 'src/a.ts:1', ''], /lý do/], [[site, 'vô hại', '../ngoai.ts:1', 'đúng'], /ngoai/], [[site, 'vô hại', 'soat/viec.md:1', 'đúng'], /soat\/viec/],
    [['bbbbbbbbbb', 'vô hại', 'src/a.ts:1', 'đúng'], new RegExp(site)],
  ];
  for (const [row, pattern] of bad) {
    const r = await withRows(row);
    assert.equal(r.status, 'fail', row.join(' '));
    assert.match(r.red, pattern);
    assert.equal(r.findings.length, 1, r.red);
  }
  const good = await withRows([site, 'vô hại', 'src/a.ts:1', 'hạn mức mới do chủ dự án duyệt']);
  assert.equal(good.status, 'ok', good.red);
  assert.deepEqual(good.sites, []);
  assert.match(good.measured.reason, /1 chỗ người soát ghi vô hại/);
  // Hai báo cáo cùng mã nói khác nhau: lời nặng hơn thắng.
  write(root, { 'soat/hai.md': report(id, [[site, 'có hại', 'src/a.ts:1', 'quá hạn mức']]) });
  assert.match((await run(root)).red, /có hại/);
  // Lời của bản cũ không dùng được cho bản mới.
  write(root, { 'soat/hai.md': report('0000000000000000', [[site, 'vô hại', 'src/a.ts:1', 'đúng']]), 'soat/viec.md': report(id) });
  assert.match((await run(root)).red, new RegExp(site));
});

test('làm sai mà test vẫn xanh: lời vô hại gỡ được; không test nào chạy qua thì không', async () => {
  const root = repo(WITH_TOOL);
  const id = idOf(root);
  measuredAs(root, NOW, [{ ...at(1, 20, 2), status: 'Survived' }]);
  const { site } = (await run(root)).measured.findings[0];
  write(root, { 'soat/viec.md': report(id, [[site, 'vô hại', 'src/a.ts:1', 'không đổi kết quả']]) });
  const freed = await run(root);
  assert.deepEqual([freed.measured.status, freed.status], ['ok', 'ok'], messages(freed.measured.findings));
  assert.match(messages(freed.measured.notes), /test vẫn xanh.*vô hại.*không đổi kết quả/);
  measuredAs(root, NOW, [{ ...at(1, 20, 2), status: 'NoCoverage' }]);
  const uncovered = await run(root);
  assert.equal(uncovered.measured.findings[0].site, site);
  assert.equal(uncovered.measured.status, 'fail');
});

test('phân xử một trong ba chỗ giống nhau không miễn hai chỗ kia', async () => {
  const source = 'export const MAX = 14;\nexport const ok = (a, b) => a < 0 || b < 0;\n';
  const root = repo(WITH_TOOL, { after: { 'src/a.ts': source } });
  const id = idOf(root);
  const [whole, left, right] = [[28, 14], [28, 5], [37, 5]].map(([c, n]) => ({ ...at(2, c, n), status: 'Survived' }));
  measuredAs(root, source, [whole, left, right]);
  const sites = (await run(root)).measured.findings.map((f) => f.site);
  assert.equal(new Set(sites).size, 3);
  write(root, { 'soat/viec.md': report(id, [[sites[1], 'vô hại', 'src/a.ts:2', 'a không bao giờ âm']]) });
  assert.deepEqual((await run(root)).measured.findings.map((f) => f.site), [sites[0], sites[2]]);
});

test('hết giờ: mọi dòng đã có lời hợp lệ thì đạt, và lời đó còn dùng được khi CI chạy đủ giờ', async () => {
  const root = repo(WITH_TOOL);
  write(root, { 'cong-cu.mjs': 'setTimeout(() => {}, 60000);\n' });
  const slow = () => mutation.run(context(root), { timeoutMs: 1500 });
  const first = await slow();
  assert.equal(first.status, 'unchecked');
  write(root, { 'soat/viec.md': report(idOf(root), first.notes.map((n) => [n.site, 'vô hại', 'src/a.ts:1', 'đúng hạn mức'])) });
  assert.equal((await slow()).status, 'ok');
  write(root, { 'cong-cu.mjs': TOOL });
  const full = await run(root);
  assert.equal(full.status, 'ok', full.red);
});

test('đã gộp: nhánh chính nhận hai PR trong một lần đẩy, không đòi báo cáo đúng mã, lời phân xử của cả hai còn dùng được', async () => {
  const root = repo(WITH_TOOL);
  const before = gitIn(root, 'rev-parse', 'main');
  const [first] = (await run(root)).sites;
  write(root, { 'soat/mot.md': report(idOf(root), [[first, 'vô hại', 'src/a.ts:1', 'đúng']]) });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'switch', '-q', '-c', 'feat/y');
  write(root, { 'src/b.ts': 'export const RATE = 3;\n' });
  commitAll(root);
  const [second] = (await run(root)).sites;
  write(root, { 'soat/hai.md': report(idOf(root), [[second, 'vô hại', 'src/b.ts:1', 'đúng']]) });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'main');
  for (const b of ['feat/x', 'feat/y']) gitIn(root, 'merge', '-q', '--no-ff', '-m', `gộp ${b}`, b);
  const r = await run(root, { ci: true, base: before });
  assert.equal(r.status, 'ok', r.red);
  assert.match(r.reason, /đã gộp/);
  assert.deepEqual(r.sites, []);
  assert.match((await run(root)).reason, /đã gộp/, 'ở máy, không còn commit chưa đẩy');
  gitIn(root, 'switch', '-q', '--detach');
  assert.equal((await run(root, { ci: true, base: before })).status, 'fail', 'CI của PR không đứng ở nhánh chính');
});

test('ở nhánh chính: không có bản trên máy chủ thì nói không biết đã qua PR chưa; có thì chỉ nói không kiểm lại', async () => {
  const root = repo();
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--ff-only', 'feat/x');
  const alone = await run(root);
  assert.equal(alone.status, 'ok');
  assert.match(alone.reason, /đã gộp.*không có origin\/main.*không biết đã qua PR chưa.*chưa ai soát/);
  gitIn(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const pushed = await run(root);
  assert.match(pushed.reason, /đã gộp.*không kiểm lại/);
  for (const r of [alone, pushed]) assert.doesNotMatch(r.reason, /đã được kiểm/);
});

test('đứng ở nhánh chính mà code Nặng còn sửa dở: chưa phải đã gộp, vẫn đòi báo cáo; tệp thường sửa dở thì không', async () => {
  const root = repo();
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--ff-only', 'feat/x');
  write(root, { 'ghi-chu.md': 'chữ thường\n' });
  assert.match((await run(root)).reason, /đã gộp/);
  write(root, { 'src/moi.ts': 'export const FEE = 9;\n' });
  assert.match((await run(root)).red, /chưa có báo cáo soát/, 'tệp Nặng mới, chưa git add');
  commitAll(root);
  assert.match((await run(root)).reason, /đã gộp/);
  write(root, { 'src/a.ts': 'export const MAX = 99;\n' });
  assert.match((await run(root)).red, /chưa có báo cáo soát/, 'tệp Nặng có sẵn, đang sửa');
});

test('trang bằng chứng không đòi báo cáo soát khi luật này không đòi: đã gộp, hay repo chưa có mốc', async () => {
  const settings = { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], evidence: EVIDENCE, heavy: { paths: ['src/**'] } };
  const root = evidenceRepo({ before: { 'harness.json': settings } });
  write(root, { 'src/tien.ts': 'export const FEE = 5;\n' });
  commitAll(root);
  await checkEvidence(root);
  assert.match(page(root), /phải có báo cáo soát/);
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--ff-only', 'feat/x');
  await checkEvidence(root);
  assert.doesNotMatch(page(root), /phải có báo cáo soát/);
  gitIn(root, 'switch', '-q', '--orphan', 'moi');
  gitIn(root, 'checkout', '-q', 'feat/x', '--', '.');
  commitAll(root);
  gitIn(root, 'branch', '-q', '-M', 'moi', 'main');
  await checkEvidence(root);
  assert.doesNotMatch(page(root), /phải có báo cáo soát/);
});

test('trang bằng chứng ở nhánh vừa bật mức Nặng: không nói phải có báo cáo, cũng không trông như đã có người soát; --launch thì vẫn đòi', async () => {
  const root = evidenceRepo();
  write(root, { 'harness.json': { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], evidence: EVIDENCE, heavy: { paths: ['src/**'] } }, 'src/tien.ts': 'export const FEE = 5;\n' });
  commitAll(root);
  await checkEvidence(root);
  assert.doesNotMatch(page(root), /phải có báo cáo soát/);
  assert.match(page(root), /Chưa có người soát/);
  assert.doesNotMatch(page(root), /Có báo cáo của người soát|href="#nguoi-soat"/);
  await evidence.run({ ...context(root), launch: true });
  assert.match(page(root), /phải có báo cáo soát/);
});

test('check chạy review sau mutation và đưa kết quả cho nó; khai mutation mà không có kết quả thì đỏ', async () => {
  assert.equal(EXPECTED_RULES[EXPECTED_RULES.indexOf('mutation') + 1], 'review');
  const root = repo(WITH_TOOL);
  write(root, { 'soat/viec.md': report(idOf(root)) });
  const rulesDir = tmpDir('luat');
  const core = new URL('../core/rules/', import.meta.url);
  const place = (id, body) => fs.writeFileSync(path.join(rulesDir, `${id}.mjs`), body);
  for (const id of EXPECTED_RULES) place(id, `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return { status: 'ok' }; } };\n`);
  place('review', `export { default } from '${new URL('review.mjs', core).href}';\n`);
  place('mutation', "export default { id: 'mutation', title: 'm', modes: ['fast', 'full'], async run() { return { status: 'ok', notes: [{ file: 'src/a.ts', site: 'cccccccccc', message: 'chỗ này [mã cccccccccc]' }] }; } };\n");
  const r = await runCheck({ root, mode: 'full', rulesDir });
  assert.match(r.text, /LỖI \[review\] src\/a\.ts: chỗ này \[mã cccccccccc\]/);
  const ctx = context(root);
  assert.match(messages((await review.run(ctx)).findings), /không có kết quả.*mutation/);
});
