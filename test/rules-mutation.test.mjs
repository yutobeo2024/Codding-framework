// Luật mutation với một công cụ giả: nó ghi đúng báo cáo mà ca thử đưa cho, và ghi lại dòng nào được giao.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import rule from '../core/rules/mutation.mjs';
import { changedLines, toRanges } from '../core/lib/changed-lines.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import { commitAll, gitIn, write } from './helpers.mjs';
import { branchRepo, messages, runRule } from './run-rule.mjs';

// Bộ khung chạy test này thì đã tự đặt DATABASE_URL. Còn biến đó thì mọi lời báo đều nói "do môi trường đặt".
delete process.env.DATABASE_URL;

function contextOf(root) {
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  return buildContext({ root, mode: 'full', ci: false, config, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) });
}

const TOOL = `import fs from 'node:fs';
fs.writeFileSync('duoc-giao.txt', process.env.HARNESS_MUTATE + '\\n' + Boolean(process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL));
if (fs.existsSync('bao-cao.json')) fs.copyFileSync('bao-cao.json', process.env.HARNESS_MUTATION_OUT);
else { console.log('test đang đỏ sẵn'); process.exit(1); }
`;
const CONFIG = { protectedTests: ['**/*.test.ts'], heavy: { paths: ['src/**'], mutation: { command: 'node cong-cu.mjs', errorClasses: ['AppError'] } } };
const IGNORED = 'duoc-giao.txt\nbao-cao.json\n';
const OLD = `const MAX = 14;
export function check(days, role) {
  if (days > MAX) throw new AppError(400, 'too_long', 'Quá hạn');
  return role;
}
`;

/** at: chữ bị thay trên dòng line của source. */
function mutant(source, line, from, to, status, mutatorName = 'ConditionalExpression') {
  const column = source.split('\n')[line - 1].indexOf(from) + 1;
  assert.ok(column > 0, `dòng ${line} không có "${from}"`);
  return { id: '1', mutatorName, replacement: to, status, location: { start: { line, column }, end: { line, column: column + from.length } } };
}

/** Sửa src/a.ts thành now, đưa cho luật báo cáo có các mutants. mutants null: công cụ không ghi được gì. */
async function check(now, mutants, { before = { 'src/a.ts': OLD }, source = now, mode, more = {} } = {}) {
  const root = branchRepo({ '.gitignore': IGNORED, 'cong-cu.mjs': TOOL, ...before }, CONFIG);
  write(root, { ...(now === null ? {} : { 'src/a.ts': now }), ...more });
  if (now === null) gitIn(root, 'rm', '-q', 'src/a.ts');
  commitAll(root);
  if (mutants) write(root, { 'bao-cao.json': { schemaVersion: '1.0', files: source === null ? {} : { 'src/a.ts': { language: 'typescript', source, mutants } } } });
  const r = await runRule(rule, root, { mode });
  const given = path.join(root, 'duoc-giao.txt');
  return { ...r, root, text: messages(r.findings), noteText: messages(r.notes), given: fs.existsSync(given) ? fs.readFileSync(given, 'utf8') : null };
}

const STRICTER = OLD.replace('days > MAX', 'days > MAX || days < 0');

test('test bắt được mọi chỗ: xanh, chỉ giao đúng dòng vừa đổi, không đưa cơ sở dữ liệu dùng chung', async () => {
  const saved = process.env.DATABASE_URL_TEST;
  process.env.DATABASE_URL_TEST = 'postgres://localhost/x';
  try {
    const r = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Killed'), mutant(STRICTER, 3, 'days > MAX', 'true', 'Timeout')]);
    assert.equal(r.status, 'ok', r.text);
    assert.equal(r.given, 'src/a.ts:3-3\nfalse');
    assert.deepEqual(r.notes, []);
    assert.match(r.reason, /bắt được 2 chỗ/);
  } finally { if (saved === undefined) delete process.env.DATABASE_URL_TEST; else process.env.DATABASE_URL_TEST = saved; }
});

test('làm sai mà test vẫn xanh, hoặc không test nào chạy qua: đỏ, mỗi chỗ một mã riêng', async () => {
  const r = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Survived'), mutant(STRICTER, 3, 'days > MAX', 'false', 'NoCoverage')]);
  assert.equal(r.status, 'fail');
  assert.match(r.text, /src\/a\.ts:3 đổi "days < 0" thành "false" mà test vẫn xanh \[mã [0-9a-f]{10}\]/);
  assert.match(r.text, /không test nào chạy qua/);
  assert.notEqual(r.findings[0].site, r.findings[1].site);
});

