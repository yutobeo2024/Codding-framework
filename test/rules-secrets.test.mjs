import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/secrets.mjs';
import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { runFile } from '../core/lib/run.mjs';
import { secretAddresses } from '../core/lib/secret-url.mjs';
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

// gitleaks không nhận ra mật khẩu nằm trong địa chỉ kết nối. Ghép lúc chạy như các khóa ở trên.
const address = (password, host = 'db.cua-hang.example') => ['postgres:', `//doc_kho:${password}@${host}:5432/kho`].join('');
const PASSWORD = ['Kh0', 'Hang', '2026x'].join('_');

test('mật khẩu trong địa chỉ kết nối: chỗ mới là đỏ, không in giá trị; đổi mật khẩu khác vẫn đỏ, dời chỗ thì không', async () => {
  const line = (password) => `const url = process.env.DATABASE_URL ?? '${address(password)}';\n`;
  const root = branch({ 'cu.ts': line(PASSWORD), 'doi.ts': `// kho\n${line('cu_Ky_9')}` });
  assert.equal((await run(root, 'fast')).status, 'ok', 'có từ trước thì không đỏ');
  write(root, { 'moi.ts': `const a = 1;\n${line(PASSWORD)}`, 'doi.ts': `// kho\n${line(`${PASSWORD}9`)}` });
  for (const mode of ['fast', 'full']) {
    const r = await run(root, mode);
    assert.deepEqual(places(r).sort(), ['doi.ts:2', 'moi.ts:2'], mode);
    assert.ok(!JSON.stringify(r).includes(PASSWORD), 'không được lộ mật khẩu');
    assert.match(r.findings[0].message, /mật khẩu trong địa chỉ/);
  }
  const moved = branch({ 'cu.ts': line(PASSWORD) });
  gitIn(moved, 'mv', 'cu.ts', 'kho.ts');
  write(moved, { 'kho.ts': `// dời chỗ và thêm lời\nexport {};\n${line(PASSWORD)}` });
  assert.equal((await run(moved, 'full')).status, 'ok');
});

test('địa chỉ ở máy này, chỗ điền sau, biến và tên miền không có thật thì không đỏ', async () => {
  const root = branch();
  const lines = [address('postgres', 'localhost'), address(PASSWORD, '127.0.0.1'), address(PASSWORD, 'db'), address(PASSWORD, 'may.invalid'),
    address('${MAT_KHAU}'), address('$DB_PASS'), address('<mat-khau>'), address('password'), address('***'), 'https://vi-du.vn/a:b@c', 'postgres://doc_kho@db.cua-hang.example/kho'];
  write(root, { 'README.md': lines.join('\n') });
  assert.deepEqual(places(await run(root, 'fast')), []);
});

test('mật khẩu có ký tự đặc biệt trong địa chỉ vẫn là mật khẩu; biến và chỗ điền sau ở mọi kiểu viết thì không', async () => {
  const root = branch();
  const real = ['Kh0%40Hang', 'Kh0%2FHang%23x', 'Kh0$Hang9', 'Kh0*Hang9', '%4Dat9x', 'Kh0{Hang9', 'Kh0$',
    '!Welcome2026!', '!WELCOME2026!', '[Kh0Hang9]', '[Password2026]', '__Kh0Hang9__', 'Kh0.+Hang9', 'Kh0.*Hang9', 'Kh0$HANG9', '$Kh0:Hang9', 'kh{9-}Hang', 'Kh0{}Hang9',
    'Kh0$Q_', 'Saigon$A_!', '__Kh0_Hang9__', '!Khohang9!', '[Saigon_2026]', '!WELCOME_2026!', '[AAA!', '!pass-db!'];
  const blank = ['%DB_PASS%', '%s', '%(mat_khau)s', '$DB_PASS', '${DB_PASS}', '${DB_PASS:-x}', '$env:DB_PASS', '$row->pass', '$(cat', '{mat_khau}', '{{pw}}', '#{pw}', '{}', '********', 'ab***yz', '$1', '<mat-khau>',
    '\\$DB_PASS', 'dev-$DB_PASS', '$DB_PASS-dev', '-app}:$DB_PASS', '$$DB_PASS', '$script:DbPass', '$global:pw', '$cfg::PASS', '%2$s', '%q', '%r', '%%DB_PASS%%', '%1', '.*', '(.*)', '[YOUR-PASSWORD]', 'YOUR_PASSWORD', '__DB_PASS__', '!DB_PASS!',
    '[REDACTED]', '[mat-khau]', '[password]', '.+', '(.+?)', 'dev_$DB_PASS', '$env:DbPass', '__PASSWORD__', '$using:pw',
    '{0}', '{cfg.db.pass}', 'dev-{mat_khau}', '{{.Values.pw}}-dev', 'dev#{pw}', '{mk!r}',
    '!db_pass!', '!pw!', '!dbPass!', '!DB2_PASS!', '!PASS1!', '__db_pass__', '__password__', '__DbPass__', '__MYSQL8_PASSWORD__', '__MAT_KHAU__',
    '[FILTERED]', '[HIDDEN]', '[MASKED]', '[TOKEN]', '[API_KEY]', '[REMOVED]', '[CHANGE_ME]', '[REPLACE_ME]', '[placeholder]', '[xxx]', '[DB2_PASSWORD]',
    'dev-{0}', '{0}{1}', '{}{}', 'dev-{pw!r}', 'dev-{$pass}', 'dev-{cfg[pw]}', '(?:.+)', '.{1,50}', '^.*$'];
  write(root, { 'that.md': real.map((p) => address(p)).join('\n'), 'mau.md': blank.map((p) => address(p)).join('\n') });
  assert.deepEqual(places(await run(root, 'fast')), real.map((_, i) => `that.md:${i + 1}`));
});

test('dòng dài không có địa chỉ: dò không chậm', () => {
  const started = Date.now();
  for (const text of ['a.'.repeat(100_000), 'a://'.repeat(50_000), `a://b:${'x:'.repeat(50_000)}`]) assert.deepEqual(secretAddresses(text), []);
  for (const long of [`[${'pass'.repeat(15_000)}`, `$A${'_A'.repeat(30_000)}a`, '{{'.repeat(30_000), '{a'.repeat(30_000), `__${'A_'.repeat(30_000)}.`]) secretAddresses(address(long));
  assert.ok(Date.now() - started < 3000,`${Date.now() - started} ms`);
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

test('git liệt kê một thư mục như tệp (kho con, liên kết tới thư mục): không vấp, vẫn dò phần còn lại', async () => {
  const root = branch();
  const sub = path.join(root, 'kho-con');
  fs.mkdirSync(sub);
  gitIn(sub, 'init', '-q', '-b', 'main');
  gitIn(sub, 'config', 'user.name', 'Thử');
  gitIn(sub, 'config', 'user.email', 'thu@example.invalid');
  write(sub, { 'x.ts': 'export {};\n' });
  commitAll(sub);
  const linked = tmpDir('noi-khac');
  fs.symlinkSync(linked, path.join(root, 'lien-ket'), 'junction');
  write(root, { 'a.ts': leak(KEY) });
  gitIn(root, '-c', 'advice.addEmbeddedRepo=false', 'add', 'kho-con', 'a.ts');
  for (const mode of ['fast', 'full']) {
    assert.ok(context(root, mode).changes.some((c) => c.path === 'kho-con'), 'kho con phải nằm trong thay đổi');
    assert.deepEqual(places(await run(root, mode)), ['a.ts:1'], mode);
  }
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
