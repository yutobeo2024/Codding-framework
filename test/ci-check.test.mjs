// Workflow harness-check: lấy đúng đoạn shell trong tệp YAML ra chạy thật trên repo giả.
// Phần chỉ GitHub làm được (dịch vụ Postgres, tải action, quyền) CHƯA thử ở đây.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runFile } from '../core/lib/run.mjs';
import { gitBash, installHarness, readKit } from './guard-helpers.mjs';
import { CONFIG, commitAll, gitIn, lines, makeRepo, tmpDir, write } from './helpers.mjs';

const CHECK = readKit('templates/workflows/harness-check.yml');
const GUARD = readKit('templates/workflows/harness-guard.yml');
const BASH = gitBash();
const ZERO = '0'.repeat(40);

/** Mọi đoạn "run:" trong workflow: { tên bước: nội dung }. */
function runBlocks(yaml) {
  const blocks = {};
  let name = null;
  const rows = yaml.split('\n');
  rows.forEach((row, i) => {
    name = /^ {6}- name: (.+)$/.exec(row)?.[1] ?? (/^ {6}- /.test(row) ? null : name);
    const run = /^ {8}run: (.*)$/.exec(row);
    if (!run) return;
    if (run[1] !== '|') { blocks[name] = run[1]; return; }
    const body = [];
    for (let k = i + 1; k < rows.length && (rows[k] === '' || rows[k].startsWith(' '.repeat(10))); k++) body.push(rows[k].slice(10));
    blocks[name] = body.join('\n');
  });
  return blocks;
}

const STEPS = runBlocks(CHECK);

/** Chạy bước lấy bản gốc, rồi bước kiểm và bước --validate, trong bản checkout giả. */
function runCi(root, env) {
  const temp = tmpDir('runner').replace(/\\/g, '/');
  const envFile = `${temp}/github-env`;
  fs.writeFileSync(envFile, '');
  const base = { ...process.env, RUNNER_TEMP: temp, GITHUB_WORKSPACE: root.replace(/\\/g, '/'), GITHUB_ENV: envFile, PUSH_BEFORE: '', GITHUB_BASE_REF: '', ...env };
  const step = (name, extra = {}) => {
    const r = runFile(BASH, ['-e', '-c', STEPS[name]], { cwd: root, env: { ...base, ...extra } });
    return { code: r.code, out: r.stdout + r.stderr };
  };
  const fetch = step('Lấy máy kiểm và harness.json của nhánh gốc');
  const saved = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if (fetch.code !== 0) return { fetch };
  return {
    fetch,
    kiem: step('Kiểm code bằng bản của nhánh gốc', saved),
    validate: step('Kiểm định dạng harness.json của chính thay đổi này', saved),
  };
}

/** Repo đã cài bộ khung ở main, rồi nhánh PR với các thay đổi. Trả bản checkout giống GitHub: commit gộp, đầu rời. */
function pullRequest(changes, { harness = true } = {}) {
  const origin = makeRepo();
  if (harness) { installHarness(origin); commitAll(origin); } else { gitIn(origin, 'rm', '-q', 'harness.json'); commitAll(origin); }
  gitIn(origin, 'switch', '-q', '-c', 'feat/x');
  changes(origin);
  commitAll(origin);
  gitIn(origin, 'switch', '-q', 'main');
  write(origin, { 'nguoi-khac.txt': 'main đi tiếp sau khi PR rẽ nhánh' });
  commitAll(origin);
  const work = path.join(tmpDir('checkout'), 'repo');
  gitIn(origin, 'clone', '-q', '-c', 'core.autocrlf=false', origin, work);
  gitIn(work, 'config', 'user.name', 'x');
  gitIn(work, 'config', 'user.email', 'x@example.invalid');
  gitIn(work, 'checkout', '-q', '--detach', 'origin/main');
  gitIn(work, 'merge', '-q', '--no-ff', '-m', 'gộp thử', 'origin/feat/x');
  return runCi(work, { GITHUB_EVENT_NAME: 'pull_request', GITHUB_BASE_REF: 'main' });
}

