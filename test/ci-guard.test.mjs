// tep-canh-gac: PR đổi tệp canh gác thì đỏ. GitHub API được giả; phần GitHub thật chưa thử.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { checkPullRequest, guardFindings } from '../core/ci/guard-check.mjs';
import { runFile } from '../core/lib/run.mjs';
import { KIT } from './guard-helpers.mjs';
import { tmpDir, write } from './helpers.mjs';

const none = async () => null;
const find = (files, readBase = none, readHead = none) => guardFindings({
  files: files.map((f) => (typeof f === 'string' ? { filename: f } : f)), readBase, readHead,
});
const pkg = (scripts, more = {}) => async () => JSON.stringify({ name: 'x', scripts, ...more });

test('đỏ: check.mjs, harness.json, workflow, tsconfig, cấu hình lint, test, husky, gỡ chính tep-canh-gac', async () => {
  for (const file of ['harness/check.mjs', 'harness/rules/max-lines.mjs', 'harness.json', '.github/workflows/harness-check.yml',
    '.github/workflows/harness-guard.yml', '.claude/settings.json', '.husky/pre-commit', '.npmrc', 'apps/web/.npmrc', '.gitattributes',
    'tsconfig.json', 'apps/web/tsconfig.build.json', 'eslint.config.js', 'vitest.config.ts']) {
    assert.equal((await find([file])).length, 1, file);
    assert.equal((await find([{ filename: file, status: 'removed' }])).length, 1, `xóa ${file}`);
  }
});

test('xanh: code thường, tài liệu, và package.json không đổi scripts', async () => {
  assert.deepEqual(await find(['src/app.ts', 'docs/harness.md', 'README.md']), []);
  assert.deepEqual(await find(['package.json'], pkg({ test: 'vitest' }), pkg({ test: 'vitest' }, { dependencies: { zod: '4' } })), []);
});

test('đỏ: đổi tên để đưa tệp canh gác ra khỏi chỗ cũ, hoặc đưa tệp thường vào', async () => {
  assert.deepEqual(await find([{ filename: 'cu.mjs', previous_filename: 'harness/check.mjs', status: 'renamed' }]), ['harness/check.mjs → cu.mjs']);
  assert.equal((await find([{ filename: '.github/workflows/x.yml', previous_filename: 'x.yml' }])).length, 1);
});

test('package.json: so riêng scripts, gồm thêm, bớt, sửa, package con và bản hỏng', async () => {
  assert.deepEqual(await find(['apps/a/package.json'], pkg({ test: 'vitest', lint: 'eslint' }), pkg({ test: 'echo ok', build: 'x' })),
    ['apps/a/package.json, mục scripts: test, lint, build']);
  assert.deepEqual(await find(['package.json'], none, pkg({ postinstall: 'node x' })), ['package.json, mục scripts: postinstall']);
  assert.deepEqual(await find(['package.json'], none, pkg(undefined)), []);
  assert.deepEqual(await find(['package.json'], pkg({}), async () => '{ hỏng'), ['package.json: không đọc được nội dung']);
  assert.equal((await find([{ filename: 'p.json', previous_filename: 'package.json' }], pkg({ test: 'vitest' }))).length, 1);
});

test('package.json: tráo nguồn gói, ép phiên bản, cấu hình công cụ đều hiện ra; thư viện thường thì không', async () => {
  const base = { devDependencies: { vitest: '^5.0.0' } };
  const diff = (more) => find(['package.json'], pkg({}, base), pkg({}, { ...base, ...more }));
  for (const spec of ['npm:goi-rong@1', 'file:./gia', 'nguoi/kho', 'git+https://example.invalid/x.git', 'https://example.invalid/x.tgz']) {
    assert.deepEqual(await diff({ devDependencies: { vitest: spec } }), ['package.json, mục nguồn gói: vitest'], spec);
  }
  assert.deepEqual(await diff({ pnpm: { overrides: { vitest: '1' } }, eslintIgnore: ['src'] }), ['package.json, mục pnpm: overrides', 'package.json, mục eslintIgnore']);
  assert.deepEqual(await diff({ devDependencies: { vitest: '^5.1.0' }, dependencies: { '@app/ui': 'workspace:*', react: 'catalog:', zod: '>=4 <5 || 6.x' } }), []);
});

test('tên tệp do PR đặt không chen được lệnh vào log của GitHub Actions', async () => {
  const [line] = await find(['harness/x\n::set-output name=a::b ##[group]']);
  assert.equal(line, 'harness/x?::set-output name=a::b ##(group]');
});

const event = (changed) => ({
  repository: { full_name: 'a/b' },
  pull_request: { number: 7, changed_files: changed, base: { sha: 'BASE' }, head: { sha: 'HEAD' } },
});

/** GitHub giả: files chia trang 100, package.json khác nhau giữa điểm rẽ và đầu PR. */
function fakeGithub(files, calls = []) {
  return async (url) => {
    calls.push(url);
    const page = /\/pulls\/7\/files\?per_page=100&page=(\d+)$/.exec(url);
    if (page) return JSON.stringify(files.slice((page[1] - 1) * 100, page[1] * 100));
    if (url.includes('/compare/BASE...HEAD')) return JSON.stringify({ merge_base_commit: { sha: 'RE' } });
    if (url.endsWith('/contents/apps/m%E1%BB%9Bi/package.json?ref=RE')) return '{"scripts":{"test":"vitest"}}';
    if (url.endsWith('/contents/apps/m%E1%BB%9Bi/package.json?ref=HEAD')) return '{"scripts":{"test":"true"}}';
    return null;
  };
}

test('đọc đủ mọi trang, so scripts với điểm rẽ', async () => {
  const files = [...Array(130).keys()].map((i) => ({ filename: `src/${i}.ts` }));
  files.push({ filename: 'apps/mới/package.json' }, { filename: 'harness.json' });
  const calls = [];
  const found = await checkPullRequest({ event: event(132), apiUrl: 'https://api.test', request: fakeGithub(files, calls) });
  assert.deepEqual(found, ['apps/mới/package.json, mục scripts: test', 'harness.json']);
  assert.ok(calls.every((u) => u.startsWith('https://api.test/repos/a/b/')));
});

test('GitHub không cho xem đủ tệp, hoặc không trả lời: báo lỗi chứ không xanh', async () => {
  await assert.rejects(checkPullRequest({ event: event(5000), apiUrl: 'x', request: fakeGithub([{ filename: 'a' }]) }), /1 trên 5000 tệp/);
  await assert.rejects(checkPullRequest({ event: event(1), apiUrl: 'x', request: none }), /không thấy PR/);
});

test('chạy như workflow: thiếu token hoặc không gọi được API thì đỏ, không in token', () => {
  const dir = tmpDir('su-kien');
  write(dir, { 'event.json': event(1) });
  const run = (env) => runFile(process.execPath, [path.join(KIT, 'core/ci/guard-check.mjs')], { cwd: dir, env: { ...process.env, GITHUB_TOKEN: '', ...env } });
  const missing = run({});
  assert.equal(missing.code, 1);
  assert.match(missing.stdout, /thiếu GITHUB_TOKEN/);
  const offline = run({ GITHUB_TOKEN: 'gia-tri-gia', GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_API_URL: 'http://127.0.0.1:9' });
  assert.equal(offline.code, 1);
  assert.match(offline.stdout, /::error::Không kiểm được tệp canh gác/);
  assert.ok(!(offline.stdout + offline.stderr).includes('gia-tri-gia'));
});
