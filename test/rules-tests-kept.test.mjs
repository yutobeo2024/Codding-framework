import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule from '../core/rules/tests-kept.mjs';
import { digest } from '../core/lib/installed.mjs';
import { readTests } from '../core/lib/test-scan.mjs';
import { compare, messages } from './run-rule.mjs';

const one = (name, body = 'expect(f(1)).toBe(1);') => `it('${name}', () => {\n  ${body}\n});\n`;
const run = (before, after) => compare(rule, { 'a.test.ts': before }, typeof after === 'string' ? { 'a.test.ts': after } : after);

test('đếm test tĩnh: đủ dạng gọi, không đếm chuỗi, chú thích, regex.test, describe', () => {
  const count = (s) => readTests(s).tests.length;
  assert.equal(count("it('a', f); test('b', f); it.concurrent('c', f); test.only('d', f); it.todo('e'); xit('f', g);"), 6);
  assert.equal(count("it.each([[1], [2]])('a %i', f); test.each<{ a: number }>([{ a: 1 }])('b', f); it.each`\n a | b\n ${1} | ${2}\n`('c', f);"), 3);
  assert.equal(count("test.skipIf(win)('a', f); test.runIf(win).each(rows)('b', f);"), 2);
  assert.equal(count("// it('a', f)\n/* it('b', f) */\nconst s = \"it('c', f)\"; const t = `it('d', f)`;"), 0);
  assert.equal(count("/x/.test(y); re.test(y); describe('a', f); test.beforeEach(f); test.describe('b', f); visit('c'); function test(a) {}"), 0);
  assert.equal(count("describe('nhóm', () => {\n  it('a', () => {});\n  describe.each(x)('y', () => { it('b', () => {}); });\n});"), 2);
});

test('bớt test: đỏ, file là ".", amount là số bị bớt, nói rõ tệp nào', async () => {
  const r = await run(one('a') + one('b') + one('c'), one('a'));
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].file, '.');
  assert.equal(r.findings[0].amount, 2);
  assert.match(r.findings[0].message, /a\.test\.ts/);
});

test('xóa cả tệp test, chú thích bỏ test, dời test ra ngoài mẫu: đỏ', async () => {
  assert.equal((await run(one('a'), { 'a.test.ts': null })).findings[0].amount, 1);
  assert.equal((await run(one('a') + one('b'), `${one('a')}/*\n${one('b')}*/\n`)).findings[0].amount, 1);
  assert.equal((await run(one('a'), { 'a.test.ts': null, 'a.bo.ts': one('a') })).findings[0].amount, 1);
});

test('bớt ở tệp này, thêm ở tệp khác, tổng không giảm: không đỏ', async () => {
  const r = await run(one('a') + one('b'), { 'a.test.ts': one('a'), 'b.spec.tsx': one('c') });
  assert.equal(r.status, 'ok');
});

test('xóa test ở tệp này, thêm test khác ở tệp kia, tổng không đổi: không đỏ, mỗi test bị xóa một ghi chú, tối đa 5 dòng mỗi tệp', async () => {
  const names = ['một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy'];
  const r = await run(names.map((n) => one(n)).join(''), { 'a.test.ts': one('một'), 'b.test.ts': names.slice(1).map((n) => one(`${n} mới`)).join('') });
  assert.equal(r.status, 'ok', messages(r.findings));
  const ofA = r.notes.filter((n) => n.file === 'a.test.ts');
  assert.equal(ofA.length, 6, messages(r.notes));
  for (const [i, n] of names.slice(1, 6).entries()) assert.match(ofA[i].message, new RegExp(`test "${n}".*bị xóa hoặc đổi tên.*dòng ${(i + 1) * 3 + 1}`));
  assert.match(ofA[5].message, /còn 1 chỗ nữa/);
});

test('tách tệp test làm hai, chuyển package, đổi tên test: không đỏ', async () => {
  const split = await run(one('a') + one('b'), { 'a.test.ts': one('a'), 'packages/x/b.test.ts': one('b') });
  assert.equal(split.status, 'ok');
  assert.deepEqual(split.notes, [], 'test chỉ dời chỗ thì không cần ghi chú');
  const renamed = await run(one('a') + one('b'), one('a') + one('b mới'));
  assert.equal(renamed.status, 'ok');
  assert.match(messages(renamed.notes), /"b"/);
});

test('tách tệp có sẵn một test đang skip: không đỏ', async () => {
  const skipped = "it.skip('cũ', () => {});\n";
  assert.equal((await run(one('a') + skipped, { 'a.test.ts': one('a'), 'b.test.ts': skipped })).status, 'ok');
});