test('chỗ ở dòng không đổi thì không tính', async () => {
  const r = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Killed'), mutant(STRICTER, 4, 'role', '""', 'Survived')]);
  assert.equal(r.status, 'ok', r.text);
});

test('hằng số không có cách làm sai: nêu riêng dòng đó, không im lặng', async () => {
  const now = OLD.replace('14', '140');
  for (const source of [now, null]) {
    const r = await check(now, [], { source });
    assert.equal(r.status, 'ok', r.text);
    assert.match(r.noteText, /src\/a\.ts:1 máy không có cách làm sai dòng này: "const MAX = 140;".*\[mã [0-9a-f]{10}\]/);
    assert.match(r.reason, /1 chỗ chờ người soát/);
  }
});

test('lỗi biên dịch không phải một cách làm sai; chú thích tắt công cụ không làm chỗ đó biến mất', async () => {
  const broken = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'CompileError')]);
  assert.match(broken.noteText, /:3 máy không có cách làm sai/);
  const off = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Ignored'), mutant(STRICTER, 3, 'days > MAX', 'false', 'trạng thái lạ')]);
  assert.match(off.noteText, /công cụ bỏ qua chỗ này \(Ignored\): "days < 0"/);
  assert.match(off.noteText, /\(trạng thái lạ\)/);
});

test('lời báo lỗi: chỉ bỏ qua chuỗi là tham số trực tiếp của lớp lỗi đã khai', async () => {
  const now = `${OLD}export const a = () => { throw new AppError(403, 'no', \`Không \${f('trong')}\`, g('sâu')); };
export const b = (r) => r === 'admin';
export const c = () => new Other('khác');
`;
  const string = (line, from) => mutant(now, line, from, '""', 'Survived', 'StringLiteral');
  const r = await check(now, [string(6, "'no'"), string(6, "`Không ${f('trong')}`"), string(6, "'trong'"), string(6, "'sâu'"), string(7, "'admin'"), string(8, "'khác'")]);
  assert.equal(r.findings.length, 4, r.text);
  for (const kept of ["'trong'", "'sâu'", "'admin'", "'khác'"]) assert.ok(r.text.includes(`đổi "${kept}"`), kept);
  // Cả dòng chỉ còn lời báo thì mã lỗi 403 chưa ai thử: phải nêu ra.
  const only = await check(now, [string(6, "'no'"), mutant(now, 7, "'admin'", '""', 'Killed'), mutant(now, 8, "'khác'", '""', 'Killed')]);
  assert.match(only.noteText, /:6 máy không có cách làm sai/);
});