test('PR lành: xanh, dùng máy kiểm của nhánh gốc', () => {
  const r = pullRequest((root) => write(root, { 'a.ts': lines(10) }));
  assert.match(r.fetch.out, /Dùng máy kiểm của nhánh gốc/);
  assert.equal(r.kiem.code, 0, r.kiem.out);
  assert.equal(r.validate.code, 0, r.validate.out);
});

test('nới luật: PR sửa check.mjs, nới harness.json, tự thêm ngoại lệ đều không có tác dụng với chính nó', () => {
  const exception = { rule: 'max-lines', file: 'a.ts', reason: 'x', expires: '2099-01-01', approvedBy: 'tự duyệt' };
  for (const [label, changes] of Object.entries({
    'sửa check.mjs': { 'harness/check.mjs': 'process.exit(0);\n' },
    'bỏ luật': { 'harness/rules/max-lines.mjs': "export default { id: 'max-lines', title: 'x', modes: ['full'], run: () => ({ status: 'ok' }) };\n" },
    'nới số dòng': { 'harness.json': { ...CONFIG, maxLines: { limit: 9999 } } },
    'tự thêm ngoại lệ': { 'harness.json': { ...CONFIG, exceptions: [exception] } },
  })) {
    const r = pullRequest((root) => write(root, { 'a.ts': lines(500), ...changes }));
    assert.equal(r.kiem.code, 1, `${label}: ${r.kiem.out}`);
    assert.match(r.kiem.out, /a\.ts: quá dài/, label);
  }
});

test('không kẹt: PR nâng cấp có trường mới trong harness.json vẫn xanh', () => {
  const r = pullRequest((root) => {
    const file = path.join(root, 'harness/lib/config.mjs');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('const TOP = {', "const TOP = {\n  truongMoi: [isStr, 'chuỗi'],"));
    write(root, { 'harness.json': { ...CONFIG, version: '1.1.0', truongMoi: 'x' } });
  });
  assert.equal(r.kiem.code, 0, r.kiem.out);
  assert.equal(r.validate.code, 0, r.validate.out);
});

test('không kẹt: ngoại lệ đã nằm ở nhánh gốc thì PR sau dùng được', () => {
  const exception = { rule: 'max-lines', file: 'a.ts', reason: 'x', expires: '2099-01-01', approvedBy: 'chủ dự án' };
  const origin = makeRepo({}, { exceptions: [exception] });
  installHarness(origin);
  const before = commitAll(origin);
  write(origin, { 'a.ts': lines(500) });
  commitAll(origin);
  const r = runCi(origin, { GITHUB_EVENT_NAME: 'push', PUSH_BEFORE: before });
  assert.equal(r.kiem.code, 0, r.kiem.out);
});

test('PR làm hỏng harness.json: bước --validate đỏ; PR gỡ bộ khung: nói rõ', () => {
  const broken = pullRequest((root) => write(root, { 'harness.json': { ...CONFIG, maxLine: 1 } }));
  assert.equal(broken.kiem.code, 0, broken.kiem.out);
  assert.equal(broken.validate.code, 1);
  assert.match(broken.validate.out, /maxLine: trường lạ/);
  const removed = pullRequest((root) => gitIn(root, 'rm', '-q', '-r', 'harness', 'harness.json'));
  assert.match(removed.validate.out, /gỡ bộ khung/);
});

test('lần cài đầu: dùng bản trong PR và in rõ', () => {
  const r = pullRequest((root) => { write(root, { 'harness.json': CONFIG }); installHarness(root); }, { harness: false });
  assert.match(r.fetch.out, /LẦN CÀI ĐẦU/);
  assert.equal(r.kiem.code, 0, r.kiem.out);
});

test('đẩy 3 commit lên nhánh chính, lỗi ở commit đầu: đỏ', () => {
  const root = makeRepo();
  installHarness(root);
  const before = commitAll(root);
  write(root, { 'a.ts': lines(500) });
  commitAll(root);
  for (const n of ['b', 'c']) { write(root, { [`${n}.txt`]: n }); commitAll(root); }
  const r = runCi(root, { GITHUB_EVENT_NAME: 'push', PUSH_BEFORE: before });
  assert.equal(r.kiem.code, 1);
  assert.match(r.kiem.out, /a\.ts: quá dài/);
});

