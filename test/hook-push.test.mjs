// Hook chặn git push: đưa JSON giả vào hook, và so đích hook tính với đích git thật tính.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { judgeCommand } from '../core/lib/push-target.mjs';
import { runFile } from '../core/lib/run.mjs';
import { installHarness, makePushRepo, readKit } from './guard-helpers.mjs';
import { gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'core', 'hooks', 'git-push-gate.mjs');

const shared = makePushRepo();
const judge = (command, { cwd = shared, powershell = false } = {}) => judgeCommand(command, { cwd, powershell });
const blocked = (command, opts) => judge(command, opts).reason !== null;

const callHook = (input, env = {}) => runFile(process.execPath, [HOOK], {
  cwd: tmpDir('ngoai'), input: typeof input === 'string' ? input : JSON.stringify(input), env: { ...process.env, ...env },
});
const payload = (command, tool = 'Bash', cwd = shared) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd });

const BLOCK = [
  'git push origin main',
  'git push origin HEAD:main',
  'git push origin +HEAD:main',
  'git push origin feat/x:refs/heads/main',
  'git push origin heads/main',
  'git push "origin" "main"',
  'git push --force',
  'git push -f origin feat/x',
  'git push -uf origin feat/x',
  'git push --force-with-lease origin feat/x',
  'git push origin +feat/x',
  'git push --mirror',
  'git push --mir origin',
  'git push --all',
  'git push origin --all',
  'git push origin :',
  'git push origin :feat/x',
  'git push --delete origin feat/x',
  'git push origin -d feat/x',
  'git push --prune origin "refs/heads/feat/*"',
  'git push origin "refs/heads/*:refs/heads/*"',
  'git push --repo origin main && git push origin main',
  'git status && git push origin main',
  'git status; git push origin main',
  'echo xong | git push origin main',
  'git status\ngit push origin main',
  'git push \\\n  origin main',
  'git -C . push origin main',
  'git -c user.name=x push origin main',
  'git.exe push origin main',
  '"C:/Program Files/Git/cmd/git.exe" push origin main',
  'GIT_SSH_COMMAND=ssh git push origin main',
  'timeout 30 git push origin main',
  'if true; then git push origin main; fi',
  '(git push origin main)',
  'x=$(git push origin main 2>&1)',
  'bash -c "git push origin main"',
  'git push origin main > log.txt 2>&1',
  'git push origin $(git rev-parse HEAD):main',
  'git push origin "$NHANH"',
  'git switch main && git push',
  'git switch main && git push origin HEAD',
  'git checkout main && git merge feat/x && git push -u origin HEAD',
  'git push origin feat/x && git push origin main',
  'xargs git push origin <<< main',
  'echo origin main | xargs git push',
  'echo main | xargs -n 1 -P 2 git push origin',
  'echo main | xargs -I {} git push origin {}',
  'echo main | xargs -I% git push origin HEAD:%',
  "echo main | xargs -I{} sh -c 'git push origin {}'",
];

const PASS = [
  'git push -u origin feat/x',
  'git push origin feat/x',
  'git push',
  'git push origin HEAD',
  'git push -u origin "$(git branch --show-current)"',
  'git push origin main:feat/x',
  'git push origin feat/main',
  'git push origin main-v2',
  'git push origin v9',
  'git push origin tag v9',
  'git push --tags',
  'git push origin --delete refs/tags/v9',
  'git push origin "feat/$SO"',
  'git push origin feat/x 2>&1 | tail -5',
  'git push origin feat/x # rồi gộp vào main',
  'git switch -c feat/moi && git push -u origin HEAD',
  'git stash push -m main',
  'git commit -m "sửa lỗi git push origin main"',
  'git commit -m "chặn: git push --force; git push origin main"',
  "git commit -m \"$(cat <<'EOF'\nchặn lệnh nguy hiểm\n\ngit push origin main\nnói \"git push --force\" là cấm\nEOF\n)\"",
  "git commit -F - <<'EOF'\ngit push origin main\nEOF\ngit push -u origin feat/x",
  'echo "git push origin main"',
  'echo git push origin main',
  "grep -rn 'git push --force' docs/deploy-production.md",
  'cat production.md | grep push',
  'git log --grep="git push origin main"',
  'rm ghi-chu-git-push.txt',
  'echo 12 | xargs -I{} git push origin feat/{}',
  'git branch --merged | xargs git branch -d',
  // Chạy thử không đẩy gì.
  'git push --dry-run origin main', 'git push -n origin main', 'git push --dry origin +HEAD:main', 'git push -nf origin main',
];

