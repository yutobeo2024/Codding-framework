// init không bao giờ làm mất phần của người dùng: CI trùng tên hay đã sửa, tệp harness/ đã sửa, tệp không phải UTF-8.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runFile } from '../core/lib/run.mjs';
import { runInit } from '../init/init.mjs';
import { digest } from '../init/ownership.mjs';
import { commitAll, write } from './helpers.mjs';
import { fakeKit, packageJson, snapshot, target } from './init-helpers.mjs';

const TS = { 'package.json': packageJson(), 'tsconfig.json': '{}' };
const CHECK = '.github/workflows/harness-check.yml';
const GUARD = '.github/workflows/harness-guard.yml';
const RECORD = 'harness/installed.json';
const install = (root, sourceDir, more = {}) => runInit({ root, sourceDir, apply: true, ...more });
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
/** init dừng, nêu tên tệp, và không đổi gì. */
async function stops(root, kit, pattern, more) {
  const before = snapshot(root);
  const { text, exitCode } = await install(root, kit, more);
  assert.equal(exitCode, 1, text);
  assert.match(text, pattern);
  assert.deepEqual(snapshot(root), before);
  return text;
}
/** Biến bản ghi thành kiểu cũ, chưa có mã băm. */
function forgetHashes(root) {
  const { hashes, workflows, ...old } = JSON.parse(read(root, RECORD));
  assert.ok(hashes.length && workflows.length);
  write(root, { [RECORD]: old });
}

test('lần cài đầu mà repo có CI riêng trùng tên: dừng, nêu tên tệp', async () => {
  const root = target({ ...TS, [CHECK]: 'name: của tôi\non: push\n' });
  await stops(root, fakeKit(), /PHẢI XỬ LÝ TRƯỚC[\s\S]*harness-check\.yml[\s\S]*Lưu ý/);
});

test('đã cài rồi tự sửa CI: nâng cấp giữ nguyên tệp đó, nêu ở việc làm tay, tệp chưa sửa vẫn được cập nhật', async () => {
  const root = target(TS);
  const kit = fakeKit();
  const first = await install(root, kit);
  assert.doesNotMatch(first.text, /CI có sẵn, giữ nguyên: .*harness-check/);
  const mine = `${read(root, CHECK)}# ảnh Postgres của tôi\n`;
  write(root, { [CHECK]: mine });
  assert.match((await install(root, kit)).text, /harness-check\.yml/);
  assert.equal(read(root, CHECK), mine);
  write(kit, { 'templates/workflows/harness-check.yml': 'on:\n  push:\n    branches: [main]\n# bản mới\n', 'templates/workflows/harness-guard.yml': 'on: pull_request_target\n# bản mới\n' });
  for (let i = 0; i < 2; i += 1) {
    const { text, exitCode } = await install(root, kit);
    assert.equal(exitCode, 0);
    assert.match(text, /Việc bạn cần làm tay:[\s\S]*harness-check\.yml: bạn đã sửa/);
    assert.doesNotMatch(text, /CI có sẵn, giữ nguyên: .*harness-/);
    assert.equal(read(root, CHECK), mine);
    assert.match(read(root, GUARD), /bản mới/);
  }
  const { text } = await install(root, kit, { remove: true });
  assert.equal(read(root, CHECK), mine, 'gỡ ra cũng giữ');
  assert.match(text, /Lưu ý:[\s\S]*harness-check\.yml/);
  assert.ok(!fs.existsSync(path.join(root, GUARD)));
});

test('nâng cấp bình thường: CI chưa ai sửa được thay, kể cả khi git đổi kiểu xuống dòng hay đổi nhánh chính', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  write(root, { [CHECK]: read(root, CHECK).replaceAll('\n', '\r\n') });
  write(kit, { 'templates/workflows/harness-check.yml': 'on:\n  push:\n    branches: [main]\n# bản mới\n' });
  await install(root, kit);
  assert.match(read(root, CHECK), /bản mới/);
  write(root, { 'harness.json': { ...JSON.parse(read(root, 'harness.json')), mainBranches: ['phat-hanh'] } });
  await install(root, kit);
  assert.match(read(root, CHECK), /branches: \[phat-hanh\]/);
});