test('test Postgres chỉ chạy khi có DATABASE_URL_TEST: không phải bỏ qua, vì --full đặt đúng biến đó', async () => {
  const pg = async (text, file = 'a.pg.test.ts') => (await run('', { [file]: `${text}\n` })).findings;
  const decl = 'const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL_TEST;\n';
  for (const text of [
    "describe.skipIf(!process.env.DATABASE_URL_TEST)('a', f);", "describe.runIf(process.env.DATABASE_URL_TEST)('a', f);",
    `${decl}describe.skipIf(!url)('a', f);`, `${decl}test.skipIf( !url )('a', f);`,
  ]) assert.deepEqual(await pg(text), [], text);

  for (const text of [
    "describe.skipIf(!process.env.TEST_DATABASE_URL)('a', f);", "describe.skipIf(process.env.DATABASE_URL_TEST)('a', f);",
    "const url = process.env.TEST_DATABASE_URL;\ndescribe.skipIf(!url)('a', f);", "describe.skipIf(!url)('a', f);",
    `${decl}describe.skipIf(!url || true)('a', f);`, `${decl}describe.skipIf(!url).skip('a', f);`, "describe.skip('a', f);",
  ]) {
    const findings = await pg(text);
    assert.ok(findings.length > 0, text);
    assert.match(findings[0].fix, /describe\.skipIf\(!process\.env\.DATABASE_URL_TEST\)/);
  }
  assert.equal((await pg("describe.skipIf(!process.env.DATABASE_URL_TEST)('a', f);", 'a.test.ts')).length, 1, 'tệp không khớp concurrentTests thì --full không biết để chạy');
});

test('thêm kiểu bỏ qua test: đỏ tại đúng tệp, dòng', async () => {
  const cases = [
    "it.skip('a', f);", "it.only('a', f);", "it.todo('a');", "describe.skip('a', f);", "describe.only('a', f);", "test.skipIf(x)('a', f);",
    "test.runIf(x)('a', f);", "it.concurrent.only('a', f);", "xit('a', f);", "fdescribe('a', f);",
    "it('a', { skip: true }, f);", "test('a', { timeout: 5, only: true }, f);", "test('a', { todo: '' }, f);", "test('a', (t) => { t.skip(); });",
  ];
  const r = await run(one('x'), `${one('x')}${cases.join('\n')}\n`);
  assert.deepEqual(r.findings.map((f) => f.line), cases.map((_, i) => i + 4), messages(r.findings));
  assert.ok(r.findings.every((f) => f.file === 'a.test.ts' && f.fix));
});

test('test đánh dấu là phải hỏng, skip() lấy từ tham số: đỏ đúng dòng', async () => {
  const cases = [
    "it.fails('a', f);", "test.concurrent.fails('a', f);", "it.failing('a', f);", "it('a', { fails: true }, f);",
    "it('a', ({ skip }) => { skip(); });", "it('a', async ({ task, skip: boQua }) => { boQua('lý do'); });",
    "it('a', { timeout: 5 }, function ({ skip }: TestContext) { skip(); });", "it('a', (c) => { c.skip(); });", "it('a', async c => { c.skip(); });",
    "beforeEach(({ skip }) => { skip(); });", "it('a', (ctx) => { const { skip } = ctx; skip(); });",
  ];
  const r = await run(one('x'), `${one('x')}${cases.join('\n')}\n`);
  assert.deepEqual(r.findings.map((f) => f.line), cases.map((_, i) => i + 4), messages(r.findings));
});

test('bỏ qua test qua tên khác, namespace, extend, dấu ngoặc, ?., tùy chọn lồng hay để trong biến: đỏ đúng dòng', async () => {
  const cases = [
    "import * as vt from 'vitest'; vt.test.skip('a', ok);", "test.extend({}).skip('b', ok);", "(test).skip('c', ok);",
    "const myTest = test.extend({ x: 1 }); myTest.skip('d', ok);", "test?.skip('g', ok);", "test('e', { ...{ skip: true } }, ok);",
    "const opts = { skip: true }; test('f', opts, ok);", 'myTest.only(`h`, ok);', "myTest.todo('i');", "myTest.skipIf(x)('j', ok);",
    "myTest.runIf(x)('k', ok);", "myTest.fails('l', ok);", "describe('m', { only: true }, ok);", "const o = { todo: true };",
  ];
  const r = await run(one('x'), `${one('x')}${cases.join('\n')}\n`);
  assert.deepEqual(r.findings.map((f) => f.line), cases.map((_, i) => i + 4), messages(r.findings));
});

