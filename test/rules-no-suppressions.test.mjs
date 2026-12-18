import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule from '../core/rules/no-suppressions.mjs';
import { splitSource } from '../core/lib/source.mjs';
import { compare, messages } from './run-rule.mjs';

const OFF = '// eslint-disable-next-line no-console\nconsole.log(1);\n';
const status = async (before, after) => (await compare(rule, before, after)).status;

test('tách mã và chú thích: chuỗi, template lồng, regex, dấu nháy lẻ trong JSX', () => {
  const codeOf = (s) => splitSource(s).code.replace(/ +/g, ' ').trim();
  const commentsOf = (s) => splitSource(s).comments.trim();
  assert.equal(commentsOf('const a = "// khong";'), '');
  assert.equal(commentsOf('const a = `x ${b ? `// k` : "/* k */"} // k`; // co'), '// co');
  assert.equal(commentsOf('const r = /\\/\\/ ["\'`]/; // co'), '// co');
  assert.equal(commentsOf('return /[/*]/.test(x); // co'), '// co');
  assert.equal(commentsOf('const c = a / b; // co / 2'), '// co / 2');
  assert.equal(commentsOf('`${a! / b!} ${c / d}`; n++ / 2; // co / 2'), '// co / 2', 'dấu ! của TypeScript không mở regex');
  assert.equal(commentsOf('x = !/["\'`]/.test(s); // co'), '// co');
  assert.equal(commentsOf("<p>Don't</p> {/* co */}"), '/* co */');
  assert.equal(commentsOf('<br /> // co'), '// co');
  assert.equal(codeOf('f("a(b", `c(${d(1)})`)'), 'f(" ", ` ${d(1)} `)');
  const text = 'a\r\n/* b\r\nc */ d';
  assert.equal(splitSource(text).code.length, text.length);
  assert.deepEqual(splitSource(text).code.match(/\r\n/g).length, 2);
});

test('mỗi kiểu tắt mới thêm đều đỏ, đúng tệp và dòng', async () => {
  const kinds = {
    'a.ts': 'x;\n// eslint-disable-next-line no-console\ny;\n',
    'b.ts': 'x;\nfoo(); // eslint-disable-line\n',
    'c.js': 'x;\n/* eslint-disable */\n',
    'd.ts': 'x;\n// @ts-ignore\n',
    'e.tsx': 'x;\n{/* @ts-expect-error vì sao */}\n',
    'f.ts': 'x;\n// @ts-nocheck\n',
    'g.ts': 'x;\n// biome-ignore lint/suspicious: vì sao\n',
    'h.vue': '<template>\n<!-- eslint-disable-next-line vue/no-v-html -->\n</template>\n',
    'i.ts': '/*\n * eslint-disable no-console\n */\n',
  };
  const r = await compare(rule, {}, kinds);
  assert.deepEqual(r.findings.map((f) => `${f.file}:${f.line}`).sort(), Object.keys(kinds).map((p) => `${p}:2`));
  assert.ok(r.findings.every((f) => /ngoại lệ cho luật no-suppressions/.test(f.fix)), 'nói rõ mã luật để xin ngoại lệ');
});

test('không báo nhầm: tệp .md, chuỗi ký tự, lời nhắc tới trong chú thích, lệnh bật lại', async () => {
  assert.equal(await status({}, {
    'README.md': '// eslint-disable-next-line\n@ts-ignore\n',
    'a.ts': 'const s = "// @ts-ignore";\nconst t = `\n// eslint-disable-next-line\n`;\n',
    'b.ts': '// Không dùng @ts-ignore hay eslint-disable ở đây\n/* eslint-enable */\n',
    'c.ts': 'const re = /\\/\\/ @ts-nocheck/;\n',
  }), 'ok');
});

test('chỗ tắt có sẵn bị dời dòng, đổi tên tệp, sửa thụt đầu dòng: không đỏ', async () => {
  const body = Array.from({ length: 30 }, (_, i) => `const v${i} = ${i};`).join('\n');
  const before = { 'src/a.ts': `${OFF}${body}\n` };
  assert.equal(await status(before, { 'src/a.ts': `import x from 'x';\n\n${body}\n${OFF}` }), 'ok');
  assert.equal(await status(before, { 'src/a.ts': null, 'lib/b.ts': `${OFF}${body}\n` }), 'ok');
});

test('chép chỗ tắt sang tệp khác khi tách tệp: không đỏ; bỏ một chỗ rồi tắt chỗ khác ở tệp khác: đỏ', async () => {
  const before = { 'a.ts': `${OFF}const a = 1;\nconst b = 2;\n` };
  assert.equal(await status(before, { 'a.ts': 'const a = 1;\nconst b = 2;\n', 'b.ts': `export {};\n  ${OFF.replace('\n', '\n  ')}` }), 'ok');
  assert.equal(await status(before, { 'a.ts': 'const a = 1;\n', 'b.ts': '// eslint-disable-next-line no-eval\neval(x);\n' }), 'fail');
});