test('bản cài từ trước khi có mã băm: nhận ra workflow đã phát hành; khác đi thì không đoán, dừng', async () => {
  const kit = fakeKit();
  const old = (ref) => runFile('git', ['show', `${ref}:templates/workflows/harness-check.yml`], { cwd: path.join(import.meta.dirname, '..') }).stdout;
  for (const ref of ['69d45c2', 'f28d94f', '571f1f3']) {
    if (!old(ref)) continue; // bản tải nông trên CI không có commit cũ
    const root = target(TS);
    await install(root, kit);
    forgetHashes(root);
    write(root, { [CHECK]: old(ref).replace('branches: [main]', 'branches: [phat-hanh]'), 'harness.json': { ...JSON.parse(read(root, 'harness.json')), mainBranches: ['phat-hanh'] } });
    fs.unlinkSync(path.join(root, GUARD));
    commitAll(root);
    assert.equal((await install(root, kit)).exitCode, 0, ref);
    assert.ok(read(root, CHECK).length < 100, ref);
    write(root, { [CHECK]: `${old(ref)}# sửa\n` });
    forgetHashes(root);
    await stops(root, kit, /harness-check\.yml/);
  }
});

test('tệp trong harness/ đã bị sửa: dừng và nêu tên; bản cũ chưa có mã thì chỉ dừng khi phần sửa chưa vào git', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  commitAll(root);
  write(root, { 'harness/check.mjs': '// check giả\n// của tôi\n' });
  await stops(root, kit, /PHẢI XỬ LÝ TRƯỚC[\s\S]*harness\/check\.mjs[\s\S]*Lưu ý/);
  forgetHashes(root);
  await stops(root, kit, /harness\/check\.mjs/);
  commitAll(root);
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 0);
  assert.match(text, /harness\/check\.mjs.*git diff/);
});

test('bản cũ chưa có mã, chưa commit hay đang bị .gitignore: không nói là đã bị sửa; làm đúng lời in thì hết kẹt', async () => {
  for (const ignored of [false, true]) {
    const root = target(ignored ? { ...TS, '.gitignore': 'harness/\n' } : TS);
    const kit = fakeKit();
    await install(root, kit);
    forgetHashes(root);
    write(kit, { 'core/check.mjs': '// check bản mới\n' });
    const text = await stops(root, kit, /harness\/check\.mjs[^\n]*chưa biết có ai sửa/);
    assert.doesNotMatch(text, /đã bị sửa so với/);
    assert.match(text, /git add -f harness[\s\S]*git commit/);
    assert.equal(runFile('git', ['add', '-f', 'harness'], { cwd: root }).code, 0);
    assert.equal(runFile('git', ['commit', '-q', '--no-verify', '-m', 'lưu'], { cwd: root }).code, 0);
    assert.equal((await install(root, kit)).exitCode, 0, `bị bỏ qua: ${ignored}`);
    assert.equal(read(root, 'harness/check.mjs'), '// check bản mới\n');
  }
});

test('tệp đã bị sửa thật: làm đúng lời in thì hết kẹt; nhắc loại harness/ khỏi Prettier', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  write(root, { 'harness/check.mjs': '// của tôi\n' });
  const text = await stops(root, kit, /harness\/check\.mjs[^\n]*đã bị sửa[^\n]*xóa/);
  assert.match(text, /\.prettierignore/);
  fs.unlinkSync(path.join(root, 'harness/check.mjs'));
  assert.equal((await install(root, kit)).exitCode, 0);
});

