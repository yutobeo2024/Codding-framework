import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/commands.mjs';
import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { maskSecrets, packageOf } from '../core/lib/packages.mjs';
import { CONFIG, commitAll, gitIn, makeRepo, write } from './helpers.mjs';

// Lệnh giả: ghi tên vào da-chay.txt; tên nằm trong loi.txt thì in lỗi và thoát 1.
const FAKE = `import fs from 'node:fs';
const name = process.argv[2];
fs.appendFileSync('da-chay.txt', name + '\\n');
if (process.env.GIT_INDEX_FILE) { console.error('con GIT_INDEX_FILE'); process.exit(1); }
if (fs.existsSync('loi.txt') && fs.readFileSync('loi.txt', 'utf8').split(/\\s+/).includes(name)) {
  for (let i = 1; i <= 50; i++) console.log('dòng ' + i);
  console.error('\\u001b[31msai kiểu ở a.ts\\u001b[0m');
  process.exit(1);
}
`;
const COMMANDS = Object.fromEntries(['types', 'lint', 'test', 'testFast', 'build'].map((n) => [n, `node gia.mjs ${n}`]));
const pkg = (dir, extra = {}) => ({ path: dir, ...COMMANDS, ...extra });
const files = (dir) => ({ [`${dir}/package.json`]: '{}', [`${dir}/gia.mjs`]: FAKE, [`${dir}/src/a.ts`]: 'export {};\n' });

function repo(packages, extra = {}, profile = 'typescript') {
  const config = { profile, packages };
  const root = makeRepo({ '.gitignore': 'da-chay.txt\nloi.txt\n', ...files('apps/web'), ...files('apps/api'), ...extra }, config);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  return { root, config: parseConfig(JSON.stringify({ ...CONFIG, ...config })).config };
}
const run = ({ root, config }, mode) => rule.run(buildContext({ root, mode, ci: false, config, base: resolveBase(root, { mode, mainBranches: ['main'] }) }));
const ran = (root, dir) => {
  const f = path.join(root, dir, 'da-chay.txt');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n') : [];
};

test('lệnh lỗi thì đỏ, kèm phần cuối output đã rút gọn và bỏ mã màu', async () => {
  const r = repo([pkg('apps/web'), pkg('apps/api')]);
  write(r.root, { 'apps/web/loi.txt': 'lint' });
  const result = await run(r, 'full');
  assert.equal(result.status, 'fail');
  assert.equal(result.findings.length, 1);
  const { file, message } = result.findings[0];
  assert.equal(file, 'apps/web/package.json');
  assert.match(message, /lệnh lint lỗi, mã 1/);
  assert.match(message, /dòng 50/);
  assert.match(message, /\n {4}sai kiểu ở a\.ts$/);
  assert.doesNotMatch(message, /dòng 1\n/);
});

test('không có chương trình đó, hoặc thoát mã 127 như Linux báo: đỏ, không phải đạt', async () => {
  const r = repo([pkg('apps/web', { types: 'khong-co-lenh-nay-dau', lint: 'node -e "process.exit(127)"', test: 'node -e "process.exit(3)"' })]);
  const { status, findings } = await run(r, 'full');
  assert.equal(status, 'fail');
  assert.deepEqual(findings.map((f) => /lệnh (\w+) lỗi/.exec(f.message)[1]), ['types', 'lint', 'test']);
});

test('full: chạy types, lint, format nếu khai, test, build của mọi package', async () => {
  const r = repo([pkg('apps/web', { format: 'node gia.mjs format' }), pkg('apps/api')]);
  assert.equal((await run(r, 'full')).status, 'ok');
  assert.deepEqual(ran(r.root, 'apps/web'), ['types', 'lint', 'format', 'test', 'build']);
  assert.deepEqual(ran(r.root, 'apps/api'), ['types', 'lint', 'test', 'build']);
});

test('fast: chỉ types, lint, testFast của package có tệp đổi, chưa add cũng tính', async () => {
  const r = repo([pkg('apps/web'), pkg('apps/api')]);
  write(r.root, { 'apps/web/src/a.ts': 'export const a = 1;\n' });
  assert.equal((await run(r, 'fast')).status, 'ok');
  assert.deepEqual(ran(r.root, 'apps/web'), ['types', 'lint', 'testFast']);
  assert.deepEqual(ran(r.root, 'apps/api'), []);
});

test('pre-commit đặt GIT_INDEX_FILE: lệnh của repo không được nhận biến này', async () => {
  const r = repo([pkg('apps/web')]);
  write(r.root, { 'apps/web/src/a.ts': 'export const a = 1;\n' });
  gitIn(r.root, 'add', '-A');
  process.env.GIT_INDEX_FILE = path.join(r.root, '.git', 'index');
  try { assert.equal((await run(r, 'fast')).status, 'ok'); } finally { delete process.env.GIT_INDEX_FILE; }
});

test('profile none và không có package: chưa áp dụng', async () => {
  const result = await run(repo([], {}, 'none'), 'full');
  assert.equal(result.status, 'not-applicable');
  assert.ok(result.reason);
});

