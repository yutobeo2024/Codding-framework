import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { parseConfig } from '../core/lib/config.mjs';
import { BaselineError, listChanges, resolveBase } from '../core/lib/git.mjs';
import { matchGlob } from '../core/lib/glob.mjs';
import { applyExceptions } from '../core/lib/exceptions.mjs';
import { parseArgs, runCheck } from '../core/check.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { CONFIG, commitAll, gitIn, lines, makeRepo, tmpDir, write } from './helpers.mjs';

const full = { mode: 'full', mainBranches: ['main'] };

test('cấu hình: đúng thì điền mặc định; trường lạ, thiếu lệnh, sai kiểu đều là lỗi', () => {
  const ok = parseConfig(JSON.stringify(CONFIG));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.config.maxLines.limit, 400);
  const errs = (c) => parseConfig(JSON.stringify({ ...CONFIG, ...c })).errors.join('\n');
  assert.match(errs({ maxLine: {} }), /maxLine: trường lạ/);
  assert.match(errs({ maxLines: { limit: '400' } }), /maxLines\.limit/);
  assert.match(errs({ profile: 'typescript', packages: [{ path: '.', types: 'tsc' }] }), /packages\[0\]\.lint: thiếu lệnh/);
  assert.match(errs({ exceptions: [{ rule: 'max-lines', file: 'a', reason: 'b', expires: '31/12/2026', approvedBy: 'c' }] }), /expires/);
  assert.match(parseConfig('{').errors[0], /không phải JSON/);
});

test('cấu hình: ngoại lệ ghi sai mã luật thì báo ngay, vì nó không bao giờ có tác dụng', () => {
  const e = { file: 'a.ts', reason: 'gấp', expires: '2026-12-31', approvedBy: 'x' };
  const errors = (rule) => parseConfig(JSON.stringify({ ...CONFIG, exceptions: [{ ...e, rule }] })).errors.join('\n');
  assert.match(errors('max-line'), /exceptions\[0\]\.rule.*max-lines/);
  for (const id of EXPECTED_RULES.filter((r) => !['evidence', 'permissions', 'mutation', 'review', 'second-review', 'migration-safety', 'migration-rollback'].includes(r))) assert.equal(errors(id), '', id);
  for (const id of ['migration-safety', 'migration-rollback']) assert.match(errors(id), /exceptions\[0\]\.sha256: thiếu/, `${id} nhận ngoại lệ, nhưng phải kèm mã băm`);
  assert.match(errors('evidence'), /exceptions\[0\]\.rule/, 'bằng chứng không nhận ngoại lệ, nếu không trang và check sẽ lệch nhau');
  assert.match(errors('permissions'), /exceptions\[0\]\.rule/, 'một ngoại lệ theo tệp sẽ miễn cả bảng quyền');
  assert.match(errors('mutation'), /exceptions\[0\]\.rule/, 'một ngoại lệ theo tệp sẽ miễn mọi chỗ test không giữ được');
  for (const id of ['review', 'second-review']) assert.match(errors(id), /exceptions\[0\]\.rule/, `một ngoại lệ sẽ miễn cả việc soát: ${id}`);
});

test('cấu hình evidence: để trống được, điền mặc định; thiếu lệnh, tên cỡ màn hình sai hay trùng đều đỏ', () => {
  const parse = (evidence) => parseConfig(JSON.stringify({ ...CONFIG, evidence }));
  assert.equal(parseConfig(JSON.stringify(CONFIG)).config.evidence, null);
  assert.equal(parse(null).config.evidence, null);
  const good = { command: 'pnpm exec playwright test', screens: ['may-tinh', 'dien-thoai'] };
  assert.deepEqual(parse(good).config.evidence, { dir: 'bang-chung', ...good });
  const bad = [
    [{ screens: ['a'] }, /evidence\.command: thiếu/], [{ command: 'x' }, /evidence\.screens: thiếu/],
    [{ ...good, screens: [] }, /evidence\.screens/], [{ ...good, screens: ['a', 'a'] }, /evidence\.screens/],
    [{ ...good, screens: ['Máy tính'] }, /evidence\.screens/], [{ ...good, dir: '../ngoai' }, /evidence\.dir/],
    [{ ...good, dir: '.' }, /evidence\.dir/], [{ ...good, dir: 'a\\b' }, /evidence\.dir/], [{ ...good, dir: 'a/' }, /evidence\.dir/],
    [{ ...good, folder: 'x' }, /evidence\.folder: trường lạ/], ['bang-chung', /evidence/],
  ];
  for (const [value, pattern] of bad) assert.match(parse(value).errors.join('\n'), pattern, JSON.stringify(value));
});

