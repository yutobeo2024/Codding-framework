// Mức Nặng: khai trong harness.json, nhận ra theo chỗ bị sửa, mã nội dung, mã từng chỗ làm sai.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext, runCheck, runValidate } from '../core/check.mjs';
import { guardFindings } from '../core/ci/guard-check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import { lineSite, mutantSite } from '../core/lib/site-id.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import guardRule from '../core/rules/guard-files.mjs';
import { CONFIG, commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';
import { compare, messages } from './run-rule.mjs';

const HEAVY = {
  paths: ['src/money/**', 'src/auth.ts'],
  permissions: { table: 'quyen/bang.md', setup: 'quyen/dung.ts', command: 'node' },
  personalData: 'quyen/du-lieu-ca-nhan.md',
};
const DECLARED = { heavy: HEAVY, migrations: [{ files: 'drizzle/*.sql', journal: 'drizzle/meta/_journal.json' }] };
const FILES = {
  'src/money/fee.ts': 'export const fee = 1;\n',
  'src/money/fee.test.ts': "it('a', () => { expect(1).toBe(1); });\n",
  'src/auth.ts': 'export const a = 1;\n',
  'src/ui.ts': 'export const label = "Mượn";\n',
  'quyen/bang.md': '| Việc |\n',
  'quyen/dung.ts': 'export default {};\n',
  'quyen/du-lieu-ca-nhan.md': '| Bảng |\n',
  'drizzle/0000_a.sql': 'create table a (id int);\n',
  'drizzle/meta/_journal.json': '{"entries":[]}\n',
};

const parse = (heavy, more = {}) => parseConfig(JSON.stringify({ ...CONFIG, heavy, ...more }));

/** Repo đã khai mức Nặng ở nhánh chính, đang đứng ở nhánh feat/x với thay đổi after đã commit. null là xóa tệp. */
function changed(after, { files = FILES, config = DECLARED } = {}) {
  const root = makeRepo(files, config);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  apply(root, after);
  return root;
}

function apply(root, after) {
  for (const [p, text] of Object.entries(after)) {
    if (text === null) gitIn(root, 'rm', '-q', p); else write(root, { [p]: text });
  }
  commitAll(root);
}

function context(root, config = DECLARED) {
  const { config: full } = parseConfig(JSON.stringify({ ...CONFIG, ...config }));
  return buildContext({ root, mode: 'full', ci: false, config: full, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) });
}

function okRules() {
  const dir = tmpDir('luat');
  for (const id of EXPECTED_RULES) {
    fs.writeFileSync(path.join(dir, `${id}.mjs`), `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return { status: 'ok' }; } };\n`);
  }
  return dir;
}

test('cấu hình heavy: để trống được, phần nào không dùng thì bỏ trống; sai hình dạng là đỏ', () => {
  assert.equal(parseConfig(JSON.stringify(CONFIG)).config.heavy, null);
  assert.equal(parse(null).config.heavy, null);
  assert.deepEqual(parse({ paths: ['src/money/**'] }).config.heavy, {
    paths: ['src/money/**'], permissions: null, mutation: null, migrate: null, personalData: null,
  });
  const whole = {
    ...HEAVY,
    mutation: { command: 'stryker run', errorClasses: ['AppError'] },
    migrate: { apply: 'node a.ts', seed: 'node b.ts', pgTest: 'vitest run pg.test', released: 'v*' },
  };
  assert.deepEqual(parse(whole, { migrations: DECLARED.migrations }).errors, []);
  assert.deepEqual(parse({ ...whole, migrate: null, mutation: { command: 'x' } }).config.heavy.mutation, { command: 'x', errorClasses: [] });
  const bad = [
    [{}, /heavy\.paths: thiếu/], [{ paths: [] }, /heavy\.paths/], ['x', /heavy/], [{ ...HEAVY, path: [] }, /heavy\.path: trường lạ/],
    [{ ...HEAVY, permissions: { table: 'a' } }, /heavy\.permissions\.setup: thiếu/],
    [{ ...HEAVY, permissions: { ...HEAVY.permissions, table: '../ngoai.md' } }, /heavy\.permissions\.table/],
    [{ ...HEAVY, personalData: 'a\\b.md' }, /heavy\.personalData/],
    [{ ...HEAVY, mutation: { command: 'x', errorClasses: ['App Error'] } }, /heavy\.mutation\.errorClasses/],
    [{ ...HEAVY, migrate: { apply: 'a', seed: 'b', pgTest: 'c' } }, /heavy\.migrate\.released: thiếu/],
    [{ ...HEAVY, migrate: { apply: 'a', seed: 'b', pgTest: 'c', released: 'v*', url: 'x' } }, /heavy\.migrate\.url: trường lạ/],
  ];
  for (const [value, pattern] of bad) assert.match(parse(value).errors.join('\n'), pattern, JSON.stringify(value));
});