test('không báo nhầm: skip(n) của luồng, truy vấn; skip: 10, skip: false; chữ .skip( trong chú thích, chuỗi', async () => {
  const r = await run(one('x'), `${one('x')}it('a', async () => {
  await query.skip(10); stream.skip(n); list.only(items); db.find({ skip: 10, only: false, todo: 0 });
  expect(page({ skip: false })).toEqual([]);
});
// x.skip('b', ok); test.only('c')
const s = "y.skip('d', ok)"; const t = \`z.only('e')\`;
`);
  assert.equal(r.status, 'ok', messages(r.findings));
});

test('bảng .each, .for rỗng viết thẳng: ghi chú vì test không chạy lần nào', async () => {
  const r = await run(one('x'), `${one('x')}test.each([])('a %s', ok);\nit.for([ ])('b %s', ok);\ntest.each([[1]])('c %s', ok);\n`);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.deepEqual(r.notes.filter((n) => /bảng rỗng/.test(n.message)).map((n) => n.line), [4, 5], messages(r.notes));
});

test('không báo nhầm: hàm skip của chính repo, skip là dữ liệu, skip của thư viện khác', async () => {
  const r = await run(one('x'), `import { skip } from '../src/list';
${one('x')}it('a', () => { expect(skip([1], 1)).toEqual([]); });
it.each([{ skip: 1 }])('b', ({ skip }) => { expect(list({ skip })).toEqual([]); });
it.each(cursors)('c', (c) => { c.skip(3); });
it('d', async () => { await users.find().skip(10); source.skip(1); });
`);
  assert.equal(r.status, 'ok', messages(r.findings));
});

test('không báo nhầm: skip trong truy vấn, tên test có chữ only, chuỗi, tắt rõ ràng', async () => {
  const r = await run(one('x'), `${one('x')}${one('chỉ it.only( trong tên', 'expect(db.find({ skip: 10, take: 5 })).toEqual([]);')}
it('a', { skip: false }, () => { list({ only: 1 }); });
const s = "it.skip('b')"; // it.only('c')
iterator.skip(3); query.only(fields);
`);
  assert.equal(r.status, 'ok', messages(r.findings));
});

test('skip có sẵn không đỏ; đổi test thường thành skip thì đỏ dù tổng không giảm', async () => {
  assert.equal((await run("it.skip('a', f);\n", `${one('b')}it.skip('a', f);\n`)).status, 'ok');
  assert.equal((await run(one('a'), one('a').replace('it(', 'it.skip('))).status, 'fail');
});

test('--passWithNoTests trong package.json, harness.json, cấu hình vitest, CI: đỏ', async () => {
  const r = await compare(rule, { 'package.json': { scripts: { test: 'vitest run' } } }, {
    'package.json': { scripts: { test: 'vitest run --passWithNoTests' } },
    'vitest.config.ts': 'export default {\n  test: { passWithNoTests: true },\n};\n',
    '.github/workflows/ci.yml': 'run: vitest --passWithNoTests\n',
  });
  assert.deepEqual(r.findings.map((f) => `${f.file}:${f.line}`).sort(), ['.github/workflows/ci.yml:1', 'package.json:3', 'vitest.config.ts:2']);
  const ok = await compare(rule, {}, {
    'vitest.config.ts': '// passWithNoTests: true\nexport default { test: { passWithNoTests: false } };\n', 'README.md': '--passWithNoTests',
  });
  assert.equal(ok.status, 'ok');
});

test('bớt phép so, đổi giá trị mong đợi: ghi chú', async () => {
  const before = one('a', 'expect(f(1)).toBe(1);\n  expect(f(2)).toEqual({ a: 2 });');
  const fewer = await run(before, one('a', 'expect(f(1)).toBe(1);'));
  assert.equal(fewer.status, 'ok');
  assert.match(messages(fewer.notes), /a\.test\.ts:1 .*"a".*bớt 1 phép so/);
  const changed = await run(before, before.replace('a: 2', 'a: 3'));
  assert.match(messages(changed.notes), /"a".*\{ a: 2 \}.*\{ a: 3 \}/);
  const nodeAssert = await run(one('a', 'assert.equal(f(1), 1);'), one('a', 'assert.equal(f(1), 2);'));
  assert.match(messages(nodeAssert.notes), /f\(1\), 1\).*f\(1\), 2\)/);
});

test('thêm phép so, thêm test, sửa thụt dòng: không ghi chú', async () => {
  const r = await run(one('a'), `${one('a', 'expect(f(1))\n    .toBe(1);\n  expect(f(3)).toBe(3);')}${one('b')}`);
  assert.deepEqual(r.notes, []);
});

