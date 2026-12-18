// Hook với alias của git, và với các cách bỏ qua bước kiểm khi commit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { judgeCommand } from '../core/lib/push-target.mjs';
import { runFile } from '../core/lib/run.mjs';
import { KIT, makePushRepo } from './guard-helpers.mjs';
import { gitIn, tmpDir, write } from './helpers.mjs';

const root = makePushRepo();
const judge = (command, { cwd = root, powershell = false } = {}) => judgeCommand(command, { cwd, powershell });
const mustBlock = (command, opts) => assert.ok(judge(command, opts).reason, `phải chặn: ${command}`);
const mustPass = (command, opts) => assert.equal(judge(command, opts).reason, null, `không được chặn: ${command}`);

for (const [name, value] of Object.entries({
  p: 'push',
  pf: 'push --force',
  pu: 'push origin main',
  q2: '-c push.default=current push',
  vong: 'p origin main', // alias gọi alias
  nhay: 'push origin "main"',
  a1: 'a2', a2: 'a1', // vòng lặp: git tự báo lỗi
  sh: '!git push origin main',
  ham: '!f() { git push origin "$1"; }; f',
  cat: '!git stash push -m x',
  ci: 'commit',
  cn: 'commit -n',
  cnsh: '!git commit --no-verify',
  st: 'status -sb',
  sw: 'switch',
  lg: 'log --format="%h push main"',
  push: 'status', // git bỏ qua alias trùng lệnh có sẵn
})) gitIn(root, 'config', `alias.${name}`, value);

test('alias của git: bung ra rồi mới xét', () => {
  for (const command of ['git p origin main', 'git P origin main', 'git pf', 'git pf origin feat/x', 'git pu', 'git q2 origin HEAD:main', 'git vong', 'git nhay',
    'git -c alias.q=push q origin main', 'git sh', 'git ham main', 'git status && git p origin main', 'git sw main && git p',
    'echo main | xargs git p origin', 'bash -c "git pu"', 'git push origin main']) {
    mustBlock(command);
    mustBlock(command.replace(' && ', '; '), { powershell: true });
  }
  for (const command of ['git p', 'git p -u origin feat/x', 'git q2 origin HEAD', 'git st', 'git lg', 'git cat', 'git a1', 'git khong-co-alias push main',
    'git commit -m "git p origin main"', 'git config alias.p', 'git sw main']) mustPass(command);
  assert.match(judge('git pf').reason, /"git pf" là alias của "push --force"/);
});

test('alias: đọc ở đúng kho mà lệnh sẽ chạy; thư mục chưa có thì không làm kẹt lệnh khác', () => {
  const plain = makePushRepo();
  mustPass('git pu', { cwd: plain });
  mustBlock(`cd "${root}" && git pu`, { cwd: plain });
  mustBlock(`git -C "${root}" pu`, { cwd: plain });
  mustPass('git clone u moi && cd moi && git lfs pull');
  mustPass('git lfs ls-files', { cwd: tmpDir('khong-git') });
});

const SKIP_CHECK = ['git commit -n -m x', 'git commit -an -m x', 'git commit -anm x', 'git commit -m x -n', 'git commit -m x a.txt -n',
  'git commit --no-verify -m x', 'git commit --no-verif -m x', 'git commit --no-veri -m x', 'git commit --amend --no-edit -n',
  'git -c core.hooksPath=/dev/null commit -m x', 'git -c core.hookspath= commit -m x', 'git -c "core.hooksPath=$X" commit -m x',
  'git --config-env=core.hooksPath=X commit -m x', 'git -C . commit -n -m x', '/usr/bin/git commit -n -m x', 'git add -A && git commit -nm x',
  'git ci -n -m x', 'git cn -m x', 'git cnsh -m x', 'git -c core.hooksPath=x ci -m x'];

test('commit bỏ qua bước kiểm: chặn, lời báo nói về commit', () => {
  for (const command of SKIP_CHECK) {
    mustBlock(command);
    assert.equal(judge(command).action, 'git commit', command);
    if (!command.startsWith('/')) mustBlock(command.replace(' && ', '; '), { powershell: true });
  }
  for (const command of ['git commit -m "bỏ cờ -n khỏi lệnh"', 'git commit -m "cấm --no-verify"', 'git commit -am "sửa -n và git -c core.hooksPath=x"', 'git commit -m -n',
    'git commit -mn', 'git commit --message -n', 'git commit --mess --no-verify', 'git commit -F ghi-chu-n', 'git commit -uno -m x', 'git commit -m x -- -n',
    'git commit --no-edit --amend', 'git commit --no-verbose -m x', 'git ci -m "-n"', 'git log -n 5', 'git -c core.hooksPath=x status',
    "git commit -m \"$(cat <<'EOF'\nsửa\n\ngit commit -n\n -n --no-verify\nEOF\n)\"", 'git config --get core.hooksPath']) mustPass(command);
});