test('khai migrate mà không khai migrations: đỏ, vì không biết tệp nào là migration', () => {
  const migrate = { apply: 'a', seed: 'b', pgTest: 'c', released: 'v*' };
  assert.match(parse({ ...HEAVY, migrate }).errors.join('\n'), /heavy\.migrate.*migrations/);
});

test('đường dẫn trong heavy trỏ vào chỗ không có gì: --validate đỏ, nói tên trường', () => {
  assert.equal(runValidate({ root: makeRepo(FILES, DECLARED) }).exitCode, 0);
  const cases = [
    [{ paths: ['src/money/**', 'src/mony/**'] }, /heavy\.paths.*src\/mony/],
    [{ permissions: { ...HEAVY.permissions, table: 'quyen/bagn.md' } }, /heavy\.permissions\.table.*bagn/],
    [{ permissions: { ...HEAVY.permissions, setup: 'quyen/x.ts' } }, /heavy\.permissions\.setup/],
    [{ personalData: 'quyen/x.md' }, /heavy\.personalData/],
  ];
  for (const [part, pattern] of cases) {
    const r = runValidate({ root: makeRepo(FILES, { ...DECLARED, heavy: { ...HEAVY, ...part } }) });
    assert.equal(r.exitCode, 1, r.text);
    assert.match(r.text, pattern);
  }
});

test('xóa bảng quyền mà harness.json vẫn khai: đỏ, không chỉ ghi chú', async () => {
  const root = changed({ 'quyen/bang.md': null });
  const r = await runCheck({ root, mode: 'fast', rulesDir: okRules() });
  assert.equal(r.exitCode, 1, r.text);
  assert.match(r.text, /heavy\.permissions\.table/);
});

test('nhận mức: code khai trong paths, migration, tệp khai trong heavy là Nặng; phần còn lại thì không', () => {
  const reasons = (after, options) => {
    const root = changed(after, options);
    return context(root, options?.config).level.reasons.map((r) => `${r.kind} ${r.file}`);
  };
  assert.deepEqual(reasons({ 'src/money/fee.ts': 'export const fee = 2;\n' }), ['paths src/money/fee.ts']);
  assert.deepEqual(reasons({ 'src/money/new.ts': 'export {};\n' }), ['paths src/money/new.ts']);
  assert.deepEqual(reasons({ 'src/auth.ts': null }), ['paths src/auth.ts']);
  assert.deepEqual(reasons({ 'drizzle/0001_b.sql': 'select 1;\n', 'drizzle/meta/_journal.json': '{"entries":[1]}\n' }),
    ['migration drizzle/0001_b.sql', 'migration drizzle/meta/_journal.json']);
  assert.deepEqual(reasons({ 'quyen/bang.md': 'x\n', 'quyen/dung.ts': 'x\n', 'quyen/du-lieu-ca-nhan.md': 'x\n' }),
    ['declared quyen/bang.md', 'declared quyen/du-lieu-ca-nhan.md', 'declared quyen/dung.ts']);
  assert.deepEqual(reasons({ 'src/ui.ts': 'export const label = "Trả";\n' }), []);
  assert.deepEqual(reasons({ 'src/money/more.test.ts': "it('b', () => {});\n" }), [], 'chỉ thêm test thì không phải soát lại');
  assert.deepEqual(reasons({ 'src/money/fee.ts': 'x\n', 'drizzle/0001_b.sql': 'x\n' }, { config: { ...DECLARED, heavy: null } }), [], 'không khai heavy thì như cũ');
});

test('dời code ra khỏi paths vẫn là Nặng', () => {
  const long = Array.from({ length: 20 }, (_, i) => `export const a${i} = ${i};`).join('\n');
  const root = makeRepo({ ...FILES, 'src/money/big.ts': long }, DECLARED);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  gitIn(root, 'mv', 'src/money/big.ts', 'src/big.ts');
  commitAll(root);
  assert.deepEqual(context(root).level.files, ['src/big.ts', 'src/money/big.ts']);
});

