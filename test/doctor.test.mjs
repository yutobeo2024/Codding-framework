// --doctor: repo cài đủ thì xanh; gỡ từng lớp thì đỏ và gọi đúng tên lớp hỏng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runDoctor } from '../core/doctor.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { copyDir } from '../core/lib/copy-dir.mjs';
import { runFile } from '../core/lib/run.mjs';
import { gitHookOperations } from '../init/git-hook.mjs';
import { gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readTemplate = () => JSON.parse(fs.readFileSync(path.join(REPO, 'templates/settings.json'), 'utf8'));
const HOME = tmpDir('home'); // không đọc cấu hình thật của máy

// Luật giả, để test này không phụ thuộc luật thật: chỉ max-lines làm việc.
const ruleStub = (id) => `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run(ctx) {
  const bad = '${id}' !== 'max-lines' ? [] : ctx.changes.filter((c) => c.path.endsWith('.ts') && ctx.read(c.path).split('\\n').length > 401);
  return bad.length ? { status: 'fail', findings: bad.map((c) => ({ file: c.path, message: 'quá dài' })) } : { status: 'ok' };
} };
`;

/** Repo cài như init sẽ cài. edit sửa settings trước khi ghi. */
function installed({ settings = readTemplate(), gitHook = true } = {}) {
  const root = makeRepo();
  copyDir(path.join(REPO, 'core'), path.join(root, 'harness'));
  for (const id of EXPECTED_RULES) write(root, { [`harness/rules/${id}.mjs`]: ruleStub(id) });
  write(root, { '.claude/settings.json': settings });
  for (const op of gitHook ? gitHookOperations(root) : []) {
    fs.mkdirSync(path.dirname(op.path), { recursive: true });
    fs.writeFileSync(op.path, op.content);
    fs.chmodSync(op.path, 0o755);
  }
  return root;
}

const doctor = (root) => runDoctor({ root, home: HOME });

test('cài đủ: xanh, nói rõ luật deny chưa thử thật, không đụng repo của người dùng', async () => {
  const root = installed();
  const before = gitIn(root, 'status', '--porcelain');
  const head = gitIn(root, 'rev-parse', 'HEAD');
  const r = await doctor(root);
  assert.equal(r.exitCode, 0, r.text);
  assert.match(r.text, /Luật deny: đủ \d+ luật, đã khai báo, chưa thử thật/);
  assert.match(r.text, /Hook git push \(PowerShell\): 6 lệnh giả/);
  assert.match(r.text, /commit lành qua, commit vi phạm bị chặn/);
  assert.match(r.text, /Chế độ quyền khai trong settings: không khai/);
  assert.equal(gitIn(root, 'status', '--porcelain'), before);
  assert.equal(gitIn(root, 'rev-parse', 'HEAD'), head);
});

test('chạy qua check.mjs --doctor như người dùng gõ', () => {
  const root = installed();
  const r = runFile(process.execPath, ['harness/check.mjs', '--doctor'], { cwd: root, env: { ...process.env, USERPROFILE: HOME, HOME } });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /KẾT QUẢ: XANH/);
});

test('settings bị nới: thiếu luật, hook không phủ PowerShell, thiếu onFailure, tắt hook đều đỏ', async () => {
  const variants = [
    [(s) => { s.permissions.deny = s.permissions.deny.filter((r) => r !== 'PowerShell(gh pr merge *)'); }, /Thiếu 1 luật deny: PowerShell\(gh pr merge \*\)/],
    [(s) => { s.hooks.PreToolUse[0].matcher = 'Bash'; }, /chưa khai cho PowerShell/],
    [(s) => { delete s.hooks.PreToolUse[0].hooks[0].onFailure; }, /thiếu "onFailure": "block"/],
    [(s) => { s.hooks.PreToolUse[0].hooks[0].if = 'Bash(git push *)'; }, /có điều kiện "if"/],
    [(s) => { s.disableAllHooks = true; }, /disableAllHooks/],
    [(s) => { delete s.hooks; }, /chưa khai cho Bash/],
  ];
  const root = installed({ gitHook: false });
  for (const [change, want] of variants) {
    const settings = readTemplate();
    change(settings);
    write(root, { '.claude/settings.json': settings });
    const r = await doctor(root);
    assert.equal(r.exitCode, 1);
    assert.match(r.text, want);
  }
});

test('hook hỏng: tệp hook mất hoặc luôn cho qua thì đỏ', async () => {
  const root = installed({ gitHook: false });
  write(root, { 'harness/hooks/git-push-gate.mjs': 'process.exit(0);\n' });
  assert.match((await doctor(root)).text, /LỖI: Hook git push \(Bash\) sai ở: đẩy vào main \(phải chặn\)/);
  fs.renameSync(path.join(root, 'harness/hooks/git-push-gate.mjs'), path.join(root, 'harness/hooks/cu.mjs'));
  assert.match((await doctor(root)).text, /LỖI: Hook git push \(Bash\) sai ở/);
});

test('pre-commit chưa cài, hoặc cài mà không chặn: đỏ', async () => {
  const none = await doctor(installed({ gitHook: false }));
  assert.equal(none.exitCode, 1);
  assert.match(none.text, /Chưa có pre-commit/);
  const root = installed();
  write(root, { '.git/hooks/pre-commit': '#!/bin/sh\nexit 0\n' });
  const r = await doctor(root);
  assert.equal(r.exitCode, 1);
  assert.match(r.text, /pre-commit cho qua một tệp quá dài/);
});

test('chế độ quyền: in đúng nơi khai; thiếu settings hoặc harness.json là đỏ', async () => {
  const settings = readTemplate();
  settings.permissions.defaultMode = 'acceptEdits';
  const root = installed({ settings, gitHook: false });
  write(root, { '.claude/settings.local.json': { permissions: { defaultMode: 'plan' } } });
  assert.match((await doctor(root)).text, /acceptEdits \(\.claude\/settings\.json\); plan \(\.claude\/settings\.local\.json\)/);
  const bare = await doctor(makeRepo({}, { version: 1 }));
  assert.equal(bare.exitCode, 1);
  assert.match(bare.text, /harness\.json: .*version/);
  assert.match(bare.text, /settings\.json không có/);
});

test('mẫu settings khớp danh sách luật mà --doctor đòi', () => {
  const { deny, ask } = JSON.parse(fs.readFileSync(path.join(REPO, 'core/hooks/permissions.json'), 'utf8'));
  assert.deepEqual(readTemplate().permissions, { deny, ask });
});
