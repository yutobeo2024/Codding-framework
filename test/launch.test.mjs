// Trang ra mắt: từng mục đạt hay thiếu, lời của chủ dự án trong ra-mat.md, và hai kết luận tách riêng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseArgs, runCheck } from '../core/check.mjs';
import { runLaunch } from '../core/launch.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { GUARD_PATTERNS } from '../core/lib/guard-patterns.mjs';
import { matchAny } from '../core/lib/glob.mjs';
import { parseJUnit, testProblem } from '../core/lib/junit.mjs';
import { pinProblems, readAudit } from '../core/lib/launch-items.mjs';
import { readWords } from '../core/lib/launch-words.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { CONFIG, commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

// Khóa giả, ghép lúc chạy để chính kho này không dính gitleaks.
const KEY = ['gh', 'p_', 'x7Kq2LmN9pRtV4wYz1Bc', 'D3fGh5JkS8uEa0Qo'].join('');
const NOW = new Date('2026-12-22T05:00:00Z');
const OWN = ['tran-chi-tieu', 'hai-lop', 'khoa-rieng', 'sao-luu', 'nut-dung'];
const TESTS = { 'loi-kin': 'lỗi > không lộ tên bảng', 'dau-vao-lon': 'từ chối tệp to', 'goi-don-dap': 'chặn "dồn dập"', 'phien-het-han': 'phiên hết hạn', 'tieu-de-bao-mat': 'tiêu đề' };
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const junit = (cases) => `<?xml version="1.0"?><testsuites><testsuite name="a">${cases.map(([name, body = '']) => `<testcase classname="a.test.ts" name="${esc(name)}" time="0.1">${body}</testcase>`).join('')}</testsuite></testsuites>`;
const PERSONAL = `| Bảng | Cột cá nhân | Cột khác | Thu để làm gì | Giữ bao lâu | Ai xem | Xóa thế nào |
|---|---|---|---|---|---|---|
| users | name | id | để gọi | 1 năm | chủ quán | theo yêu cầu |
`;
const FILES = {
  '.gitignore': 'ra-mat.html\nketqua.xml\n',
  'package.json': { name: 'x', dependencies: { zod: '^4.0.0' } },
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters:\n\n  .:\n    dependencies: {}\n",
  'chay.mjs': "import fs from 'node:fs'; fs.copyFileSync('ketqua.xml', process.argv[2]);\n",
  'drizzle/0000_a.sql': 'create table users (id int, name text);\n',
  'quyen/ca-nhan.md': PERSONAL, 'src/tien.ts': 'export const FEE = 1;\n',
};
const SETTINGS = {
  heavy: { paths: ['src/**'], personalData: 'quyen/ca-nhan.md' }, migrations: [{ files: 'drizzle/*.sql' }],
  launch: { command: 'node chay.mjs {out}', tests: TESTS },
};
const words = ({ own = OWN, rotated = [], approved = [], skipped = [], date = '2026-12-20' } = {}) => `# Ra mắt

| Mã | Việc | Ngày |
|---|---|---|
${OWN.map((id) => `| ${id} | việc | ${own.includes(id) ? date : ''} |`).join('\n')}

| Mã chỗ lộ | Ngày |
|---|---|
${rotated.map((id) => `| ${id} | ${date} |`).join('\n')}

| Mã nội dung | Ngày |
|---|---|
${approved.map((id) => `| ${id} | ${date} |`).join('\n')}

| Mã mục | Lý do | Ngày |
|---|---|---|
${skipped.map((s) => `| ${s.join(' | ')} |`).join('\n')}
`;

function rules(overrides = {}) {
  const dir = tmpDir('luat');
  for (const id of EXPECTED_RULES) fs.writeFileSync(path.join(dir, `${id}.mjs`), `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return ${overrides[id] ?? "{ status: 'ok' }"}; } };\n`);
  return dir;
}
const RULES = rules();
const clean = () => ({ code: 0, stdout: '{"advisories":{}}' });

function repo(files = {}, settings = {}) {
  const root = makeRepo({ ...FILES, ...files }, { ...SETTINGS, ...settings });
  write(root, { 'ketqua.xml': junit(Object.values(TESTS).map((n) => [n])) });
  return root;
}
async function launch(root, { audit = clean, rulesDir = RULES, ...more } = {}) {
  const r = await runLaunch({ root, runCheck, audit, rulesDir, now: NOW, ...more });
  assert.ok(!r.text.includes(KEY), 'không được in bí mật');
  const file = path.join(root, 'ra-mat.html');
  const html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  assert.ok(!html?.includes(KEY), 'không được đưa bí mật vào trang');
  return { ...r, html, of: Object.fromEntries((r.items ?? []).map((i) => [i.id, i])) };
}
/** Mã nội dung của bảng dữ liệu cá nhân, đọc từ lời máy in ra. */
const approvalOf = (r) => /[0-9a-f]{16}/.exec(r.of['du-lieu-ca-nhan'].reasons.join(' '))[0];