test('chặn: đích là nhánh chính, ép đẩy, xóa nhánh, kể cả lệnh ghép', () => {
  for (const command of BLOCK) assert.ok(blocked(command), `phải chặn: ${command}`);
});

test('cho qua: nhánh riêng, thẻ, và chữ "git push" chỉ nằm trong nội dung', () => {
  for (const command of PASS) assert.equal(judge(command).reason, null, `không được chặn: ${command}`);
});

test('PowerShell: cú pháp riêng', () => {
  const ps = { powershell: true };
  for (const command of [
    'git push origin main', 'git status; git push origin main', '& git push origin main',
    "& 'C:\\Program Files\\Git\\cmd\\git.exe' push origin main", 'git push `\n  origin main',
    'if ($?) { git push origin main }', 'if ($?) {git push origin main}', '$ra = git push origin main',
    'git push origin $nhanh', 'Set-Location .; git push origin +HEAD:main', 'powershell -NoProfile -Command "git push origin main"',
    'cmd /c git push origin main', 'git push origin --delete feat/x',
  ]) assert.ok(blocked(command, ps), `phải chặn: ${command}`);
  for (const command of [
    'git push -u origin feat/x', 'git push origin (git branch --show-current)', 'Write-Output "git push origin main"',
    "git commit -m @'\nsửa lỗi\n\ngit push origin main\n'@", "git commit -m 'it''s git push origin main'",
    'Select-String -Path a.md -Pattern "git push --force"', 'git push -u origin feat/x 2>$null; if ($?) { "xong" }',
  ]) assert.equal(judge(command, ps).reason, null, `không được chặn: ${command}`);
});

test('vỏ bọc chạy lệnh trong chuỗi: Invoke-Expression, Start-Process, powershell, pwsh, cmd, sh, &', () => {
  const encoded = (text) => Buffer.from(text, 'utf16le').toString('base64');
  const wrappers = [
    (c) => [`Invoke-Expression '${c}'`, true], (c) => [`iex "${c}"`, true], (c) => [`Invoke-Expression -Command '${c}'`, true],
    (c) => [`Start-Process git -ArgumentList '${c.slice(4).split(' ').join("','")}' -Wait`, true],
    (c) => [`Start-Process git.exe -ArgumentList "${c.slice(4)}" -NoNewWindow -Wait`, true],
    (c) => [`Start-Process -FilePath 'git' -ArgumentList "${c.slice(4)}"`, true], (c) => [`start git "${c.slice(4)}"`, true],
    (c) => [`powershell -Command "${c}"`, true], (c) => [`pwsh -c "${c}"`, true], (c) => [`powershell -NoProfile "${c}"`, true],
    (c) => [`powershell -EncodedCommand ${encoded(c)}`, true], (c) => [`pwsh -enc ${encoded(c)}`, false],
    (c) => [`cmd /c "${c}"`, true], (c) => [`cmd /c "${c}"`, false], (c) => [`sh -c "${c}"`, false], (c) => [`& ${c}`, true],
    (c) => [`powershell -Command "${c}"`, false], (c) => [`pwsh -c 'iex ''${c}'''`, true],
  ];
  for (const wrap of wrappers) {
    const [command, powershell] = wrap('git push origin main');
    assert.ok(blocked(command, { powershell }), `phải chặn (${powershell ? 'PowerShell' : 'Bash'}): ${command}`);
    for (const benign of ['git push -u origin feat/x', 'git status']) {
      const [ok, ps] = wrap(benign);
      assert.equal(judge(ok, { powershell: ps }).reason, null, `không được chặn: ${ok}`);
    }
  }
  assert.equal(judge("Start-Process notepad -ArgumentList 'push','origin','main'", { powershell: true }).reason, null);
});