test('gỡ ra khi bản cũ chưa có mã và chưa commit: nói chưa biết, không nói bạn đã sửa', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  forgetHashes(root);
  write(kit, { 'core/check.mjs': '// check bản mới\n' });
  const { text } = await install(root, kit, { remove: true });
  assert.ok(fs.existsSync(path.join(root, 'harness/check.mjs')));
  assert.match(text, /chưa biết có ai sửa[^\n]*harness\/check\.mjs/);
  assert.doesNotMatch(text, /mà bạn đã sửa/);
});

test('gỡ ra: tệp harness/ đã sửa thì giữ và nêu tên', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  write(root, { 'harness/check.mjs': '// của tôi\n' });
  const { text } = await install(root, kit, { remove: true });
  assert.equal(read(root, 'harness/check.mjs'), '// của tôi\n');
  assert.match(text, /harness\/check\.mjs/);
  assert.ok(!fs.existsSync(path.join(root, 'harness/lib/run.mjs')));
});

test('harness/ riêng của người dùng đang bị .gitignore: vẫn nhận ra và dừng; bản mới trùng tên tệp của người dùng cũng dừng', async () => {
  const root = target({ ...TS, '.gitignore': 'harness/\n', 'harness/check.mjs': 'của tôi\n' });
  await stops(root, fakeKit(), /harness\/ không phải của bộ khung/);
  const later = target(TS);
  const kit = fakeKit();
  await install(later, kit);
  write(later, { 'harness/moi.mjs': 'của tôi\n' });
  write(kit, { 'core/moi.mjs': '// của bộ khung\n' });
  await stops(later, kit, /harness\/moi\.mjs/);
});

test('tệp không phải UTF-8 mà phải ghi thêm: dừng, nêu tên, giữ nguyên từng byte; không phải sửa thì không đòi gì', async () => {
  const ansi = Buffer.concat([Buffer.from('# Ghi ch'), Buffer.from([0xfa]), Buffer.from('\n')]);
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('.env\n', 'utf16le')]);
  for (const [file, bytes] of [['CLAUDE.md', ansi], ['.husky/pre-commit', ansi], ['.gitignore', utf16], ['CLAUDE.md', Buffer.from('.env\n', 'utf16le')]]) {
    // Có bằng chứng thì init mới phải ghi .gitignore.
    const root = target(file === '.gitignore' ? { ...TS, 'package.json': packageJson({ dependencies: { hono: '1', react: '1', vite: '1' } }), 'tsconfig.json': { compilerOptions: { strict: true } } } : TS);
    write(root, { [file]: '' });
    fs.writeFileSync(path.join(root, file), bytes);
    const { exitCode, text } = await install(root, fakeKit());
    assert.equal(exitCode, 1, `${file}: ${text}`);
    assert.ok(text.includes(file) && /UTF-8/.test(text), text);
    assert.ok(fs.readFileSync(path.join(root, file)).equals(bytes), file);
    assert.ok(!fs.existsSync(path.join(root, 'harness.json')), 'chưa ghi gì');
  }
  const root = target({ ...TS, 'ghi-chu.txt': '' });
  fs.writeFileSync(path.join(root, 'ghi-chu.txt'), ansi);
  assert.equal((await install(root, fakeKit())).exitCode, 0);
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), Buffer.concat([fs.readFileSync(path.join(root, 'CLAUDE.md')), ansi]));
  assert.match((await install(root, fakeKit(), { remove: true })).text, /CLAUDE\.md.*UTF-8/);
  assert.ok(fs.existsSync(path.join(root, 'harness.json')), 'gỡ cũng chưa làm gì');
});

test('installed.json có mã băm mà gitleaks không nhầm là khóa', async () => {
  const root = target(TS);
  await install(root, fakeKit({ realCore: true }));
  const record = JSON.parse(read(root, RECORD));
  assert.equal(record.hashes.length, record.files.length);
  assert.equal(record.hashes[0], digest(read(root, record.files[0])));
  const r = runFile('gitleaks', ['dir', path.join(root, RECORD), '--no-banner', '--exit-code', '10']);
  assert.equal(r.code, 0, r.stdout + r.stderr);
});