test('git config đổi core.hooksPath: chặn, không phân biệt hoa thường; chỉ đọc thì qua', () => {
  for (const command of ['git config core.hooksPath .x', 'git config core.hookspath x', 'git config core.HooksPath x', 'git config CORE.HOOKSPATH x',
    'git config set core.hooksPath x', 'git config set --local core.HooksPath x', 'git config --file .git/config core.hooksPath .x',
    'git config -f .git/config core.hooksPath x', 'git config --local core.hooksPath .x && git commit -m x', 'git config core.hooksPath .x; git commit -m x',
    'git config --unset core.hooksPath', 'git config unset core.hookspath', 'git config --global --add core.hooksPath x', 'git config --replace-all core.hooksPath x',
    'git config --remove-section core', 'git -C . config core.hooksPath x']) {
    mustBlock(command);
    assert.equal(judge(command).action, 'git config', command);
    mustBlock(command, { powershell: true });
  }
  for (const command of ['git config core.hooksPath', 'git config --get core.hooksPath', 'git config get core.hooksPath', 'git config --get-all core.hookspath',
    'git config --list', 'git config core.autocrlf false', 'git config --local user.name "core.hooksPath x"', 'git config --show-origin core.hooksPath',
    'git config --file core.hooksPath user.name x']) mustPass(command);
});

test('khớp với git thật: hook chặn đúng những lệnh mà git bỏ qua pre-commit', () => {
  const repo = makePushRepo();
  write(repo, { '.git/hooks/pre-commit': '#!/bin/sh\nexit 1\n', 'loi.txt': 'x' });
  fs.chmodSync(path.join(repo, '.git/hooks/pre-commit'), 0o755);
  let skipped = 0;
  for (const args of [['-m', 'x'], ['-n', '-m', 'x'], ['-an', '-m', 'x'], ['-anm', 'x'], ['-m', '-n'], ['-mn'], ['-am', '-n'], ['-m', 'x', '-n'],
    ['--no-verify', '-m', 'x'], ['--no-verif', '-m', 'x'], ['--no-veri', '-m', 'x'], ['--no-ver', '-m', 'x'], ['--no-v', '-m', 'x'],
    ['--message', '-n'], ['--mess', '--no-verify'], ['--mess=x', '-n'], ['-uno', '-m', 'x'], ['-F', 'loi.txt', '-n'], ['-Floi.txt'], ['-C', 'HEAD', '-n'],
    ['-CHEAD'], ['--author', 'a <a@b.c>', '-nm', 'x'], ['--trailer', 'a: -n', '-m', 'x'], ['--date', 'now', '-n', '-m', 'x'], ['-qn', '-m', 'x'],
    ['-vn', '-m', 'x'], ['-sn', '-m', 'x'], ['-en', '-m', 'x'], ['--cleanup', 'strip', '-n', '-m', 'x'], ['-m', 'x', '--', '-n'], ['-nope'], ['-tn', '-m', 'x']]) {
    const r = runFile('git', ['commit', '--allow-empty', ...args], { cwd: repo, env: { ...process.env, GIT_EDITOR: 'true' } });
    const bypassed = r.code === 0; // pre-commit luôn hỏng, nên commit được nghĩa là nó đã bị bỏ qua
    if (bypassed) skipped++;
    const quoted = args.map((a) => `'${a}'`).join(' ');
    const { reason } = judge(`git commit --allow-empty ${quoted}`, { cwd: repo });
    // Lệnh git tự từ chối thì hook chặn hay không đều vô hại, nhưng bỏ qua được thì phải chặn.
    if (bypassed) assert.ok(reason, `git bỏ qua pre-commit mà hook cho qua: ${quoted}`);
    else if (/hook|^$/.test(r.stderr.trim())) assert.equal(reason, null, `git vẫn chạy pre-commit mà hook chặn: ${quoted}`);
  }
  assert.ok(skipped >= 12, `chỉ ${skipped} lệnh thật sự bỏ qua`);
});

test('hook thật: lời báo đúng việc bị chặn', () => {
  const call = (command) => runFile(process.execPath, [path.join(KIT, 'core/hooks/git-push-gate.mjs')], {
    cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: root }),
  });
  const commit = call('git commit -an -m x');
  assert.equal(commit.code, 2);
  assert.match(commit.stderr, /^ĐÃ CHẶN git commit: .*bỏ qua bước kiểm/);
  assert.doesNotMatch(commit.stderr, /git push/);
  assert.match(call('git pu').stderr, /^ĐÃ CHẶN git push: "git pu" là alias/);
  assert.deepEqual([call('git commit -m "a -n b"').code, call('git st').code], [0, 0]);
});