test('thư mục: cd và git -C đổi kho đang xét; không biết thư mục thì chỉ chặn khi cần biết nhánh', () => {
  const onMain = makePushRepo();
  gitIn(onMain, 'switch', '-q', 'main');
  assert.ok(blocked(`cd "${onMain}" && git push`));
  assert.ok(blocked(`git -C "${onMain}" push`));
  assert.ok(!blocked(`(cd "${onMain}" && git status); git push`), 'cd trong shell con không ảnh hưởng ra ngoài');
  assert.ok(!blocked('cd "$(git rev-parse --show-toplevel)" && git push'));
  assert.ok(!blocked('cd "$THU_MUC" && git push -u origin feat/x'));
  assert.match(judge('cd "$THU_MUC" && git push').reason, /thư mục nào/);
  if (process.platform === 'win32') {
    const msys = onMain.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
    assert.ok(blocked(`cd "${msys}" && git push`), 'đường dẫn kiểu Git Bash');
  }
});

test('nhánh chính lấy từ harness.json, không viết cứng', () => {
  const root = makeRepo({}, { mainBranches: ['production', 'release'] });
  assert.ok(blocked('git push origin release', { cwd: root }));
  assert.ok(!blocked('git push origin main', { cwd: root }));
});

/** Đích mà chính git tính ra: nhánh chính, ép đẩy hay xóa thì là "phải chặn". Lệnh git báo lỗi thì trả null. */
function gitVerdict(args) {
  const r = runFile('git', args, { cwd: shared });
  const rows = r.stdout.split('\n').map((l) => /^(.)\t([^\t]*):([^\t]+)\t/.exec(l)).filter(Boolean);
  if (!rows.length) return null;
  return rows.some(([, flag, , dst]) => dst === 'refs/heads/main' || flag === '-' || flag === '+');
}

test('khớp với git thật ở mọi kiểu push.default và nhánh theo dõi', () => {
  const setups = [
    ['mặc định', []],
    ['simple, theo dõi đúng tên', [['branch.feat/x.remote', 'origin'], ['branch.feat/x.merge', 'refs/heads/feat/x']]],
    ['upstream trỏ về main', [['push.default', 'upstream'], ['branch.feat/x.remote', 'origin'], ['branch.feat/x.merge', 'refs/heads/main']]],
    ['tracking, tên cũ của upstream', [['push.default', 'tracking'], ['branch.feat/x.remote', 'origin'], ['branch.feat/x.merge', 'refs/heads/main']]],
    ['current', [['push.default', 'current']]],
    ['matching', [['push.default', 'matching']]],
    ['nothing', [['push.default', 'nothing']]],
    ['remote.origin.push đổi đích', [['remote.origin.push', 'refs/heads/feat/x:refs/heads/main']]],
    ['remote.origin.push giữ tên', [['remote.origin.push', 'refs/heads/feat/x:refs/heads/feat/x']]],
    ['remote.pushDefault', [['push.default', 'current'], ['remote.pushDefault', 'origin']]],
  ];
  const calls = [[], ['origin'], ['origin', 'HEAD'], ['origin', 'feat/x'], ['origin', 'main'], ['origin', 'main:feat/y'], ['origin', ':'],
    ['--all'], ['--tags'], ['origin', 'v9']];
  let compared = 0;
  for (const [label, settings] of setups) {
    const config = settings.flatMap(([key, value]) => ['-c', `${key}=${value}`]);
    for (const args of calls) {
      const want = gitVerdict([...config, 'push', '--dry-run', '--porcelain', ...args]);
      if (want === null) continue; // git tự từ chối, hook chặn hay không đều vô hại
      compared++;
      const got = judge(`git ${config.join(' ')} push ${args.join(' ')}`);
      assert.equal(got.reason !== null, want, `${label}: git push ${args.join(' ')} → ${got.reason}`);
    }
  }
  assert.ok(compared > 60, `chỉ so được ${compared} ca`);
});