test('mẫu đường dẫn', () => {
  assert.ok(matchGlob('src/a/b.pg.test.ts', '*.pg.test.ts'));
  assert.ok(matchGlob('src/x.spec.tsx', '**/*.{test,spec}.{ts,tsx}'));
  assert.ok(matchGlob('drizzle/0001_a.sql', 'drizzle/*.sql'));
  assert.ok(!matchGlob('drizzle/meta/a.sql', 'drizzle/*.sql'));
  assert.ok(!matchGlob('src/axts', 'src/a.ts'));
  assert.ok(matchGlob('harness/x\ny', 'harness/**'), 'tên tệp có ký tự xuống dòng không được thoát khỏi mẫu');
});

test('mốc: nhánh lấy điểm rẽ; nhánh chính lấy commit trước; pre-commit lấy HEAD', () => {
  const root = makeRepo();
  const first = gitIn(root, 'rev-parse', 'HEAD');
  write(root, { 'a.txt': 'a' });
  const second = commitAll(root);
  assert.deepEqual(resolveBase(root, full), { sha: first, kind: 'parent' });
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  write(root, { 'b.txt': 'b' });
  const third = commitAll(root);
  assert.deepEqual(resolveBase(root, full), { sha: second, kind: 'merge-base' });
  assert.deepEqual(resolveBase(root, { ...full, mode: 'fast' }), { sha: second, kind: 'merge-base' }, 'pre-commit trên nhánh dùng cùng mốc với CI');
  assert.deepEqual(resolveBase(root, { mode: 'fast', mainBranches: ['khong-co'] }), { sha: third, kind: 'head-fallback' });
  assert.deepEqual(resolveBase(root, { mode: 'fast', mainBranches: ['feat/x'] }), { sha: third, kind: 'head' });
  assert.equal(resolveBase(root, { ...full, explicit: first }).sha, first);
  assert.equal(resolveBase(root, { ...full, explicit: '0'.repeat(40) }).kind, 'merge-base');
});

test('mốc: clone nông thì báo lỗi kèm cách sửa, không đoán', () => {
  const origin = makeRepo();
  write(origin, { 'a.txt': 'a' });
  commitAll(origin);
  gitIn(origin, 'switch', '-q', '-c', 'feat/x');
  write(origin, { 'b.txt': 'b' });
  commitAll(origin);
  const clone = path.join(tmpDir('clone'), 'repo');
  gitIn(origin, 'clone', '-q', '--depth', '1', '--no-single-branch', pathToFileURL(origin).href, clone);
  assert.throws(() => resolveBase(clone, full), (e) => e instanceof BaselineError && /fetch-depth: 0/.test(e.fix));
});

test('mốc: repo chưa có commit', () => {
  const root = tmpDir();
  gitIn(root, 'init', '-q', '-b', 'main');
  assert.deepEqual(resolveBase(root, full), { sha: null, kind: 'initial' });
});

test('tệp đổi: nhận đổi tên sang thư mục khác, tệp mới chưa add, tên có dấu', () => {
  const root = makeRepo({ 'src/dài quá.ts': lines(50, 'dòng') });
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  fs.mkdirSync(path.join(root, 'lib'));
  fs.renameSync(path.join(root, 'src/dài quá.ts'), path.join(root, 'lib/dài quá.ts'));
  gitIn(root, 'add', '-A');
  write(root, { 'mới.ts': 'x' });
  const changes = listChanges(root, resolveBase(root, full), false);
  assert.deepEqual(changes, [
    { status: 'R', path: 'lib/dài quá.ts', oldPath: 'src/dài quá.ts' },
    { status: 'A', path: 'mới.ts', oldPath: null },
  ]);
});

test('ngoại lệ: còn hạn thì miễn; hết hạn chỉ đỏ khi tệp bị chạm', () => {
  const result = { id: 'max-lines', status: 'fail', findings: [{ file: 'a.ts', message: 'dài' }], notes: [] };
  const e = { rule: 'max-lines', file: 'a.ts', reason: 'gấp', expires: '2026-12-31', approvedBy: 'x' };
  const apply = (now, touched) => applyExceptions(result, { exceptions: [e], touched: new Set(touched), now: new Date(now) }).status;
  assert.equal(apply('2026-12-31T23:59:00Z', ['a.ts']), 'ok');
  assert.equal(apply('2027-01-01T00:00:00Z', ['a.ts']), 'fail');
  assert.equal(apply('2027-01-01T00:00:00Z', ['b.ts']), 'ok');
});