test('đủ cả hai phần thì thoát 0; phần anh còn trống thì chưa được ra mắt, dù phần máy đủ', async () => {
  const root = repo();
  const approved = [approvalOf(await launch(root))];
  write(root, { 'ra-mat.md': words({ approved }) });
  const good = await launch(root);
  assert.equal(good.exitCode, 0, good.text);
  assert.deepEqual([...new Set(good.items.map((i) => i.state))], ['ok']);
  assert.match(good.html, /Phần máy kiểm: ĐỦ[\s\S]*Phần anh tự làm: ĐỦ/);
  assert.match(good.html, new RegExp(`bản code ${gitIn(root, 'rev-parse', '--short', 'HEAD')}[\\s\\S]*1 tệp sửa dở`));
  assert.match(good.html, /không thay tư vấn pháp lý/);
  assert.doesNotMatch(good.html, /<script|(?:src|href)="(?!#)/);
  write(root, { 'ra-mat.md': words({ own: ['hai-lop'], approved }) });
  const half = await launch(root);
  assert.notEqual(half.exitCode, 0);
  assert.match(half.html, /CHƯA ĐƯỢC RA MẮT[\s\S]*Phần máy kiểm: ĐỦ[\s\S]*Phần anh tự làm: CÒN THIẾU 4/);
});

test('nhánh vừa bật mức Nặng: --full chưa đòi báo cáo soát, nhưng --launch vẫn đòi', async () => {
  const root = repo({}, { heavy: null });
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  write(root, { 'harness.json': { ...CONFIG, ...SETTINGS }, 'src/tien.ts': 'export const FEE = 2;\n' });
  commitAll(root);
  const rulesDir = rules();
  fs.writeFileSync(path.join(rulesDir, 'review.mjs'), `export { default } from '${new URL('../core/rules/review.mjs', import.meta.url).href}';\n`);
  const full = await runCheck({ root, mode: 'full', rulesDir });
  assert.equal(full.exitCode, 0, full.text);
  const r = await launch(root, { rulesDir });
  assert.match(r.text, /LỖI \[review\] chưa có báo cáo soát/);
  assert.equal(r.of['kiem-du'].state, 'missing');
});

test('vừa bật heavy.mutation: --full chưa đo, --launch vẫn đo, và nói vì sao lần đầu có thể đỏ nhiều; khai từ trước thì không nói', async () => {
  const WHY = /vừa được bật[\s\S]*--full chưa[\s\S]*--launch vẫn[\s\S]*lần đầu có thể đỏ nhiều chỗ/;
  const heavy = { ...SETTINGS.heavy, mutation: { command: 'node khong-co.mjs' } };
  const rulesDir = rules();
  fs.writeFileSync(path.join(rulesDir, 'mutation.mjs'), `export { default } from '${new URL('../core/rules/mutation.mjs', import.meta.url).href}';\n`);
  const from = (before) => {
    const root = repo({}, { heavy: before });
    gitIn(root, 'switch', '-q', '-c', 'feat/x');
    write(root, { 'harness.json': { ...CONFIG, ...SETTINGS, heavy }, 'src/tien.ts': 'export const FEE = 2;\n' });
    commitAll(root);
    return root;
  };
  for (const before of [null, SETTINGS.heavy]) {
    const root = from(before);
    const full = await runCheck({ root, mode: 'full', rulesDir });
    assert.equal(full.exitCode, 0, full.text);
    assert.doesNotMatch(full.text, WHY);
    const r = await launch(root, { rulesDir });
    assert.match(r.text, /LỖI \[mutation\] src\/tien\.ts: không thử được độ mạnh của test/);
    assert.match(r.of['kiem-du'].reasons.join('\n'), WHY);
    assert.match(r.html, WHY);
    assert.doesNotMatch((await launch(root)).of['kiem-du'].reasons.join('\n'), WHY, 'không đỏ thì không cần giải thích');
  }
  const old = await launch(from(heavy), { rulesDir });
  assert.equal(old.of['kiem-du'].state, 'missing');
  assert.doesNotMatch(old.text, WHY);
});

test('không có ra-mat.md: mọi mục phần anh là thiếu; --full đỏ hay chưa kiểm thì mục kiem-du theo đó', async () => {
  const root = repo();
  const r = await launch(root);
  for (const id of OWN) assert.equal(r.of[id].state, 'missing', id);
  assert.equal(r.of['kiem-du'].state, 'ok');
  assert.equal((await launch(root, { rulesDir: rules({ secrets: "{ status: 'fail', findings: [{ message: 'x' }] }" }) })).of['kiem-du'].state, 'missing');
  assert.equal((await launch(root, { rulesDir: rules({ secrets: "{ status: 'unchecked', reason: 'x' }" }) })).of['kiem-du'].state, 'unchecked');
});

test('bảng quyền chưa khai là thiếu, và bỏ qua "quyen" hay "bi-mat" không có tác dụng', async () => {
  const root = repo({}, { launch: null });
  const off = rules({ permissions: "{ status: 'not-applicable', reason: 'chưa khai' }" });
  write(root, { 'ra-mat.md': words({ skipped: [['quyen', 'để sau', '2026-12-20'], ['bi-mat', 'để sau', '2026-12-20'], ['loi-kin', 'chưa có khách', '2026-12-20'], ['ghim', 'để sau', '2026-12-20']] }) });
  const r = await launch(root, { rulesDir: off });
  assert.equal(r.of.quyen.state, 'missing');
  assert.equal(r.of['loi-kin'].state, 'skipped');
  assert.match(r.html, /Anh đã chấp nhận bỏ qua: Lỗi không lộ[\s\S]*chủ dự án bỏ qua ngày 2026-12-20: chưa có khách/);
  assert.equal(r.of.ghim.state, 'ok', 'đã đạt thì vẫn ghi là đạt');
  for (const id of ['quyen', 'bi-mat']) assert.match(r.text, new RegExp(`ra-mat\\.md:\\d+: mục "${id}" không được bỏ qua`));
});

test('bí mật ở commit cũ đã xóa, ở nhánh khác: thiếu, không in giá trị; anh ghi đã đổi khóa từng chỗ thì đạt', async () => {
  const root = repo({ 'khoa.ts': `const token = "${KEY}";\n` });
  gitIn(root, 'rm', '-q', 'khoa.ts');
  commitAll(root, 'gỡ khóa');
  gitIn(root, 'switch', '-q', '-c', 'nhanh-khac');
  write(root, { 'khac.ts': `const token = "${KEY}";\n` });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'main');
  const r = await launch(root);
  assert.equal(r.of['bi-mat'].state, 'missing');
  const codes = [...r.of['bi-mat'].reasons.join('\n').matchAll(/\[mã ([0-9a-f]{10})\]/g)].map((m) => m[1]);
  assert.equal(new Set(codes).size, 2, r.text);
  write(root, { 'ra-mat.md': words({ rotated: codes.slice(0, 1) }) });
  assert.equal((await launch(root)).of['bi-mat'].state, 'missing', 'đổi một khóa không miễn chỗ kia');
  write(root, { 'ra-mat.md': words({ rotated: codes }) });
  assert.equal((await launch(root)).of['bi-mat'].state, 'ok');
});