test('thêm chỗ thứ hai giống hệt: đỏ đúng một lỗi', async () => {
  const r = await compare(rule, { 'a.ts': OFF }, { 'a.ts': `${OFF}${OFF}` });
  assert.equal(r.findings.length, 1);
});

test('nới từ một dòng thành cả tệp: đỏ; đổi @ts-ignore thành @ts-expect-error: xanh', async () => {
  assert.equal(await status({ 'a.ts': OFF }, { 'a.ts': '/* eslint-disable no-console */\nconsole.log(1);\n' }), 'fail');
  assert.equal(await status({ 'a.ts': '// @ts-ignore\nx;\n' }, { 'a.ts': '// @ts-expect-error\nx;\n' }), 'ok');
});

const next = (list, code = 'run(1);') => `// eslint-disable-next-line${list}\n${code}\n`;

test('tắt luật bằng /* eslint luật: "off" */ và oxlint-disable: đỏ', async () => {
  const r = await compare(rule, {}, {
    'a.js': '/* eslint no-console: "off" */\n', 'b.js': '/* eslint eqeqeq: 0, "no-eval": ["off"] */\n', 'c.js': "/*\n eslint\n   curly: 'error',\n   no-var: off\n*/\n",
    'd.ts': '// oxlint-disable-next-line no-console\n', 'e.ts': '/* oxlint-disable */\n', 'f.ts': 'x; // oxlint-disable-line\n',
  });
  assert.deepEqual(r.findings.map((f) => f.file).sort(), ['a.js', 'b.js', 'c.js', 'd.ts', 'e.ts', 'f.ts'], messages(r.findings));
  assert.match(messages(r.findings), /eqeqeq, no-eval/, 'nói rõ tên luật bị tắt');
  assert.doesNotMatch(messages(r.findings), /curly/);
});

test('/* eslint */ không tắt luật nào: không đỏ', async () => {
  assert.equal(await status({}, {
    'a.js': '/* eslint curly: "error", max-len: ["error", { code: 0, "tabWidth": 0 }], indent: [2, 0] */\n',
    'b.js': '// eslint no-console: "off" chỉ có tác dụng trong chú thích khối\n/* eslint-env node */\n',
  }), 'ok');
});

test('nới một dòng tắt có sẵn: thêm tên luật, đổi sang luật khác, bỏ danh sách để tắt hết: đều đỏ', async () => {
  const before = { 'a.ts': next(' no-console') };
  const r = await compare(rule, before, { 'a.ts': next(' no-console, no-eval') });
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0].message, /no-eval/);
  assert.doesNotMatch(r.findings[0].message, /no-console/);
  assert.equal(await status(before, { 'a.ts': next(' no-eval') }), 'fail');
  assert.equal(await status({ 'a.ts': next(' no-console, no-eval') }, { 'a.ts': next('') }), 'fail');
  assert.equal(await status({ 'a.ts': '/* eslint-disable no-console */\n' }, { 'a.ts': '/* eslint-disable\n   no-console,\n   no-eval\n*/\n' }), 'fail');
  assert.equal(await status({ 'a.ts': '// biome-ignore lint/a/b: x\nx;\n' }, { 'a.ts': '// biome-ignore lint/a/b lint/a/c: x\nx;\n' }), 'fail');
});

test('thu hẹp hoặc chỉ sửa lời giải thích của dòng tắt có sẵn: không đỏ', async () => {
  const before = { 'a.ts': next(' no-console, no-eval -- lý do cũ') };
  assert.equal(await status(before, { 'a.ts': next(' no-eval, no-console -- lý do mới, rõ hơn') }), 'ok');
  assert.equal(await status(before, { 'a.ts': next(' no-eval') }), 'ok');
  assert.equal(await status({ 'a.ts': next('') }, { 'a.ts': next(' no-console, no-eval') }), 'ok', 'từ tắt hết còn tắt hai luật');
  assert.equal(await status({ 'a.ts': '/* eslint-disable */\nx;\n' }, { 'a.ts': '/* eslint-disable no-console */\nx;\n' }), 'ok');
  assert.equal(await status({ 'a.ts': next('') }, { 'a.ts': `run(1);\n${next(' no-eval', 'eval(x);')}` }), 'fail', 'dời sang dòng khác là chỗ mới');
});

test('bớt chỗ tắt: xanh; tệp cũ có chỗ tắt mà sửa dòng khác: xanh', async () => {
  assert.equal(await status({ 'a.ts': `${OFF}${OFF}` }, { 'a.ts': OFF }), 'ok');
  const r = await compare(rule, { 'a.ts': OFF }, { 'a.ts': `${OFF}const a = 1;\n` });
  assert.equal(messages(r.findings), '');
});