test('check in mức Nặng và lý do ở đầu kết quả, kèm mã nội dung ở --full; việc thường thì không in', async () => {
  const root = changed({ 'src/money/fee.ts': 'export const fee = 2;\n', 'drizzle/0001_b.sql': 'select 1;\n' });
  const run = (mode) => runCheck({ root, mode, rulesDir: okRules() });
  const full = (await run('full')).text.split('\n');
  assert.match(full[0], /^MỨC NẶNG, vì .*src\/money\/fee\.ts.*drizzle\/0001_b\.sql/);
  assert.match(full[1], new RegExp(`mã nội dung: ${contentId(context(root))}`, 'i'));
  const fast = (await run('fast')).text;
  assert.match(fast, /^MỨC NẶNG/);
  assert.doesNotMatch(fast, /mã nội dung/i);
  const light = changed({ 'src/ui.ts': 'x\n' });
  assert.doesNotMatch((await runCheck({ root: light, mode: 'full', rulesDir: okRules() })).text, /MỨC NẶNG|mã nội dung/i);
});

test('mã nội dung: đổi khi code Nặng đổi; không đổi khi thêm test, sửa việc khác, gộp squash, nhánh chính đi tiếp', () => {
  const root = changed({ 'src/money/fee.ts': 'export const fee = 2;\n' });
  const id = () => contentId(context(root));
  const first = id();
  assert.match(first, /^[0-9a-f]{16}$/);
  apply(root, { 'src/money/more.test.ts': "it('b', () => {});\n", 'src/ui.ts': 'x\n', 'soat/viec.md': 'đã soát\n' });
  assert.equal(id(), first, 'test, tệp thường và chính báo cáo soát không tính');
  write(root, { 'src/money/fee.ts': 'export const fee = 2;\r\n' });
  assert.equal(id(), first, 'kiểu xuống dòng của Windows không tính');
  gitIn(root, 'checkout', '-q', '--', 'src/money/fee.ts');

  gitIn(root, 'switch', '-q', 'main');
  apply(root, { 'src/khac.ts': 'PR khác\n' });
  gitIn(root, 'switch', '-q', '--detach', 'main');
  gitIn(root, 'merge', '-q', '--no-ff', '-m', 'gộp thử', 'feat/x');
  assert.equal(id(), first, 'CI kiểm commit gộp thử');
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--squash', 'feat/x');
  commitAll(root);
  assert.equal(id(), first, 'nhánh chính sau khi gộp squash');

  gitIn(root, 'switch', '-q', 'feat/x');
  apply(root, { 'src/money/fee.ts': 'export const fee = 3;\n' });
  assert.notEqual(id(), first);
});

test('mã nội dung: xóa tệp, thêm tệp, đổi chỗ nội dung giữa hai tệp đều ra mã khác; việc thường là null', () => {
  const idOf = (after) => contentId(context(changed(after)));
  const ids = [
    { 'src/auth.ts': null }, { 'src/auth.ts': '' }, { 'src/money/a.ts': 'x\n' }, { 'src/money/b.ts': 'x\n' },
    { 'src/money/a.ts': 'x\n', 'src/money/b.ts': 'y\n' }, { 'src/money/a.ts': 'y\n', 'src/money/b.ts': 'x\n' },
  ].map(idOf);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(idOf({ 'src/ui.ts': 'x\n' }), null);
});

test('tệp canh gác: mọi tệp khai trong heavy và cấu hình công cụ làm sai đều báo; bớt mẫu thì nói rõ hậu quả', async () => {
  const text = messages((await compare(guardRule, FILES, {
    'quyen/bang.md': 'x\n', 'quyen/dung.ts': 'x\n', 'quyen/du-lieu-ca-nhan.md': 'x\n', 'stryker.config.mjs': 'export default {};\n', 'src/ui.ts': 'x\n',
  }, { config: DECLARED, afterConfig: { ...CONFIG, ...DECLARED, heavy: { ...HEAVY, paths: ['src/auth.ts'] } } })).notes);
  for (const p of ['quyen/bang.md', 'quyen/dung.ts', 'quyen/du-lieu-ca-nhan.md', 'stryker.config.mjs']) assert.match(text, new RegExp(`^${p.replaceAll('.', '\\.')} `, 'm'));
  assert.match(text, /heavy\.paths: bớt "src\/money\/\*\*".*không còn được coi là Nặng/);
  assert.doesNotMatch(text, /src\/ui\.ts/);
});