test('dữ liệu cá nhân: bảng mới, cột mới, sửa bảng sau khi duyệt đều là thiếu; lệnh không hiểu là chưa kiểm', async () => {
  const root = repo();
  const id = approvalOf(await launch(root));
  write(root, { 'ra-mat.md': words({ approved: [id] }) });
  assert.equal((await launch(root)).of['du-lieu-ca-nhan'].state, 'ok');
  write(root, { 'drizzle/0001_b.sql': 'alter table users add column phone text; create table orders (id int);\n' });
  const fresh = (await launch(root)).of['du-lieu-ca-nhan'];
  assert.equal(fresh.state, 'missing');
  assert.match(fresh.reasons.join('\n'), /cột chưa khai: phone[\s\S]*"orders" chưa khai/);
  write(root, { 'drizzle/0001_b.sql': 'select them_cot();\n' });
  assert.equal((await launch(root)).of['du-lieu-ca-nhan'].state, 'unchecked');
  write(root, { 'drizzle/0001_b.sql': 'select 1;\n', 'quyen/ca-nhan.md': PERSONAL.replace('1 năm', 'mãi mãi') });
  assert.match((await launch(root)).of['du-lieu-ca-nhan'].reasons.join('\n'), /chưa được duyệt/);
  const none = await launch(repo({}, { heavy: null }));
  assert.equal(none.of['du-lieu-ca-nhan'].state, 'missing');
});

