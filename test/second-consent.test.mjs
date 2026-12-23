// Chỉ gửi code khi chủ dự án đã cho phép ở nhánh chính: lời khai trên nhánh đang làm, trong tệp ngoài hay ở mốc tự chọn đều không tính.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runFile } from '../core/lib/run.mjs';
import rule from '../core/rules/second-review.mjs';
import { CONFIG, commitAll, gitIn, tmpDir, write } from './helpers.mjs';
import { runRule } from './run-rule.mjs';
import { answer, events, fakeCodex, repo, resultFile, runSecond, SECOND } from './second-helpers.mjs';

const clean = { lines: events(answer()) };
const ON = { ...CONFIG, ...SECOND };
/** Chạy và chắc rằng không gửi, không ghi tệp. */
async function refused(root, pattern, more) {
  const codex = fakeCodex(clean);
  const r = await runSecond(root, codex, more);
  assert.equal(r.exitCode, 1, r.text);
  assert.match(r.text, pattern);
  assert.match(r.text, /Chưa gửi gì/);
  assert.deepEqual([codex.call(), resultFile(root)], [null, null]);
}

test('--config và --base bị từ chối, kể cả qua dòng lệnh thật', async () => {
  const root = repo({ config: {} });
  const other = path.join(tmpDir('ngoài'), 'harness.json');
  fs.writeFileSync(other, JSON.stringify(ON));
  await refused(root, /--config/, { config: other });
  await refused(repo(), /--base/, { base: 'HEAD' });
  const codex = fakeCodex(clean);
  const r = runFile(process.execPath, [fileURLToPath(new URL('../core/check.mjs', import.meta.url)), '--second-review', '--config', other], { cwd: root, env: { ...codex.env, PATH: `${codex.env.PATH}${path.delimiter}${process.env.PATH}` } });
  assert.deepEqual([r.code, codex.call()], [1, null]);
});

test('vừa tự khai trên nhánh này, chưa commit hay đã commit: từ chối, chỉ cách bật bằng PR riêng; luật chưa đòi', async () => {
  const root = repo({ config: {} });
  write(root, { 'harness.json': ON });
  await refused(root, /nhánh chính chưa khai[\s\S]*PR riêng[\s\S]*gộp/);
  commitAll(root);
  await refused(root, /nhánh chính chưa khai/);
  const r = await runRule(rule, root);
  assert.equal(r.status, 'not-applicable', 'đòi kết quả mà lệnh lại từ chối thì kẹt');
  assert.match(r.reason, /gộp/);
});

test('harness.json ở mốc hỏng hay không tính được mốc: từ chối', async () => {
  const root = repo({ config: {} });
  gitIn(root, 'switch', '-q', 'main');
  write(root, { 'harness.json': '{ hỏng "secondReview"' });
  commitAll(root);
  gitIn(root, 'switch', '-q', '-c', 'feat/y');
  write(root, { 'harness.json': ON, 'src/b.ts': 'export const b = 1;\n' });
  commitAll(root);
  await refused(root, /nhánh chính.*hỏng/);
  assert.equal((await runRule(rule, root)).status, 'unchecked');
  const lost = repo();
  gitIn(lost, 'branch', '-q', '-m', 'main', 'khac');
  await refused(lost, /nhánh chính "main"/);
});

test('trỏ mainBranches sang nhánh tự tạo có khai sẵn: từ chối', async () => {
  const root = repo({ config: {} });
  gitIn(root, 'switch', '-q', '-c', 'gia');
  write(root, { 'harness.json': ON });
  commitAll(root);
  gitIn(root, 'switch', '-q', '-c', 'feat/z');
  write(root, { 'harness.json': { ...ON, mainBranches: ['gia'] }, 'src/b.ts': 'export const b = 1;\n' });
  commitAll(root);
  await refused(root, /mainBranches/);
  // Nhánh giả tự khai cả mainBranches cho khớp, nhưng máy chủ không có nhánh đó.
  gitIn(root, 'switch', '-q', 'gia');
  write(root, { 'harness.json': { ...ON, mainBranches: ['gia'] } });
  commitAll(root);
  gitIn(root, 'switch', '-q', '-c', 'feat/t');
  write(root, { 'src/c.ts': 'export const c = 1;\n' });
  commitAll(root);
  const remote = tmpDir('remote');
  gitIn(remote, 'init', '-q', '--bare', '-b', 'main');
  gitIn(root, 'remote', 'add', 'origin', remote);
  gitIn(root, 'push', '-q', 'origin', 'main');
  await refused(root, /origin/);
});