test('không có commit đứng trước (nhánh mới) thì nói rõ; commit đứng trước không tìm thấy thì đỏ', () => {
  const root = makeRepo();
  installHarness(root);
  commitAll(root);
  const fresh = runCi(root, { GITHUB_EVENT_NAME: 'push', PUSH_BEFORE: ZERO });
  assert.match(fresh.fetch.out, /chưa có commit đứng trước[\s\S]*LẦN CÀI ĐẦU/);
  assert.equal(fresh.kiem.code, 0, fresh.kiem.out);
  assert.notEqual(runCi(root, { GITHUB_EVENT_NAME: 'push', PUSH_BEFORE: 'a'.repeat(40) }).fetch.code, 0);
});

test('cài thư viện: đúng công cụ ở đúng thư mục có lockfile; cài lỗi thì đỏ', () => {
  const bin = tmpDir('bin');
  const stub = (name) => `#!/bin/sh\necho "${name} $* @ $(basename "$PWD")"\n[ ! -f hong ]\n`;
  for (const name of ['npm', 'pnpm', 'corepack', 'yarn']) {
    write(bin, { [name]: stub(name) });
    fs.chmodSync(path.join(bin, name), 0o755);
  }
  const root = makeRepo({ 'web/package-lock.json': '{}', 'api moi/pnpm-lock.yaml': 'x' });
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
  const env = { ...process.env, GITHUB_WORKSPACE: root.replace(/\\/g, '/'), [pathKey]: `${bin}${path.delimiter}${process.env[pathKey]}` };
  const install = () => runFile(BASH, ['-e', '-c', STEPS['Cài thư viện của repo theo lockfile']], { cwd: root, env });
  const ok = install();
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /npm ci @ web/);
  assert.match(ok.stdout, /pnpm install --frozen-lockfile @ api moi/);
  write(root, { 'api moi/hong': '' });
  assert.notEqual(install().code, 0);
});

test('workflow: quyền chỉ đọc, action ghim theo mã commit, không chèn biểu thức vào shell', () => {
  for (const [name, yaml] of Object.entries({ CHECK, GUARD })) {
    assert.doesNotMatch(yaml, /:\s*write\b|write-all|secrets\./, name);
    assert.match(yaml, /^permissions:\n {2}contents: read\n/m, name);
    for (const [, ref] of yaml.matchAll(/uses: \S+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/, name);
    for (const [step, body] of Object.entries(runBlocks(yaml))) assert.ok(!body.includes('${{'), `${name}, bước ${step}`);
    assert.match(yaml, /persist-credentials: false/);
  }
  assert.match(CHECK, /fetch-depth: 0/);
  assert.match(CHECK, /DATABASE_URL_TEST: postgres:/);
  assert.match(CHECK, /^ {2}pull_request:$/m);
  // Bước kiểm đỏ thì vẫn phải lưu trang: lúc đó mới cần xem nhất.
  assert.match(CHECK, /if: \$\{\{ !cancelled\(\) \}\}\n {8}uses: actions\/upload-artifact@/);
});

test('trần thời gian của job chừa đủ chỗ cho phép đo độ mạnh của test chạy hết giờ', () => {
  const longest = Number(/const MINUTES = \{[^}]*\bci: (\d+)/.exec(readKit('core/rules/mutation.mjs'))?.[1]);
  const limit = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(CHECK)?.[1]);
  // GitHub cắt ngang thì check chưa kịp in gì, nên phần còn lại phải giữ được 30 phút như trước khi có mức Nặng.
  assert.ok(longest > 0 && limit >= longest + 30, `job ${limit} phút, riêng mutation tới ${longest} phút`);
});

test('tep-canh-gac: chạy từ nhánh mặc định, không nhắc tới code của PR', () => {
  assert.match(GUARD, /^ {2}pull_request_target:$/m);
  const expressions = [...GUARD.matchAll(/\$\{\{\s*(.+?)\s*\}\}/g)].map((m) => m[1]);
  assert.deepEqual(expressions, ['github.event.repository.default_branch', 'github.token']);
  assert.deepEqual(Object.values(runBlocks(GUARD)), ['node harness/ci/guard-check.mjs']);
});
