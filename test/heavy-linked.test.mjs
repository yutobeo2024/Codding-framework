// Dời logic Nặng ra một tệp mới ngoài heavy.paths kèm viết lại: git không nhận ra là đổi tên, nên máy lần theo import.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import review from '../core/rules/review.mjs';
import { CONFIG, commitAll, write } from './helpers.mjs';
import { branchRepo, compare, messages } from './run-rule.mjs';

const HEAVY = { protectedTests: ['**/*.test.ts'], heavy: { paths: ['src/money/**'] } };
const OLD = { 'src/money/fee.ts': 'export const fee = (n) => n * 2;\n', 'lib/cu.ts': 'export const cu = 1;\n' };

function start(after, before = {}) {
  const root = branchRepo({ ...OLD, ...before }, HEAVY);
  write(root, after);
  commitAll(root);
  return root;
}
function context(root, mode = 'full') {
  const { config } = parseConfig(JSON.stringify({ ...CONFIG, ...HEAVY }));
  return buildContext({ root, mode, ci: false, config, base: resolveBase(root, { mode, mainBranches: ['main'] }) });
}
const filesOf = (after, before) => context(start(after, before)).level.files;

test('tệp mới ngoài paths mà code Nặng vừa đổi import tới: tính vào mã nội dung, sửa nó là phải soát lại', async () => {
  const root = start({ 'src/money/fee.ts': "export * from '../../lib/tien.ts';\n", 'lib/tien.ts': 'export const fee = (n) => n * 3;\n' });
  assert.deepEqual(context(root).level.files, ['lib/tien.ts', 'src/money/fee.ts']);
  const id = contentId(context(root));
  write(root, { 'lib/tien.ts': 'export const fee = () => 0;\n' });
  assert.notEqual(contentId(context(root)), id);
  for (const mode of ['fast', 'full']) {
    const { notes = [] } = await review.run(context(root, mode));
    assert.match(messages(notes), /^lib\/tien\.ts .*thêm vào heavy\.paths/, mode);
  }
});

test('tệp có sẵn ngoài paths, đổi cùng lúc và được code Nặng dùng tới: chỉ ghi chú, không đỏ, không vào mã', async () => {
  const moved = { 'src/money/fee.ts': "export * from '../../lib/cu.ts';\n", 'lib/cu.ts': 'export const cu = 1;\nexport const fee = (n) => n * 3;\n' };
  const through = { ...moved, 'lib/cu.ts': "export * from './moi.ts';\n", 'lib/moi.ts': 'export const fee = (n) => n * 3;\n' };
  for (const [after, names] of [[moved, ['lib/cu.ts']], [through, ['lib/cu.ts', 'lib/moi.ts']]]) {
    const root = start(after);
    assert.deepEqual(context(root).level.files, ['src/money/fee.ts']);
    for (const mode of ['fast', 'full']) {
      const { notes } = await review.run(context(root, mode));
      assert.deepEqual(notes.map((n) => n.file), names, mode);
      for (const n of notes) assert.match(n.message, /^Cần anh xem: .*heavy\.paths/);
    }
  }
  const quiet = async (after) => (await review.run(context(start(after)))).notes ?? [];
  assert.deepEqual(await quiet({ 'src/money/fee.ts': 'x\n', 'lib/cu.ts': 'export const cu = 2;\n' }), [], 'code Nặng không dùng tới');
  assert.deepEqual((await compare(review, OLD, { 'src/money/fee.ts': "import '../../lib/cu.ts';\n", 'lib/cu.ts': null }, { config: HEAVY })).notes, [], 'tệp đã xóa');
  assert.deepEqual(await quiet({ 'src/money/fee.ts': "import '../../lib/cu.ts';\n" }), [], 'tệp có sẵn không đổi');
});

test('nhận ra mọi kiểu import, tên không đuôi, index, đuôi .js của tệp .ts, bí danh, và đi tiếp qua tệp mới khác', () => {
  for (const [line, file] of [
    ["import { fee } from '../../lib/tien';", 'lib/tien.ts'], ["import '../../lib/tien.js';", 'lib/tien.ts'],
    ["const x = await import('../../lib/tien');", 'lib/tien/index.ts'], ["const x = require('../../lib/tien.cjs');", 'lib/tien.cjs'],
    ["export type A = string\nimport '../../lib/tien.ts'", 'lib/tien.ts'],
    ["import {\n  fee,\n} from '@/tien';", 'lib/tien.ts'], ["import type from '../../lib/tien.ts';", 'lib/tien.ts'],
  ]) assert.deepEqual(filesOf({ 'src/money/fee.ts': `${line}\n`, [file]: 'x\n' }), [file, 'src/money/fee.ts'], line);
  assert.deepEqual(filesOf({ 'src/money/fee.ts': "import '../../lib/a.ts';\n", 'lib/a.ts': "import './b.ts';\n", 'lib/b.ts': 'x\n' }), ['lib/a.ts', 'lib/b.ts', 'src/money/fee.ts']);
});

test('không kéo theo tệp cũ, tệp mới không ai Nặng dùng, tệp test, import chỉ lấy kiểu, chữ trong chú thích hay chuỗi', async () => {
  const only = ['src/money/fee.ts'];
  assert.deepEqual(filesOf({ 'src/money/fee.ts': "import '../../lib/cu.ts';\n", 'lib/moi.ts': 'x\n' }), only);
  assert.deepEqual(filesOf({ 'src/money/fee.ts': "// import '../../lib/moi.ts'\nconst s = \"import '../../lib/moi.ts'\";\nimport type { A } from '../../lib/moi.ts';\n", 'lib/moi.ts': 'x\n' }), only);
  assert.deepEqual(filesOf({ 'src/money/fee.ts': "import '../../lib/a.test.ts';\n", 'lib/a.test.ts': 'x\n' }), only);
  const light = context(start({ 'src/ui.ts': "import '../lib/moi.ts';\n", 'lib/moi.ts': 'x\n' }));
  assert.deepEqual([light.level.heavy, light.level.files], [false, []]);
  assert.deepEqual((await review.run(context(start({ 'src/money/fee.ts': 'x\n' })))).notes ?? [], []);
});