test('ngoại lệ hết hạn luôn hiện trong báo cáo, kể cả khi tệp đó không còn lỗi và không bị chạm', async () => {
  const e = { rule: 'max-lines', file: 'a.ts', reason: 'gấp', expires: '2026-12-31', approvedBy: 'x' };
  const root = makeRepo({}, { exceptions: [e, { ...e, file: 'b.ts', expires: '2027-06-30' }] });
  const run = (now) => runCheck({ root, mode: 'full', rulesDir: fakeRules(), now: new Date(now) });
  const late = await run('2027-01-01T00:00:00Z');
  assert.equal(late.exitCode, 0);
  assert.match(late.text, /a\.ts: ngoại lệ của luật max-lines đã hết hạn 2026-12-31/);
  assert.doesNotMatch(late.text, /b\.ts/);
  assert.doesNotMatch((await run('2026-12-31T12:00:00Z')).text, /hết hạn/);
});

test('ngoại lệ bớt test: chỉ miễn tới đúng số đã ghi', () => {
  const apply = (amount, extra, now = '2026-12-01') => applyExceptions(
    { id: 'tests-kept', status: 'fail', findings: [{ file: '.', message: 'bớt test', amount }], notes: [] },
    { exceptions: [{ rule: 'tests-kept', file: '.', reason: 'xóa tính năng', expires: '2026-12-31', approvedBy: 'x', ...extra }], touched: new Set(['a.test.ts']), now: new Date(now) },
  ).status;
  assert.equal(apply(3, { maxDrop: 3 }), 'ok');
  assert.equal(apply(3, { maxDrop: 3 }, '2027-01-02'), 'fail', 'lỗi tính trên cả repo thì hết hạn là đỏ, không chờ chạm tệp nào');
  assert.equal(apply(4, { maxDrop: 3 }), 'fail');
  assert.equal(apply(1, {}), 'fail');
});

/** Thư mục luật giả: mọi luật mong đợi đều đạt, trừ phần ghi đè. */
function fakeRules(overrides = {}, skip = []) {
  const dir = tmpDir('luat');
  for (const id of EXPECTED_RULES.filter((r) => !skip.includes(r))) {
    const body = overrides[id] ?? "{ status: 'ok' }";
    fs.writeFileSync(path.join(dir, `${id}.mjs`), `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run(ctx) { return ${body}; } };\n`);
  }
  return dir;
}

test('kết quả: xanh 0, đỏ 1, chưa kiểm 3 và trên CI là 1', async () => {
  const root = makeRepo();
  const run = (rulesDir, extra) => runCheck({ root, mode: 'full', rulesDir, ...extra });
  assert.equal((await run(fakeRules())).exitCode, 0);
  const unchecked = fakeRules({ secrets: "{ status: 'unchecked', reason: 'không có gitleaks' }" });
  assert.equal((await run(unchecked)).exitCode, 3);
  assert.equal((await run(unchecked, { ci: true })).exitCode, 1);
  const red = await run(fakeRules({ secrets: "{ status: 'fail', findings: [{ file: 'a', line: 2, message: 'lộ khóa', fix: 'gỡ' }] }" }));
  assert.equal(red.exitCode, 1);
  assert.match(red.text, /LỖI \[secrets\] a:2: lộ khóa\n {2}Cách sửa: gỡ/);
});

test('không lặng lẽ bỏ qua: thiếu tệp luật, luật bị hỏng, luật tự mâu thuẫn đều đỏ', async () => {
  const root = makeRepo();
  const run = (rulesDir) => runCheck({ root, mode: 'full', rulesDir });
  assert.match((await run(fakeRules({}, ['secrets']))).text, /thiếu tệp của phép kiểm/);
  assert.equal((await run(fakeRules({}, ['secrets']))).exitCode, 1);
  assert.equal((await run(fakeRules({ secrets: 'khongCo()' }))).exitCode, 1);
  assert.equal((await run(fakeRules({ secrets: "{ status: 'ok', findings: [{ message: 'x' }] }" }))).exitCode, 1);
  for (const body of ["{ status: 'dat' }", '{}', 'undefined', "{ status: 'fail' }", "{ status: 'unchecked' }", "{ status: 'not-applicable' }"]) {
    const result = await run(fakeRules({ secrets: body }));
    assert.equal(result.exitCode, 1, `luật trả ${body} phải đỏ`);
    assert.match(result.text, /LỖI \[secrets\]/);
  }
});