test('test chứng minh: khai sai tên, bị bỏ qua, đang đỏ, chưa khai đều là thiếu', async () => {
  const root = repo();
  write(root, { 'ketqua.xml': junit([['lỗi > không lộ tên bảng'], ['từ chối tệp to', '<skipped/>'], ['chặn "dồn dập"', '<failure message="x">y</failure>'], ['phiên hết hạn'], ['phiên hết hạn', '<error/>']]) });
  const { of } = await launch(root);
  assert.deepEqual(['loi-kin', 'dau-vao-lon', 'goi-don-dap', 'phien-het-han', 'tieu-de-bao-mat'].map((id) => of[id].state), ['ok', 'missing', 'missing', 'missing', 'missing']);
  assert.match(of['dau-vao-lon'].reasons[0], /bị bỏ qua/);
  assert.match(of['tieu-de-bao-mat'].reasons[0], /không thấy test/);
  fs.unlinkSync(path.join(root, 'ketqua.xml'));
  assert.match((await launch(root)).of['loi-kin'].reasons[0], /không ghi báo cáo/);
  assert.match((await launch(repo({}, { launch: null }))).of['loi-kin'].reasons[0], /chưa khai/);
});

test('đọc JUnit: chữ trong log không bị đọc nhầm; báo cáo thật của node --test', async () => {
  const tests = parseJUnit('<testsuites><testcase name="a"/><testcase name=\'b &gt; c\'><system-out><![CDATA[<failure> <testcase name="ma"/>]]></system-out></testcase></testsuites>');
  assert.deepEqual(tests, [{ name: 'a', status: 'passed' }, { name: 'b > c', status: 'passed' }]);
  assert.equal(parseJUnit('không phải xml'), null);
  assert.equal(testProblem(tests, 'a'), null);
  // Đang ở trong node --test nên phải bỏ biến này, nếu không bản chạy bên trong tự bỏ qua mọi tệp.
  const real = "import { spawnSync } from 'node:child_process';\nconst { NODE_TEST_CONTEXT: _, ...env } = process.env;\nspawnSync(process.execPath, ['--test', '--test-reporter=junit', '--test-reporter-destination=' + process.argv[2], 'that.test.mjs'], { env });\n";
  const root = repo({ 'chay-that.mjs': real, 'that.test.mjs': "import { test } from 'node:test';\ntest('lỗi > không lộ tên bảng', () => {});\ntest('từ chối tệp to', { skip: true }, () => {});\n" },
    { launch: { command: 'node chay-that.mjs {out}', tests: TESTS } });
  const { of } = await launch(root);
  assert.deepEqual([of['loi-kin'].state, of['dau-vao-lon'].state], ['ok', 'missing'], of['loi-kin'].reasons.join());
});

test('lỗ hổng thư viện: chỉ tính mức cao trở lên đã có bản vá; không có mạng, yarn là chưa kiểm', async () => {
  const pnpm = (severity, patched) => JSON.stringify({ advisories: { 1: { severity, patched_versions: patched, module_name: 'goi-x', title: 'lỗi' } } });
  assert.deepEqual(readAudit('pnpm', pnpm('high', '>=1.2.0')).fixable, ['goi-x (high)']);
  assert.deepEqual(readAudit('pnpm', pnpm('critical', '<0.0.0')), { fixable: [], unfixed: ['goi-x (critical)'] });
  assert.deepEqual(readAudit('pnpm', pnpm('moderate', '>=1')), { fixable: [], unfixed: [] });
  const npm = (severity, fixAvailable) => JSON.stringify({ auditReportVersion: 2, vulnerabilities: { 'goi-y': { name: 'goi-y', severity, fixAvailable } } });
  assert.deepEqual(readAudit('npm', npm('critical', { name: 'goi-y' })).fixable, ['goi-y (critical)']);
  assert.deepEqual(readAudit('npm', npm('high', false)).unfixed, ['goi-y (high)']);
  for (const out of ['', 'ERR_PNPM', '{"error":{"code":"ECONNREFUSED"}}', '{"message":"failed","error":{"summary":""}}', '{}']) assert.equal(readAudit('npm', out), null, out);
  const root = repo();
  assert.equal((await launch(root, { audit: () => ({ code: 1, stdout: pnpm('high', '>=2') }) })).of['lo-hong'].state, 'missing');
  assert.equal((await launch(root, { audit: () => ({ code: 1, stdout: '{"error":{"code":"ECONNREFUSED"}}' }) })).of['lo-hong'].state, 'unchecked');
  const yarn = repo({ 'yarn.lock': '# yarn\n' });
  gitIn(yarn, 'rm', '-q', 'pnpm-lock.yaml');
  assert.equal((await launch(yarn)).of['lo-hong'].state, 'unchecked');
});