test('hook thật: mã 2 và lời tiếng Việt khi chặn; mã 0, im lặng khi cho qua', () => {
  for (const tool of ['Bash', 'PowerShell']) {
    const bad = callHook(payload('git status; git push origin +HEAD:main', tool));
    assert.equal(bad.code, 2, bad.stderr);
    assert.match(bad.stderr, /ĐÃ CHẶN git push: .*ép đẩy/);
    const hidden = `powershell -EncodedCommand ${Buffer.from('git push origin main', 'utf16le').toString('base64')}`;
    assert.equal(callHook(payload(hidden, tool)).code, 2, 'lệnh mã hóa không lộ chữ git vẫn phải được xét');
    for (const command of ['git push -u origin feat/x', 'npm test', 'git commit -m "git push origin main"']) {
      const ok = callHook(payload(command, tool));
      assert.deepEqual([ok.code, ok.stdout, ok.stderr], [0, '', ''], command);
    }
  }
});

test('gọi đúng như settings.json khai: nhánh chưa có bộ khung chỉ chặn push, mất hook thì chặn hết', () => {
  const [{ hooks: [hook] }] = JSON.parse(readKit('templates/settings.json')).hooks.PreToolUse;
  const call = (root, command) => {
    const r = runFile(hook.command, hook.args.map((a) => a.replaceAll('${CLAUDE_PROJECT_DIR}', root)), { cwd: root, input: JSON.stringify(payload(command, 'Bash', root)) });
    return [r.code, r.stderr];
  };
  const root = makeRepo();
  installHarness(root);
  assert.deepEqual(call(root, 'git status'), [0, '']);
  assert.match(call(root, 'git push origin main').join(' '), /^2 ĐÃ CHẶN git push: đích là nhánh chính/);

  write(root, { 'harness/hooks/git-push-gate.mjs': 'hỏng hỏng' });
  assert.match(call(root, 'git status').join(' '), /^2 ĐÃ CHẶN: hook hỏng/);
  fs.renameSync(path.join(root, 'harness/hooks/git-push-gate.mjs'), path.join(root, 'cu.mjs'));
  assert.match(call(root, 'git status').join(' '), /^2 ĐÃ CHẶN: có harness\.json mà thiếu/);

  // Chuyển sang nhánh tạo trước khi cài: không được kẹt, vì git switch để quay lại cũng là một lệnh.
  const old = makeRepo();
  gitIn(old, 'rm', '-q', 'harness.json');
  assert.deepEqual(call(old, 'git switch feat/x'), [0, '']);
  assert.match(call(old, 'git push origin cu').join(' '), /^2 ĐÃ CHẶN: nhánh này chưa có bộ khung/);
});

test('hook thật: đầu vào hỏng hoặc không đọc được cấu hình thì chặn, có lý do', () => {
  const broken = makeRepo({ 'harness.json': '{ hỏng' });
  const missing = makeRepo();
  gitIn(missing, 'rm', '-q', 'harness.json');
  for (const [input, want] of [
    ['', /không phải JSON/], ['{', /không phải JSON/], ['null', /thiếu câu lệnh/], [{ tool_name: 'Bash', tool_input: {} }, /thiếu câu lệnh/],
    [payload('git push -u origin feat/x', 'Bash', broken), /harness\.json đang sai/],
    [payload('git push -u origin feat/x', 'Bash', missing), /không thấy harness\.json/],
    [payload('git push', 'Bash', tmpDir('khong-git')), /không đọc được kho git/],
    [payload('git push', 'Bash', path.join(shared, 'khong-co')), /không hỏi được git/],
  ]) {
    const r = callHook(input, { CLAUDE_PROJECT_DIR: '' });
    assert.equal(r.code, 2, `${JSON.stringify(input)}: ${r.stderr}`);
    assert.match(r.stderr, want);
  }
  const viaProject = callHook(payload('git push -u origin feat/x', 'Bash', missing), { CLAUDE_PROJECT_DIR: shared });
  assert.equal(viaProject.code, 0, 'kho chưa cài bộ khung thì theo khai báo của dự án đang mở');
});