test('phép kiểm để dành cho --full: bản nhanh nói rõ là chưa chạy, bản đầy đủ mà còn để dành là đỏ', async () => {
  const root = makeRepo();
  const rulesDir = fakeRules({ secrets: "{ status: 'deferred', reason: '2 tệp cần Postgres' }" });
  const fast = await runCheck({ root, mode: 'fast', rulesDir });
  assert.equal(fast.exitCode, 0);
  assert.match(fast.text, /CHỜ --full: secrets \[secrets\] \(2 tệp cần Postgres\)/);
  assert.match(fast.text, /KẾT QUẢ: XANH bản nhanh, còn 1 phép kiểm chờ --full$/);
  assert.equal((await runCheck({ root, mode: 'full', rulesDir })).exitCode, 1);
});

test('thiếu hoặc sai harness.json là đỏ; --config dùng bản của nhánh gốc', async () => {
  const root = makeRepo();
  const rulesDir = fakeRules();
  const good = path.join(tmpDir('goc'), 'harness.json');
  fs.writeFileSync(good, JSON.stringify(CONFIG));
  write(root, { 'harness.json': { ...CONFIG, truongMoi: 1 } });
  assert.equal((await runCheck({ root, mode: 'full', rulesDir })).exitCode, 1);
  assert.equal((await runCheck({ root, mode: 'full', rulesDir, config: good })).exitCode, 0);
});

test('--fast kiểm bản trên đĩa, kể cả tệp chưa add; --staged chỉ kiểm bản đã add', async () => {
  const root = makeRepo({ 'a.ts': 'cũ\n' });
  write(root, { 'a.ts': 'đã add\n' });
  gitIn(root, 'add', '-A');
  write(root, { 'a.ts': 'ngoài đĩa\n', 'b.ts': 'chưa add\n' });
  const rulesDir = fakeRules({ 'max-lines': "{ status: 'ok', notes: [{ message: ctx.read('a.ts') + ctx.readBase('a.ts') + ctx.changes.length + ' ' + ctx.files().length }] }" });
  const run = async (staged) => (await runCheck({ root, mode: 'fast', staged, rulesDir })).text;
  assert.match(await run(false), /ngoài đĩa\ncũ\n2 3/, 'chạy tay trước khi add mà không thấy gì thì là xanh giả');
  assert.match(await run(true), /đã add\ncũ\n1 2/, 'git hook kiểm đúng thứ sắp commit');
});

test('tham số: --evidence nhận tên việc hoặc để trống', () => {
  const pick = (...argv) => { const { mode, task, root } = parseArgs(argv); return { mode, task, root: path.basename(root) }; };
  const here = path.basename(process.cwd());
  assert.deepEqual(pick('--evidence'), { mode: 'evidence', task: null, root: here });
  assert.deepEqual(pick('--evidence', 'muon-thiet-bi'), { mode: 'evidence', task: 'muon-thiet-bi', root: here });
  assert.deepEqual(pick('--evidence', '--root', 'x'), { mode: 'evidence', task: null, root: 'x' });
  assert.throws(() => parseArgs(['--full', 'muon']), /tham số lạ: muon/);
});

test('--evidence chỉ chạy phép kiểm khai chế độ đó, và luật để dành việc ở chế độ này là đỏ', async () => {
  const root = makeRepo();
  const rulesDir = fakeRules({ secrets: 'khongCo()' });
  fs.writeFileSync(path.join(rulesDir, 'evidence.mjs'), "export default { id: 'evidence', title: 'Bằng chứng', modes: ['fast', 'full', 'evidence'], async run(ctx) { return ctx.mode === 'evidence' && ctx.task === 'a' ? { status: 'ok' } : { status: 'deferred', reason: 'chờ' }; } };\n");
  const run = (task) => runCheck({ root, mode: 'evidence', task, rulesDir });
  const good = await run('a');
  assert.equal(good.exitCode, 0, good.text);
  assert.deepEqual(good.results.map((r) => r.id).filter((id) => EXPECTED_RULES.includes(id)), ['evidence']);
  assert.equal((await run(null)).exitCode, 1);
});

test('tham số: --staged chỉ đi với --fast', () => {
  assert.equal(parseArgs(['--fast', '--staged']).staged, true);
  assert.equal(parseArgs(['--fast']).staged, false);
  assert.throws(() => parseArgs(['--full', '--staged']), /--staged/);
});