test('ghim phiên bản: thiếu lockfile trong git, dấu sao, latest, địa chỉ git không kèm mã commit', () => {
  const sha = 'a'.repeat(40);
  const problems = (dependencies, more = {}) => {
    const files = { 'package.json': JSON.stringify({ dependencies }), 'package-lock.json': '{"packages":{"":{},"goi/a":{}}}', ...more };
    return pinProblems(Object.keys(files).filter((f) => files[f] !== null), (f) => files[f]).join('\n');
  };
  assert.equal(problems({ a: '^1.0.0', b: 'workspace:*', c: `github:x/y#${sha}`, d: `git+https://example.invalid/x.git#${sha}`, e: 'npm:z@^1.0.0', f: 'file:../f' }), '');
  for (const spec of ['*', 'latest', '', 'x', 'next', 'github:x/y', 'x/y', 'x/y#main', 'git+ssh://git@example.invalid/x.git', 'https://github.com/x/y.git', 'npm:z@latest', 'x/y#semver:^1']) assert.match(problems({ a: spec }), /package\.json: a /, spec);
  assert.match(problems({ a: '1' }, { 'package-lock.json': null }), /không có lockfile/);
  assert.equal(problems({}, { 'package-lock.json': null }), '');
  assert.equal(problems({ a: '1' }, { 'goi/a/package.json': '{"dependencies":{"b":"1"}}' }), '');
  assert.match(problems({ a: '1' }, { 'goi/b/package.json': '{"devDependencies":{"b":"1"}}' }), /goi\/b\/package\.json: không có lockfile/);
});

test('ra-mat.md: ngày sai, ngày ở tương lai, thiếu lý do, mã lạ, bảng lạ đều không có tác dụng và được nêu tên', () => {
  const read = (text) => readWords(text, { own: OWN, items: ['ghim', 'quyen', ...OWN], locked: ['quyen'], now: NOW });
  const good = read(words({ rotated: ['0123456789'], skipped: [['ghim', 'chưa cần', '2026-12-22']] }).replaceAll('\n', '\r\n').normalize('NFD'));
  assert.deepEqual(good.problems, []);
  assert.equal(good.done.size, 5);
  assert.deepEqual(good.skipped.get('ghim'), { reason: 'chưa cần', date: '2026-12-22' });
  const cases = [['31/12/2026', /sai dạng/], ['2026-02-31', /sai dạng/], ['2027-01-01', /tương lai/]];
  for (const [date, pattern] of cases) {
    const r = read(words({ own: ['hai-lop'], date }));
    assert.equal(r.done.size, 0, date);
    assert.match(r.problems[0].message, pattern);
  }
  assert.match(read(words({ skipped: [['ghim', '', '2026-12-20']] })).problems[0].message, /thiếu lý do/);
  assert.match(read(words({ skipped: [['gim', 'x', '2026-12-20']] })).problems[0].message, /"gim" không có thật/);
  assert.match(read('| Mục | Ngày |\n|---|---|\n| ghim | 2026-12-20 |\n').problems[0].message, /tiêu đề lạ/);
  const template = fs.readFileSync(new URL('../skills/an-toan/templates/ra-mat.md', import.meta.url), 'utf8');
  const blank = read(template);
  assert.deepEqual([blank.problems, blank.done.size, blank.skipped.size], [[], 0, 0], 'mẫu chưa điền không khai thay điều gì');
  for (const id of OWN) assert.ok(template.includes(`| ${id} |`), id);
});

test('cấu hình launch, tham số, tệp canh gác, nhắc .gitignore, cấu hình hỏng thì không để lại trang cũ', async () => {
  const errors = (value) => parseConfig(JSON.stringify({ ...CONFIG, launch: value })).errors.join('\n');
  assert.equal(parseConfig(JSON.stringify(CONFIG)).config.launch, null);
  assert.deepEqual(['', '', ''], [null, SETTINGS.launch, { command: 'x {out}' }].map(errors));
  assert.match(errors({ command: 'x' }), /launch\.command.*\{out\}/);
  assert.match(errors({ command: 'x {out}', tests: { 'loi-kn': 'a' } }), /launch\.tests/);
  assert.match(errors({ tests: {} }), /launch\.command: thiếu/);
  assert.equal(parseArgs(['--launch']).mode, 'launch');
  assert.ok(matchAny('ra-mat.md', GUARD_PATTERNS));
  const root = repo({ '.gitignore': 'ketqua.xml\n' });
  assert.match((await launch(root)).text, /\.gitignore.*ra-mat\.html/);
  write(root, { 'harness.json': '{ hỏng' });
  const broken = await launch(root);
  assert.notEqual(broken.exitCode, 0);
  assert.equal(broken.html, null);
});