test('xóa một lớp kiểm: nêu dòng bị xóa theo bản trước, kể cả khi xóa hay dời cả tệp', async () => {
  const removed = OLD.replace(/ {2}if.*\n/, '');
  const r = await check(removed, []);
  assert.match(r.noteText, /src\/a\.ts:3 dòng bị xóa \(số dòng ở bản trước\): "if \(days > MAX\)/);
  assert.equal(r.given, null, 'không có dòng mới thì không cần chạy công cụ');
  const gone = await check(null, []);
  assert.equal(gone.notes.length, 4, gone.noteText);
  // Thay phép kiểm bằng một dòng không liên quan thì vẫn là mất.
  const swapped = await check(OLD.replace(/ {2}if.*\n/, '  console.log(role);\n'), []);
  assert.match(swapped.noteText, /dòng bị xóa.*days > MAX/);
  // Dời xuống dưới lệnh trả về: phép kiểm không còn chạy.
  const lines = OLD.split('\n');
  const moved = await check([lines[0], lines[1], lines[3], lines[2], lines[4], ''].join('\n'), []);
  assert.match(moved.noteText, /dòng bị xóa/);
});

test('chú thích, dòng trống, ngoặc, kiểu: không đòi; import đổi nguồn ở tệp cũ thì nêu', async () => {
  const quiet = await check(`// giải thích\n\n${OLD}type Role = 'a' | 'b';\n`, null);
  assert.deepEqual([quiet.status, quiet.notes.length, quiet.given], ['ok', 0, null], quiet.noteText);
  const withImport = (from) => `import { AppError } from '${from}';\n${OLD}`;
  const r = await check(withImport('./khac.ts'), [], { before: { 'src/a.ts': withImport('./loi.ts') } });
  assert.match(r.noteText, /:1 máy không có cách làm sai.*khac\.ts/);
});

test('không thử được thì không bao giờ là đạt', async () => {
  const red = await check(STRICTER, null);
  assert.equal(red.status, 'fail');
  assert.match(red.text, /không ghi báo cáo[\s\S]*test đang đỏ sẵn/);
  assert.match((await check(STRICTER, [], { source: `${STRICTER}//` })).text, /nội dung khác/);
  assert.match((await check(STRICTER, [{ status: 'Killed' }])).text, /không rõ vị trí/);
  const crlf = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Killed')], { source: STRICTER.replaceAll('\n', '\r\n') });
  assert.equal(crlf.status, 'ok', crlf.text);
});

test('hết giờ: dừng cả tiến trình con, chưa kiểm chứ không đạt, nêu từng dòng chưa thử', async () => {
  const slow = "import { spawnSync } from 'node:child_process';\nspawnSync(process.execPath, ['-e', 'setTimeout(() => require(\"fs\").writeFileSync(\"con-song.txt\", \"x\"), 6000)']);\n";
  const root = branchRepo({ '.gitignore': IGNORED, 'cong-cu.mjs': slow, 'src/a.ts': OLD }, CONFIG);
  write(root, { 'src/a.ts': STRICTER });
  commitAll(root);
  const r = await runRule({ ...rule, run: (ctx) => rule.run(ctx, { timeoutMs: 2000 }) }, root);
  assert.equal(r.status, 'unchecked');
  assert.match(messages(r.notes), /src\/a\.ts:3 chưa thử vì hết giờ/);
  await new Promise((done) => { setTimeout(done, 6000); });
  assert.ok(!fs.existsSync(path.join(root, 'con-song.txt')), 'tiến trình con vẫn chạy tiếp');
});

test('chỉ sửa test, chưa khai, bản nhanh', async () => {
  const onlyTest = await check(OLD, null, { more: { 'src/a.test.ts': 'x' } });
  assert.deepEqual([onlyTest.status, onlyTest.reason], ['ok', 'không có dòng code Nặng nào đổi']);
  assert.equal((await check(STRICTER, null, { mode: 'fast' })).status, 'deferred');
  const plain = branchRepo({ 'src/a.ts': OLD }, { heavy: { paths: ['src/**'] } });
  assert.equal((await runRule(rule, plain)).status, 'not-applicable');
});

test('mốc chưa khai heavy.mutation (vừa cài hoặc vừa bật): chưa áp dụng; khai rồi, hay mốc hỏng, thì vẫn đo', async () => {
  const weak = [mutant(STRICTER, 3, 'days < 0', 'false', 'Survived')];
  const report = { 'bao-cao.json': { schemaVersion: '1.0', files: { 'src/a.ts': { language: 'typescript', source: STRICTER, mutants: weak } } } };
  const from = async (oldConfig) => {
    const root = branchRepo({ '.gitignore': IGNORED, 'cong-cu.mjs': TOOL, 'src/a.ts': OLD, 'harness.json': oldConfig }, CONFIG);
    write(root, { 'src/a.ts': STRICTER, 'harness.json': { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], ...CONFIG } });
    commitAll(root);
    write(root, report);
    return runRule(rule, root);
  };
  for (const old of [{ version: '1.0.0' }, { version: '1.0.0', heavy: { paths: ['src/**'] } }]) {
    const r = await from(old);
    assert.equal(r.status, 'not-applicable', messages(r.findings));
    assert.match(r.reason, /bản trước chưa khai heavy\.mutation/);
  }
  for (const old of [{ version: '1.0.0', ...CONFIG }, '{ hỏng']) assert.equal((await from(old)).status, 'fail');
});

test('git coi tệp là nhị phân: vẫn đo đúng dòng đổi', async () => {
  const nul = (text) => `const SEP = '\0';\n${text}`;
  const inside = await check(nul(STRICTER), [mutant(nul(STRICTER), 4, 'days < 0', 'false', 'Survived')], { before: { 'src/a.ts': nul(OLD) } });
  assert.equal(inside.given, 'src/a.ts:4-4\nfalse');
  assert.match(inside.text, /src\/a\.ts:4 đổi "days < 0"/);
  const byAttribute = await check(STRICTER, [mutant(STRICTER, 3, 'days < 0', 'false', 'Survived')], { before: { 'src/a.ts': OLD, '.gitattributes': '*.ts -diff\n' } });
  assert.match(byAttribute.text, /src\/a\.ts:3 đổi "days < 0"/);
});

test('tệp đổi mà không đọc được đoạn nào: coi như đổi cả tệp; chỉ đổi kiểu xuống dòng thì không', () => {
  const change = { status: 'M', path: 'a.ts' };
  // Kho không có tệp này nên git không trả đoạn nào, dù hai bên khác nhau.
  const lines = (now, before) => changedLines({ root: process.cwd(), base: { sha: 'HEAD' }, read: () => now, readBase: () => before }, change);
  assert.deepEqual(lines('let a = 1;\nlet b = 2;\n', 'xoa(moi);\n'), { after: [1, 2], removed: [1] });
  assert.deepEqual(lines('let a = 1;\r\n', 'let a = 1;\n'), { after: [], removed: [] });
});