test('profile none có package: chạy lệnh đã khai và nói rõ lệnh nào không khai', async () => {
  const r = repo([{ path: 'apps/web', test: COMMANDS.test }], {}, 'none');
  const result = await run(r, 'full');
  assert.equal(result.status, 'ok');
  assert.match(result.reason, /không khai types, lint, build/);
  assert.deepEqual(ran(r.root, 'apps/web'), ['test']);
});

test('package sai đường dẫn, thiếu package.json hoặc nằm ngoài repo: đỏ', async () => {
  const r = repo([pkg('apps/khong-co'), pkg('apps'), pkg('../ngoai')]);
  const { status, findings } = await run(r, 'full');
  assert.equal(status, 'fail');
  assert.match(findings[0].message, /không có thư mục này/);
  assert.match(findings[1].message, /không có package\.json/);
  assert.match(findings[2].message, /nằm ngoài repo/);
});

test('tệp nguồn mới ngoài mọi package: đỏ; ở gốc, harness, .github, .claude hay tệp cũ: không', async () => {
  const r = repo([pkg('apps/web'), pkg('apps/api')], { 'tools/cu.mjs': 'x\n' });
  write(r.root, {
    'apps/moi/src/a.tsx': 'x', 'apps/web-2/a.cjs': 'x', 'vite.config.ts': 'x', 'harness/a.mjs': 'x',
    '.github/a.js': 'x', '.claude/a.mjs': 'x', 'docs/a.md': 'x', 'tools/cu.mjs': 'sửa\n',
  });
  const { status, findings } = await run(r, 'full');
  assert.equal(status, 'fail');
  assert.deepEqual(findings.map((f) => f.file).sort(), ['apps/moi/src/a.tsx', 'apps/web-2/a.cjs']);
});

test('kịch bản trong thư mục bằng chứng đã khai không cần thuộc package; dời mã từ package vào đó thì vẫn đỏ', async () => {
  const r = repo([pkg('apps/web'), pkg('apps/api')], { 'apps/web/src/dai.ts': 'export const dai = 1;\n'.repeat(20) });
  const evidence = { dir: 'bang-chung', command: 'x', screens: ['may-tinh'] };
  write(r.root, { 'bang-chung/muon/vi-du.spec.ts': 'x', 'bang-chung-cu/a.ts': 'x' });
  fs.renameSync(path.join(r.root, 'apps/web/src/dai.ts'), path.join(r.root, 'bang-chung/dai.ts'));
  commitAll(r.root);
  const files = async (config) => (await run({ root: r.root, config }, 'fast')).findings.map((f) => f.file).sort();
  assert.deepEqual(await files({ ...r.config, evidence }), ['bang-chung-cu/a.ts', 'bang-chung/dai.ts']);
  assert.deepEqual(await files(r.config), ['bang-chung-cu/a.ts', 'bang-chung/dai.ts', 'bang-chung/muon/vi-du.spec.ts']);
});

test('dời tệp từ trong package ra ngoài cũng là thoát kiểm: đỏ', async () => {
  const r = repo([pkg('apps/web'), pkg('apps/api')], { 'apps/web/src/dai.ts': 'export const dai = 1;\n'.repeat(20) });
  fs.mkdirSync(path.join(r.root, 'lib'));
  fs.renameSync(path.join(r.root, 'apps/web/src/dai.ts'), path.join(r.root, 'lib/dai.ts'));
  commitAll(r.root);
  const { findings } = await run(r, 'fast');
  assert.deepEqual(findings.map((f) => f.file), ['lib/dai.ts']);
});

test('package ở gốc nhận phần còn lại; package con được ưu tiên', () => {
  const root = { path: '.' };
  const web = { path: './apps/web/' };
  assert.equal(packageOf('apps/web/a.ts', [root, web]), web);
  assert.equal(packageOf('src/a.ts', [web, root]), root);
  assert.equal(packageOf('src/a.ts', [web]), null);
});

test('output dài: vẫn giữ các dòng lỗi nằm ở đầu, không chỉ phần cuối', async () => {
  const noisy = `node -e "console.log('src/a.ts(3,1): error TS2322: sai kieu'); for (let i = 0; i < 60; i++) console.log('dong ' + i); process.exit(1)"`;
  const { findings: [{ message }] } = await run(repo([pkg('apps/web', { types: noisy })]), 'full');
  assert.match(message, /error TS2322: sai kieu\n {4}…\n/);
  assert.match(message, /dong 59/);
  assert.doesNotMatch(message, /dong 5\n/);
});

test('mật khẩu quá ngắn: không thay từng chữ khắp output, nhưng vẫn che trong địa chỉ', () => {
  const url = ['postgres://u', ':a', '@localhost/x'].join('');
  assert.equal(maskSecrets(`bản sai ở a.ts, nối ${url}`, url), 'bản sai ở a.ts, nối ***');
});

test('che mật khẩu kết nối trong output', () => {
  const url = ['postgres://nguoi', ':mat%40khau', '@localhost:5432/x'].join('');
  const out = maskSecrets(`nối ${url} hỏng; mat%40khau; mat@khau; mysql://a:b@may/x`, url);
  assert.doesNotMatch(out, /khau|a:b/);
  assert.match(out, /mysql:\/\/\*\*\*@may/);
});
