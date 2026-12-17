import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/secrets.mjs';
import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { runFile } from '../core/lib/run.mjs';
import { CONFIG, commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

// Khóa giả, ghép lúc chạy để chính kho này không dính gitleaks.
const KEY = ['gh', 'p_', 'x7Kq2LmN9pRtV4wYz1Bc', 'D3fGh5JkS8uEa0Qo'].join('');
const KEY_2 = ['gh', 'p_', 'Zk4Tn8WqY2vXc6RbJ0mL', 's9DfPa3HgE7uIo1C'].join('');
const leak = (key, name = 'token') => `const ${name} = "${key}";\n`;
// Thiếu công cụ thì đỏ chứ không bỏ qua, để không báo đạt cho phần chưa hề kiểm.
assert.ok(!runFile('gitleaks', ['version']).missing, 'máy chưa có gitleaks: cài rồi chạy lại test');

const config = parseConfig(JSON.stringify(CONFIG)).config;
const context = (root, mode, staged = false) => buildContext({ root, mode, staged, ci: false, config, base: resolveBase(root, { mode, mainBranches: ['main'] }) });
async function run(root, mode, staged) {
  const result = await rule.run(context(root, mode, staged));
  assert.ok(!JSON.stringify(result).includes(KEY) && !JSON.stringify(result).includes(KEY_2), 'không được lộ giá trị');
  return result;
}
const branch = (files = {}) => {
  const root = makeRepo({ '.gitignore': '.env\n', ...files });
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  return root;
};
const places = (r) => r.findings.map((f) => `${f.file}:${f.line}`);

test('fast: bí mật vừa viết ra là đỏ, chỉ nêu tệp, dòng, loại; --staged đợi tới khi add', async () => {
  const root = branch();
  write(root, { 'thư mục/khóa.ts': `const a = 1;\n${leak(KEY)}` });
  assert.deepEqual(places(await run(root, 'fast')), ['thư mục/khóa.ts:2']);
  assert.equal((await run(root, 'fast', true)).status, 'ok', 'chưa add thì chưa xét');
  gitIn(root, 'add', '-A');
  const result = await run(root, 'fast', true);
  assert.equal(result.status, 'fail');
  assert.deepEqual(places(result), ['thư mục/khóa.ts:2']);
  assert.match(result.findings[0].message, /loại github-pat/);
});

test('full: bí mật đã commit rồi gỡ ở commit sau vẫn đỏ',async () => {
  const root = branch();
  write(root, { 'a.ts': leak(KEY) });
  commitAll(root);
  write(root, { 'a.ts': 'sạch\n' });
  commitAll(root);
  const result = await run(root, 'full');
  assert.deepEqual(places(result), ['a.ts:1']);
  assert.match(result.findings[0].message, /đã nằm trong commit/);
  assert.match(result.findings[0].fix, /đổi khóa/);
});

test('full: thấy tệp chưa add, bỏ qua tệp bị .gitignore như .env ở máy',async () => {
  const root = branch();
  write(root, { 'moi.ts': leak(KEY), '.env': `TOKEN=${KEY_2}\n` });
  const result = await run(root, 'full');
  assert.deepEqual(places(result), ['moi.ts:1']);
  assert.deepEqual(result.notes, []);
});

test('full: cùng một chỗ ở commit và ngoài đĩa chỉ báo một lần',async () => {
  const root = branch();
  write(root, { 'a.ts': leak(KEY) });
  commitAll(root);
  const result = await run(root, 'full');
  assert.deepEqual(places(result), ['a.ts:1']);
  assert.match(result.findings[0].message, /đã nằm trong commit/);
});

test('repo đang chạy: bí mật có từ trước chỉ ghi chú; thêm cái mới vào cùng tệp thì đỏ',async () => {
  const root = branch({ 'cu.ts': leak(KEY), 'khac.ts': leak(KEY, 'khac') });
  write(root, { 'cu.ts': `// thêm dòng\n${leak(KEY)}` });
  const before = await run(root, 'full');
  assert.equal(before.status, 'ok');
  assert.deepEqual(before.notes.map((n) => n.file).sort(), ['cu.ts', 'khac.ts']);
  write(root, { 'cu.ts': `// thêm dòng\n${leak(KEY)}${leak(KEY_2, 'moi')}` });
  assert.deepEqual(places(await run(root, 'full')), ['cu.ts:3']);
});

test('ghi chú gitleaks:allow không tự miễn; đổi .gitleaks.toml thì báo người xem',async () => {
  const root = branch();
  write(root, { 'a.ts': leak(KEY).replace('\n', ' // gitleaks:allow\n'), '.gitleaks.toml': '[extend]\nuseDefault = true\n' });
  gitIn(root, 'add', '-A');
  const result = await run(root, 'fast', true);
  assert.equal(result.status, 'fail');
  assert.equal(result.notes[0].file, '.gitleaks.toml');
});

test('cấu hình gitleaks hỏng thì ném lỗi, không báo đạt',async () => {
  const root = branch();
  write(root, { '.gitleaks.toml': 'không phải toml [' });
  gitIn(root, 'add', '-A');
  await assert.rejects(run(root, 'fast', true), /gitleaks git lỗi/);
  await assert.rejects(run(root, 'fast'), /gitleaks dir lỗi/);
});

test('git bên trong gitleaks lỗi thì ném lỗi, dù gitleaks thoát 0',async () => {
  const root = branch();
  const ctx = { ...context(root, 'full'), base: { sha: 'deadbeef', kind: 'explicit' }, changes: [] };
  await assert.rejects(rule.run(ctx), /gitleaks git lỗi/);
});

test('repo chưa có commit vẫn dò được',async () => {
  const root = tmpDir();
  gitIn(root, 'init', '-q', '-b', 'main');
  write(root, { 'a.ts': leak(KEY) });
  assert.deepEqual(places(await run(root, 'full')), ['a.ts:1']);
});

test('máy không có gitleaks: chưa kiểm, kèm cách cài', async () => {
  const ctx = context(branch(), 'fast');
  const before = process.env.PATH;
  process.env.PATH = path.join(fs.realpathSync(tmpDir('trong')), 'khong-co');
  try {
    const result = await rule.run(ctx);
    assert.equal(result.status, 'unchecked');
    assert.match(result.reason, /winget install/);
  } finally { process.env.PATH = before; }
});