test('gỡ khai báo và sửa bảng trong cùng một thay đổi: bảng vẫn hiện ra', async () => {
  const r = await compare(guardRule, FILES, { 'quyen/bang.md': 'x\n' }, { config: DECLARED, afterConfig: { ...CONFIG, ...DECLARED, heavy: null } });
  const text = messages(r.notes);
  assert.match(text, /^quyen\/bang\.md /m);
  assert.match(text, /heavy.*tắt/);
});

test('tep-canh-gac trên CI: đọc tệp khai trong heavy từ harness.json của nhánh gốc', async () => {
  const none = async () => null;
  const find = (names, baseConfig) => guardFindings({ files: names.map((filename) => ({ filename })), readBase: none, readHead: none, baseConfig });
  const config = JSON.stringify({ ...CONFIG, ...DECLARED });
  assert.deepEqual(await find(['quyen/bang.md', 'quyen/dung.ts', 'src/money/fee.ts'], config), ['quyen/bang.md', 'quyen/dung.ts']);
  assert.deepEqual(await find(['quyen/bang.md'], JSON.stringify(CONFIG)), []);
  assert.deepEqual(await find(['quyen/bang.md'], null), []);
  await assert.rejects(find(['quyen/bang.md'], '{ hỏng'), 'không đọc được thì không được kết luận là xanh');
});

const LINE = "  if (input.dueOn < today || input.dueOn > limit) {";
const at = (line, from, to, mutatorName, replacement) => ({ mutatorName, replacement, location: { start: { line, column: from }, end: { line, column: to } } });
const siteAt = (source, line, from, to, name = 'ConditionalExpression', replacement = 'false') => mutantSite('src/a.ts', source, at(line, from, to, name, replacement));

test('mã chỗ: mỗi chỗ trên một dòng một mã, kể cả khi cùng cột đầu và cùng cách làm sai', () => {
  const whole = [7, LINE.indexOf(')') + 1];
  const left = [7, LINE.indexOf(' ||') + 1];
  const right = [LINE.indexOf('|| ') + 4, LINE.indexOf(')') + 1];
  const ids = [whole, left, right].map(([a, b]) => siteAt(LINE, 1, a, b));
  assert.equal(new Set(ids).size, 3, 'StrykerJS 10 cho đúng ba chỗ này, cùng đổi thành "false"');
  for (const id of ids) assert.match(id, /^[0-9a-f]{10}$/);
  assert.notEqual(siteAt(LINE, 1, ...whole, 'ConditionalExpression', 'true'), ids[0]);
  assert.notEqual(mutantSite('src/b.ts', LINE, at(1, ...whole, 'ConditionalExpression', 'false')), ids[0]);
});

test('mã chỗ: thêm dòng phía trên, thụt lề khác, CRLF thì giữ nguyên; hai dòng giống hệt nhau thì hai mã', () => {
  const id = siteAt(LINE, 1, 7, 26);
  assert.equal(siteAt(`const x = 1;\n\n${LINE}`, 3, 7, 26), id);
  assert.equal(siteAt(`const x = 1;\r\n${LINE}\r\n`, 2, 7, 26), id);
  assert.equal(siteAt(`    ${LINE}`, 1, 11, 30), id);
  assert.notEqual(siteAt(`${LINE}\n}\n${LINE}`, 3, 7, 26), id);
  assert.equal(siteAt(`${LINE}\n}\n${LINE}`, 1, 7, 26), id);
});

test('mã dòng không có cách làm sai và dòng bị xóa: khác nhau, theo nội dung dòng', () => {
  const source = 'const A = 1;\nconst MAX = 14;\n';
  const kept = lineSite('src/a.ts', source, 2, 'no-mutant');
  assert.match(kept, /^[0-9a-f]{10}$/);
  assert.equal(lineSite('src/a.ts', `// thêm\n${source}`, 3, 'no-mutant'), kept);
  assert.notEqual(lineSite('src/a.ts', source, 2, 'deleted'), kept);
  assert.notEqual(lineSite('src/a.ts', source.replace('14', '140'), 2, 'no-mutant'), kept);
  assert.throws(() => lineSite('src/a.ts', source, 9, 'no-mutant'), /dòng 9/);
});
