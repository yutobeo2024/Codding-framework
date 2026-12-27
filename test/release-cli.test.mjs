// Cửa vào của sao lưu và phần cài đặt: tham số, chỗ chỉ chủ dự án chạy được, luật quyền, mục ra mắt, lời nhắc của init.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { matchGlob } from '../core/lib/glob.mjs';
import { runFile } from '../core/lib/run.mjs';
import { checkoutMain, parseArgs } from '../core/release.mjs';
import { runInit } from '../init/init.mjs';
import { gitIn, makeRepo, tmpDir, write } from './helpers.mjs';
import { fakeKit, packageJson, target } from './init-helpers.mjs';
import { launch, OWN, repo, words } from './launch-helpers.mjs';

const RELEASE = fileURLToPath(new URL('../core/release.mjs', import.meta.url));
const run = (root, ...args) => { const r = runFile(process.execPath, [RELEASE, ...args, '--root', root]); return { code: r.code, text: r.stdout + r.stderr }; };

test('tham số: tên việc phải đứng đầu, tham số lạ hay thiếu giá trị thì dừng mà không in lại giá trị', () => {
  assert.equal(parseArgs(['backup', '--machine', 'may.json']).task, 'backup');
  for (const [bad, want] of [[['--machine', 'x', 'restore'], /tham số đầu tiên/], [['bakup'], /tham số đầu tiên/], [['backup'], /--machine/], [['backup', '--machine'], /thiếu giá trị/], [['backup', '--mat-khau', 'gia-123'], /tham số lạ/]]) {
    assert.throws(() => parseArgs(bad), (e) => want.test(e.message) && !e.message.includes('gia-123'));
  }
});

test('repo không khai release.backup, tệp máy sai, tệp trạng thái mất: thoát 1 kèm lý do', () => {
  const plain = makeRepo();
  const file = path.join(tmpDir('may'), 'canh.json');
  write(path.dirname(file), { 'canh.json': { project: 'cua-hang', status: 'khong-co.json' }, 'sai.json': { project: 'cua-hang' } });
  const none = run(plain, 'watch', '--machine', file);
  assert.equal(none.code, 1);
  assert.match(none.text, /chưa khai release\.backup/);
  const root = makeRepo({}, { release: { backup: {} } });
  assert.match(run(root, 'watch', '--machine', path.join(path.dirname(file), 'sai.json')).text, /status: thiếu/);
  const lost = run(root, 'watch', '--machine', file);
  assert.equal(lost.code, 1);
  assert.match(lost.text, /BÁO ĐỘNG[\s\S]*không đọc được tệp trạng thái/);
});

test('restore: không ở cửa sổ thật thì từ chối trước khi đọc bất cứ thứ gì', () => {
  const r = run(makeRepo({}, { release: { backup: {} } }), 'restore', '--machine', 'khong-co.json');
  assert.equal(r.code, 1);
  assert.match(r.text, /chỉ chủ dự án chạy, ở một cửa sổ lệnh thật/);
  assert.match(run(makeRepo(), 'restore', '--from', 'abc', '--machine', 'khong-co.json').text, /cửa sổ lệnh thật/);
});

test('restore chạy code của origin/<nhánh chính>, không phải bản đang sửa trong cây làm việc', () => {
  const root = makeRepo({ 'harness/release.mjs': '// đã duyệt\n', 'harness/lib/a.mjs': '// đã duyệt\n', 'src/a.ts': 'x\n' });
  const remote = tmpDir('xa');
  gitIn(remote, 'init', '-q', '--bare');
  gitIn(root, 'remote', 'add', 'origin', remote);
  gitIn(root, 'push', '-q', 'origin', 'main');
  write(root, { 'harness/release.mjs': '// agent sửa\n', 'harness.json': '{}' });
  gitIn(root, 'add', '-A');
  const dir = tmpDir('sach');
  const { sha, fetched } = checkoutMain(root, 'main', dir);
  assert.deepEqual([sha, fetched], [gitIn(root, 'rev-parse', 'origin/main'), true]);
  assert.equal(fs.readFileSync(path.join(dir, 'harness', 'release.mjs'), 'utf8').trim(), '// đã duyệt');
  assert.ok(fs.existsSync(path.join(dir, 'harness', 'lib', 'a.mjs')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'harness.json'), 'utf8')).version, '1.0.0');
  assert.ok(!fs.existsSync(path.join(dir, 'src')));
  assert.match(gitIn(root, 'diff', '--cached', '--name-only'), /harness\/release\.mjs/, 'chỉ mục của repo còn nguyên');
  assert.throws(() => checkoutMain(makeRepo(), 'main', tmpDir('sach')), /không có origin\/main/);
});