test('đường dẫn có ký tự đặc biệt của mẫu: giao cả tệp bằng mẫu khớp đúng nó, vẫn chỉ chấm dòng đổi', async () => {
  const files = ['src/app/[id]/a.ts', 'src/app/{ma}/b.ts', 'src/app/(nhom)/c.ts', 'src/app/[...duong]/+(x).ts'];
  const root = branchRepo({ '.gitignore': IGNORED, 'cong-cu.mjs': TOOL, ...Object.fromEntries(files.map((f) => [f, OLD])) }, CONFIG);
  write(root, Object.fromEntries(files.map((f) => [f, STRICTER])));
  commitAll(root);
  const mutants = [mutant(STRICTER, 3, 'days < 0', 'false', 'Survived'), mutant(STRICTER, 4, 'role', '""', 'Survived')];
  write(root, { 'bao-cao.json': { schemaVersion: '1.0', files: Object.fromEntries(files.map((f) => [f, { language: 'typescript', source: STRICTER, mutants }])) } });
  const r = await runRule(rule, root);
  const given = fs.readFileSync(path.join(root, 'duoc-giao.txt'), 'utf8').split('\n').slice(0, -1);
  assert.deepEqual(given.sort(), ['src/app/(nhom)/c.ts:3-3', 'src/app/?...duong?/??x?.ts', 'src/app/?id?/a.ts', 'src/app/?ma?/b.ts'].sort());
  assert.equal(r.findings.length, 4, messages(r.findings));
});

test('repo có test tranh nhau: chỗ không test nhanh nào chạy qua thì người soát phân xử được, chưa phân xử thì còn chờ', async () => {
  const none = [mutant(STRICTER, 3, 'days < 0', 'false', 'NoCoverage')];
  const more = { 'src/a.pg.test.ts': "import { expect, it } from 'vitest';\nit('hai người cùng mượn', () => { expect(1).toBe(1); });\n" };
  const r = await check(STRICTER, none, { more });
  assert.equal(r.status, 'ok', r.text);
  assert.equal(r.notes.length, 1);
  assert.match(r.noteText, /src\/a\.ts:3 không test nhanh nào chạy qua chỗ này: đổi "days < 0" thành "false" thì chưa biết test nào bắt được\. Người soát phân xử \[mã/);
  assert.match(r.notes[0].site, /^[0-9a-f]{10}$/, 'còn site thì luật review còn chặn');
  assert.match(r.reason, /1 chỗ chờ người soát/);

  const root = r.root;
  const id = contentId(contextOf(root));
  write(root, { 'soat/a.md': `Mã nội dung: ${id}\n\n## Tệp Nặng chưa xem\nKhông có\n\n## Phân xử\n| Mã | Kết luận | Dòng quyết định | Lý do |\n|---|---|---|---|\n| ${r.notes[0].site} | vô hại | src/a.ts:3 | test Postgres giữ |\n` });
  commitAll(root);
  const judged = await runRule(rule, root);
  assert.equal(judged.status, 'ok');
  assert.equal(judged.notes[0].site, undefined, messages(judged.notes));
  assert.match(judged.reason, /1 chỗ người soát ghi vô hại/);
});

test('tệp test tranh nhau rỗng, chỉ có chú thích, hay có chữ mà không có test nào: không gỡ được đòi hỏi phải có test', async () => {
  const none = [mutant(STRICTER, 3, 'days < 0', 'false', 'NoCoverage')];
  for (const text of ['', '\n', "// it('a', f)\n/* rỗng */\n", 'x', "import { it } from 'vitest';\nexport const URL = 'it(1)';\n"]) {
    const r = await check(STRICTER, none, { more: { 'src/a.pg.test.ts': text } });
    assert.equal(r.status, 'fail', JSON.stringify(text));
    assert.match(r.text, /không test nào chạy qua chỗ này/);
  }
});

test('công cụ hỏng mà .env có địa chỉ đã bị đặt đè: cách sửa nói ra tên biến, không in giá trị', async () => {
  const r = await check(STRICTER, null, { more: { '.env': 'DATABASE_URL=mysql://may-that.invalid/kho\n' } });
  assert.equal(r.status, 'fail');
  assert.match(r.findings[0].fix, /đã đặt đè DATABASE_URL \(trong \.env\)/);
  assert.doesNotMatch(JSON.stringify(r.findings), /may-that/);
});

test('gộp dòng liền nhau thành dải', () => {
  assert.deepEqual(toRanges([3, 4, 5, 9]), [[3, 5], [9, 9]]);
  assert.deepEqual(toRanges([]), []);
});