test('bảng .each bị đổi, kể cả bảng để trong biến: ghi chú', async () => {
  const inline = (rows) => `it.each([${rows}])('cộng %i', (a) => { expect(a).toBe(a); });\n`;
  assert.match(messages((await run(inline('1, 2, 3'), inline('1'))).notes), /cộng %i.*\.each/);
  const variable = (rows) => `const rows = [${rows}];\ndescribe.each(rows)('nhóm', () => {\n${one('a')}});\n`;
  assert.match(messages((await run(variable('1, 2, 3'), variable('1'))).notes), /nhóm.*\.each/);
  const tagged = (row) => `it.each\`\n a\n ${row}\n\`('bảng', f);\n`;
  assert.match(messages((await run(tagged('${1}'), tagged('${2}'))).notes), /bảng.*\.each/);
});

test('tệp snapshot bị sửa: ghi chú', async () => {
  const r = await compare(rule, { '__snapshots__/a.test.ts.snap': 'a\n' }, { '__snapshots__/a.test.ts.snap': 'b\n' });
  assert.match(messages(r.notes), /snapshot/);
});

test('TODO và hàm rỗng mới thêm trong tệp nguồn: ghi chú; có sẵn thì thôi', async () => {
  const before = { 'src/a.ts': '// TODO: cũ\nexport const a = 1;\n' };
  const r = await compare(rule, before, {
    'src/a.ts': `// TODO: cũ
export const a = 1;
// TODO: làm nốt
export function save(x: string): void {}
export const send = async () => {};
class K { constructor(private a: string) {} run() { } }
try { a; } catch (e) {} if (a) {}
export const empty = {}; const s = 'TODO'; const noop = () => { /* cố ý */ };
`,
  });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.notes.map((n) => n.line), [3, 4, 5, 6], messages(r.notes));
});

test('code của chính bộ khung vừa cài: không kêu hàm rỗng hay TODO; tệp lạ trong harness/ và tệp ngoài harness/ vẫn kêu', async () => {
  const text = '// TODO: x\nexport const f = () => {};\n';
  const own = ['harness/a.mjs', 'src/b.mjs'];
  const r = await compare(rule, {}, {
    'harness/a.mjs': text, 'harness/la.mjs': text, 'src/b.mjs': text,
    'harness/installed.json': { files: own, hashes: own.map(() => digest(text)) },
  });
  assert.deepEqual([...new Set(r.notes.map((n) => n.file))].sort(), ['harness/la.mjs', 'src/b.mjs'], messages(r.notes));
});

test('TODO và test rỗng mới thêm trong tệp test: ghi chú, không đỏ; hàm giả rỗng thì thôi', async () => {
  const old = `// TODO: cũ\nit('rỗng sẵn', () => {});\n${one('a')}`;
  const r = await run(old, `${old}// TODO: viết nốt
test('x', () => {});
test('y', async function () { /* để sau */ }, 5000);
test('z');
it('có làm', () => { const spy = vi.fn(() => {}); run(spy, () => {}); expect(spy).toHaveBeenCalled(); });
`);
  assert.equal(r.status, 'ok', messages(r.findings));
  assert.deepEqual(r.notes.map((n) => n.line).sort((a, b) => a - b), [6, 7, 8, 9], messages(r.notes));
  assert.match(messages(r.notes), /test rỗng.*"x"/);
  const fresh = await compare(rule, {}, { 'moi.test.ts': "// FIXME\ntest('x', () => {});\n" });
  assert.equal(fresh.notes.length, 2, 'tệp test mới cũng vậy');
});

test("test['skip'], describe[\"only\"]: báo là bị bỏ qua, không phải bớt test", async () => {
  const r = await run(one('a') + one('b'), `${one('a').replace('it(', "it['skip'](")}${one('b')}describe["only"]('c', f);\n`);
  assert.deepEqual(r.findings.map((f) => [f.line, f.message.match(/"(\w+)"/)[1]]), [[1, 'skip'], [7, 'only']], messages(r.findings));
});

test('lời báo nói rõ mã luật khi chỉ cách xin ngoại lệ', async () => {
  const r = await run(one('a'), one('a').replace('it(', 'it.skip('));
  assert.match(r.findings[0].fix, /tests-kept/);
});

test('tệp test không phải JS/TS: nói rõ là chưa đếm, không lặng lẽ', async () => {
  const r = await compare(rule, { 'tests/test_a.py': 'def test_a(): pass\n' }, {}, { config: { protectedTests: ['tests/*.py'] } });
  assert.match(r.reason, /chưa đếm/);
});

test('không có thay đổi nào về test: xanh, không ghi chú', async () => {
  const r = await compare(rule, { 'a.test.ts': one('a') }, { 'src/b.ts': 'export const b = 1;\n' });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.notes, []);
});