test('luật quyền: chặn restore ở cả hai shell, không chặn restore-drill', () => {
  const { deny } = JSON.parse(fs.readFileSync(new URL('../core/hooks/permissions.json', import.meta.url), 'utf8'));
  for (const tool of ['Bash', 'PowerShell']) {
    const rules = deny.filter((r) => r.startsWith(`${tool}(node `)).map((r) => new RegExp(`^${r.slice(tool.length + 1, -1).replace(/[.]/g, '\\.').replaceAll('*', '.*')}$`));
    const blocked = (command) => rules.some((r) => r.test(command));
    for (const c of ['node harness/release.mjs restore', 'node harness/release.mjs restore --machine x', 'node D:/a/harness/release.mjs restore --backup 1']) assert.ok(blocked(c), c);
    for (const c of ['node harness/release.mjs restore-drill --machine x', 'node harness/release.mjs backup --machine x']) assert.ok(!blocked(c), c);
  }
  assert.ok(matchGlob('harness/release.mjs', 'harness/**'));
});

test('ra mắt: có khai release.backup mới đòi mục cất khóa sao lưu; không khai thì kết quả như cũ', async () => {
  const plain = await launch(repo({ 'ra-mat.md': words() }));
  assert.deepEqual(plain.items.filter((i) => i.part === 'own').map((i) => i.id), OWN);
  const declared = { release: { backup: {} } };
  const open = await launch(repo({ 'ra-mat.md': words() }, declared));
  assert.equal(open.of['khoa-sao-luu'].state, 'missing');
  assert.match(open.of['khoa-sao-luu'].reasons.join(), /\| khoa-sao-luu \|/);
  assert.match(open.of['khoa-sao-luu'].title, /khóa sao lưu/);
  const row = words().replace('| nut-dung |', '| khoa-sao-luu | cất khóa | 2026-12-20 |\n| nut-dung |');
  const done = await launch(repo({ 'ra-mat.md': row }, declared));
  assert.equal(done.of['khoa-sao-luu'].state, 'ok');
  assert.match((await launch(repo({ 'ra-mat.md': row }))).text, /"khoa-sao-luu" không có thật/);
});

test('init: khai release.backup thì .gitignore có chỗ restore đổ tệp khách ra; không khai thì như cũ', async () => {
  const kit = fakeKit();
  const ignored = async (release) => {
    const root = target({ 'package.json': packageJson({}), 'tsconfig.json': '{}', 'src/a.ts': 'x\n' });
    await runInit({ root, sourceDir: kit, apply: true });
    const file = path.join(root, 'harness.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...(release ? { release } : {}) }));
    await runInit({ root, sourceDir: kit, apply: true });
    return fs.existsSync(path.join(root, '.gitignore')) ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8') : '';
  };
  assert.match(await ignored({ backup: {} }), /^khoi-phuc-\*\/$/m);
  assert.doesNotMatch(await ignored(null), /khoi-phuc/);
});

test('init: repo có Postgres mà chưa khai thì nhắc và nêu điều phải hỏi chủ dự án; không có Postgres hay đã khai thì im', async () => {
  const kit = fakeKit();
  const notes = async (extra, files = {}) => (await runInit({ root: target({ 'package.json': packageJson(extra), 'tsconfig.json': '{}', 'src/a.ts': 'x\n', ...files }), sourceDir: kit })).text;
  const text = await notes({ dependencies: { pg: '^8.0.0' } });
  assert.match(text, /Sao lưu[^\n]*"release": \{ "backup": /);
  assert.match(text, /mất tối đa bao nhiêu dữ liệu/);
  assert.doesNotMatch(await notes({}), /Sao lưu:/);
  const config = { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], release: { backup: {} } };
  assert.doesNotMatch(await notes({ dependencies: { pg: '^8.0.0' } }, { 'harness.json': config }), /Sao lưu: repo/);
  assert.ok(!text.includes('"release": null'), 'harness.json dựng sẵn không có thêm trường');
});
