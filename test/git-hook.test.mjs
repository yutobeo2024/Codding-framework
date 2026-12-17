// Git pre-commit: cài đúng chỗ git thật sự đọc, không đè hook có sẵn, gỡ ra thì trả lại nguyên trạng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { gitHookOperations, gitHookRemoval, sharedHooksDir } from '../init/git-hook.mjs';
import { runFile } from '../core/lib/run.mjs';
import { gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

// check.mjs giả: mã thoát lấy từ tệp, để thử riêng phần nối với git.
const FAKE_CHECK = `import fs from 'node:fs';
console.log('DA CHAY ' + process.argv.slice(2).join(' '));
process.exit(Number(fs.existsSync('ma.txt') ? fs.readFileSync('ma.txt', 'utf8') : 0));
`;

function apply(ops) {
  for (const op of ops) {
    if (op.action === 'delete') { fs.unlinkSync(op.path); continue; }
    fs.mkdirSync(path.dirname(op.path), { recursive: true });
    fs.writeFileSync(op.path, op.content);
    if (op.executable) fs.chmodSync(op.path, 0o755);
  }
}

const repo = () => makeRepo({ 'harness/check.mjs': FAKE_CHECK });

function commit(root, code) {
  write(root, { 'ma.txt': String(code), 'x.txt': String(Math.random()) });
  gitIn(root, 'add', '-A');
  const r = runFile('git', ['commit', '-q', '-m', 'thử'], { cwd: root });
  return { ok: r.code === 0, out: r.stdout + r.stderr };
}

/** Commit thật ba lần: kiểm đỏ thì không commit được, chưa kiểm và xanh thì được. */
function assertWorks(root) {
  const red = commit(root, 1);
  assert.ok(!red.ok, `kiểm đỏ mà vẫn commit được:\n${red.out}`);
  assert.match(red.out, /DA CHAY --fast --staged/);
  const unchecked = commit(root, 3);
  assert.ok(unchecked.ok, unchecked.out);
  assert.match(unchecked.out, /CHƯA KIỂM đủ/);
  const green = commit(root, 0);
  assert.ok(green.ok, green.out);
  assert.match(green.out, /DA CHAY --fast/);
}

function assertInstalls(root) {
  const ops = gitHookOperations(root);
  assert.ok(ops.length > 0 && ops.every((o) => path.isAbsolute(o.path)));
  apply(ops);
  assert.deepEqual(gitHookOperations(root), [], 'chạy lần hai không đổi gì thêm');
  assertWorks(root);
  return ops;
}

test('repo thường: cài, chạy thật, gỡ thì mất tệp', () => {
  const root = repo();
  gitIn(root, 'config', '--unset', 'core.hooksPath');
  const [op] = assertInstalls(root);
  assert.equal(op.action, 'create');
  assert.deepEqual(gitHookRemoval(root), [{ path: op.path, action: 'delete', content: null, executable: false }]);
  apply(gitHookRemoval(root));
  assert.deepEqual(gitHookRemoval(root), []);
  assert.ok(commit(root, 1).ok, 'gỡ rồi thì không còn kiểm');
});

test('core.hooksPath: cài vào đúng thư mục git đọc, không phải .git/hooks', () => {
  const root = repo();
  gitIn(root, 'config', 'core.hooksPath', 'cong cu/hook');
  const [op] = assertInstalls(root);
  assert.equal(op.path, path.join(root, 'cong cu', 'hook', 'pre-commit'));
});

test('core.hooksPath trỏ ra ngoài repo: là hook chung của máy, không cài, không gỡ', () => {
  const root = repo();
  const shared = tmpDir('hook-chung');
  const mine = '#!/bin/sh\necho chung\n';
  write(shared, { 'pre-commit': mine });
  gitIn(root, 'config', 'core.hooksPath', shared);
  assert.equal(path.basename(sharedHooksDir(root)), path.basename(shared));
  assert.deepEqual(gitHookOperations(root), []);
  assert.deepEqual(gitHookRemoval(root), []);
  write(root, { '.husky/pre-commit': 'npm test\n' });
  assert.deepEqual(gitHookOperations(root).map((o) => o.path), [path.join(root, '.husky', 'pre-commit')]);
  for (const own of ['.husky/_', path.join(root, '.git', 'hooks'), 'chua co/hook']) {
    gitIn(root, 'config', 'core.hooksPath', own);
    assert.equal(sharedHooksDir(root), null, own);
  }
});

test('hook có sẵn kết bằng exit 0: vẫn chạy cả hai, gỡ ra thì y nguyên', () => {
  const root = repo();
  const file = path.join(root, '.git', 'hooks', 'pre-commit');
  const mine = '#!/usr/bin/env bash\necho "HOOK CU"\nexit 0\n';
  write(root, { '.git/hooks/pre-commit': mine });
  fs.chmodSync(file, 0o755);
  const [op] = assertInstalls(root);
  assert.equal(op.action, 'update');
  assert.match(commit(root, 0).out, /DA CHAY[\s\S]*HOOK CU/);
  apply(gitHookRemoval(root));
  assert.equal(fs.readFileSync(file, 'utf8'), mine);
});

test('bản cũ của khối được thay, phần của người dùng giữ nguyên, kể cả khi tệp là CRLF', () => {
  const root = repo();
  write(root, { '.git/hooks/pre-commit': '#!/bin/sh\r\n# >>> harness >>> bản cũ\r\nexit 9\r\n# <<< harness <<<\r\necho cuoi\r\n' });
  const [op] = gitHookOperations(root);
  assert.doesNotMatch(op.content, /exit 9/);
  assert.ok(op.content.endsWith('# <<< harness <<<\necho cuoi\r\n'));
  apply([op]);
  assert.deepEqual(gitHookOperations(root), []);
});

test('hook có sẵn không phải shell: báo rõ, không ghi đè', () => {
  const root = repo();
  write(root, { '.git/hooks/pre-commit': '#!/usr/bin/env python3\nprint("x")\n' });
  assert.throws(() => gitHookOperations(root), /không phải shell script/);
});

test('husky bản 9: sửa .husky/pre-commit, không đụng .husky/_ là chỗ husky tự sinh', () => {
  const root = repo();
  // Đúng cách husky 9 nối: .husky/_/pre-commit gọi "h", "h" chạy tệp cùng tên ở .husky bằng sh -e.
  write(root, {
    '.husky/_/h': '#!/usr/bin/env sh\nn=$(basename "$0")\ns=$(dirname "$(dirname "$0")")/$n\n[ ! -f "$s" ] && exit 0\nsh -e "$s" "$@"\n',
    '.husky/_/pre-commit': '#!/usr/bin/env sh\n. "$(dirname "$0")/h"\n',
    '.husky/_/.gitignore': '*',
    '.husky/pre-commit': 'echo "HUSKY CU"\n',
  });
  fs.chmodSync(path.join(root, '.husky/_/pre-commit'), 0o755);
  gitIn(root, 'config', 'core.hooksPath', '.husky/_');
  const ops = assertInstalls(root);
  assert.deepEqual(ops.map((o) => o.path), [path.join(root, '.husky', 'pre-commit')]);
  assert.match(commit(root, 0).out, /HUSKY CU/);
  apply(gitHookRemoval(root));
  assert.equal(fs.readFileSync(ops[0].path, 'utf8'), 'echo "HUSKY CU"\n');
});

test('có .husky nhưng husky chưa kích hoạt: cài cả hai chỗ, để npm install xong vẫn còn kiểm', () => {
  const root = repo();
  write(root, { '.husky/pre-commit': 'echo x\n' });
  const paths = gitHookOperations(root).map((o) => path.relative(root, o.path).replace(/\\/g, '/'));
  assert.deepEqual(paths, ['.git/hooks/pre-commit', '.husky/pre-commit']);
});

test('worktree: cài từ worktree thì commit trong worktree và ở bản chính đều được kiểm', () => {
  const root = repo();
  gitIn(root, 'config', '--unset', 'core.hooksPath');
  const tree = path.join(tmpDir('wt'), 'cây phụ');
  gitIn(root, 'worktree', 'add', '-q', '-b', 'feat/x', tree);
  assertInstalls(tree);
  assertWorks(root);
});

test('nhánh chưa có bộ khung: cho commit và nói rõ là không kiểm; có harness.json mà mất check.mjs thì chặn', () => {
  const root = repo();
  apply(gitHookOperations(root));
  gitIn(root, 'rm', '-q', '-r', 'harness');
  const missing = runFile('git', ['commit', '-q', '-m', 'thử'], { cwd: root });
  assert.notEqual(missing.code, 0, 'mất máy kiểm mà vẫn commit được');
  gitIn(root, 'rm', '-q', 'harness.json');
  const none = runFile('git', ['commit', '-q', '-m', 'thử'], { cwd: root });
  assert.equal(none.code, 0, none.stderr);
  assert.match(none.stderr, /chưa có bộ khung nên không kiểm/);
});

test('không phải kho git: báo lỗi', () => {
  assert.throws(() => gitHookOperations(tmpDir('khong-git')), /không phải kho git/);
});
