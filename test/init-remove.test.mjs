import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { applyOperations } from '../init/apply.mjs';
import { parseArgs, runInit } from '../init/init.mjs';
import { tmpDir, write } from './helpers.mjs';
import { fakeKit, packageJson, snapshot, target } from './init-helpers.mjs';

const MINE = {
  'package.json': packageJson(),
  'tsconfig.json': '{}',
  'src/app.ts': 'export const app = 1;\n',
  'CLAUDE.md': '# Của tôi\n',
  '.claude/settings.json': { permissions: { deny: ['Read(./.env)'], allow: ['Bash(ls)'] }, model: 'x' },
  '.husky/pre-commit': 'npm test\n',
  '.github/workflows/ci.yml': 'on: push\n',
};

test('gỡ ra: repo có sẵn đủ thứ trở về đúng như trước khi cài', async () => {
  const root = target(MINE);
  const before = snapshot(root);
  const kit = fakeKit();
  await runInit({ root, sourceDir: kit, apply: true });
  const installed = snapshot(root);
  const preview = await runInit({ root, sourceDir: kit, remove: true });
  assert.match(preview.text, /chưa ghi gì/i);
  assert.deepEqual(snapshot(root), installed, 'xem trước không được đổi gì');
  assert.equal((await runInit({ root, sourceDir: kit, remove: true, apply: true })).exitCode, 0);
  assert.deepEqual(snapshot(root), before);
  assert.ok(!fs.existsSync(path.join(root, 'harness')));
  assert.deepEqual((await runInit({ root, sourceDir: kit, remove: true, apply: true })).ops, []);
});

test('gỡ ra: tệp do init tạo mới thì biến mất, tính năng mẫu ở lại', async () => {
  const root = target({ 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }), 'tsconfig.json': { compilerOptions: { strict: true } } });
  const kit = fakeKit();
  await runInit({ root, sourceDir: kit, apply: true });
  const { text } = await runInit({ root, sourceDir: kit, remove: true, apply: true });
  assert.deepEqual(Object.keys(snapshot(root)).sort(), [
    'package.json', 'src/features/ghi-chu/ghi-chu.test.ts', 'src/features/ghi-chu/index.ts', 'src/features/ghi-chu/ui/index.ts', 'src/server/app.ts', 'tsconfig.json', 'vitest.config.ts',
  ]);
  assert.match(text, /src\/features\/ghi-chu/);
});

test('gỡ ra: tệp lạ của người dùng trong harness/ được giữ lại và báo', async () => {
  const root = target(MINE);
  const kit = fakeKit();
  await runInit({ root, sourceDir: kit, apply: true });
  write(root, { 'harness/cua-toi.txt': 'x' });
  const { text } = await runInit({ root, sourceDir: kit, remove: true, apply: true });
  assert.equal(fs.readFileSync(path.join(root, 'harness/cua-toi.txt'), 'utf8'), 'x');
  assert.match(text, /harness\/cua-toi\.txt/);
});

test('gỡ ở repo chưa cài: không có gì để gỡ', async () => {
  const { ops, exitCode } = await runInit({ root: target(MINE), sourceDir: fakeKit(), remove: true, apply: true });
  assert.deepEqual(ops, []);
  assert.equal(exitCode, 0);
});

test('pnpm: thêm thời gian chờ bản mới, giữ giá trị có sẵn, gỡ sạch', async () => {
  const workspace = "packages:\n  - 'apps/*'\n";
  const files = { 'pnpm-lock.yaml': 'x\n', 'pnpm-workspace.yaml': workspace, 'package.json': '{}', 'apps/a/package.json': packageJson(), 'apps/a/tsconfig.json': '{}', 'apps/a/src/a.ts': 'x' };
  const root = target(files);
  const kit = fakeKit();
  await runInit({ root, sourceDir: kit, apply: true });
  const read = () => fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  assert.match(read(), /^minimumReleaseAge: 10080$/m);
  await runInit({ root, sourceDir: kit, remove: true, apply: true });
  assert.equal(read(), workspace);
  const mine = target({ ...files, 'pnpm-workspace.yaml': `${workspace}minimumReleaseAge: 1\n` });
  const { ops } = await runInit({ root: mine, sourceDir: kit });
  assert.ok(!ops.some((o) => o.path.endsWith('pnpm-workspace.yaml')));
});

test('ghi lỗi giữa chừng: hoàn nguyên mọi tệp đã ghi', () => {
  const root = tmpDir();
  write(root, { 'a.txt': 'cũ', 'b.txt': 'sắp xóa', chan: 'là tệp, không phải thư mục' });
  const at = (p) => path.join(root, p);
  assert.throws(() => applyOperations([
    { path: at('a.txt'), action: 'update', content: 'mới' },
    { path: at('moi/sau/c.txt'), action: 'create', content: 'c' },
    { path: at('b.txt'), action: 'delete' },
    { path: at('chan/d.txt'), action: 'create', content: 'd' },
  ]), /đã hoàn nguyên/);
  assert.deepEqual(snapshot(root), { 'a.txt': 'cũ', 'b.txt': 'sắp xóa', chan: 'là tệp, không phải thư mục' });
  assert.ok(!fs.existsSync(at('moi')));
});

test('tham số dòng lệnh: thiếu --root hoặc tham số lạ là lỗi', () => {
  assert.deepEqual(parseArgs(['--root', 'x', '--apply']), { root: path.resolve('x'), apply: true, remove: false });
  assert.throws(() => parseArgs(['--apply']), /--root/);
  assert.throws(() => parseArgs(['--root', 'x', '--aply']), /tham số lạ/);
});
