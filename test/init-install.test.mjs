import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runInit } from '../init/init.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { runFile } from '../core/lib/run.mjs';
import { commitAll, gitIn, lines, tmpDir, write } from './helpers.mjs';
import { KIT_SETTINGS, fakeKit, packageJson, snapshot, target } from './init-helpers.mjs';

const TS = { 'package.json': packageJson(), 'tsconfig.json': { compilerOptions: { strict: true } } };
/** Đủ nhiều tệp để được nhận là repo đang chạy. */
const RUNNING = { ...TS, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/cu-${i}.ts`, 'export {};\n'])) };
const install = (root, sourceDir, extra = {}) => runInit({ root, sourceDir, apply: true, ...extra });
const json = (root, p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');

test('chỉ xem trước: in danh sách tệp, không ghi gì', async () => {
  const root = target(TS);
  const before = snapshot(root);
  const { text, exitCode } = await runInit({ root, sourceDir: fakeKit() });
  assert.equal(exitCode, 0);
  for (const p of ['harness.json', 'harness/check.mjs', '.claude/settings.json', '.github/workflows/harness-check.yml', 'CLAUDE.md']) assert.ok(text.includes(p), p);
  assert.match(text, /chưa ghi gì/i);
  assert.deepEqual(snapshot(root), before);
});

test('repo mới, chạy hai lần: lần hai không đổi gì', async () => {
  const root = target(TS);
  const kit = fakeKit();
  assert.equal((await install(root, kit)).exitCode, 0);
  const { config, errors } = parseConfig(read(root, 'harness.json'));
  assert.deepEqual(errors, []);
  assert.deepEqual(config.packages, [{ path: '.', tsconfig: 'tsconfig.json', types: 'npm run types', lint: 'npm run lint', test: 'npm run test', testFast: 'npm run test', build: 'npm run build' }]);
  const after = snapshot(root);
  const second = await install(root, kit);
  assert.deepEqual(second.ops, []);
  assert.match(second.text, /Không có gì phải đổi/);
  assert.deepEqual(snapshot(root), after);
  commitAll(root);
  assert.deepEqual((await install(root, kit)).ops, []);
});

test('Windows đổi tệp sang CRLF sau khi checkout: chạy lại vẫn không đổi gì', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  for (const [p, text] of Object.entries(snapshot(root))) if (!p.startsWith('.git/')) fs.writeFileSync(path.join(root, p), text.replace(/\r?\n/g, '\r\n'));
  assert.deepEqual((await install(root, kit)).ops, []);
});

test('CLAUDE.md có sẵn: giữ nguyên từng chữ, thêm một khối, không chép luật', async () => {
  const mine = '# Của tôi\r\n\r\nGiữ dòng này.\r\n';
  const root = target({ ...TS, 'CLAUDE.md': mine });
  await install(root, fakeKit());
  const text = read(root, 'CLAUDE.md');
  assert.ok(text.startsWith(mine));
  assert.doesNotMatch(text.replaceAll('\r\n', ''), /\n/, 'giữ kiểu xuống dòng CRLF');
  assert.match(text, /node harness\/check\.mjs --fast/);
  assert.doesNotMatch(text, /400|eslint-disable|\.only/);
});

test('CLAUDE.md có dấu mốc bị hỏng: dừng, không ghi gì', async () => {
  const root = target({ ...TS, 'CLAUDE.md': '<!-- sdlc-harness:bat-dau -->\nmất dấu cuối\n' });
  const before = snapshot(root);
  const { exitCode, text } = await install(root, fakeKit());
  assert.equal(exitCode, 1);
  assert.match(text, /CLAUDE\.md/);
  assert.deepEqual(snapshot(root), before);
});

test('hook chung của cả máy: nói rõ repo này chưa được kiểm trước khi commit', async () => {
  const root = target(TS);
  gitIn(root, 'config', 'core.hooksPath', tmpDir('hook-chung'));
  const { text } = await runInit({ root, sourceDir: fakeKit() });
  assert.match(text, /Việc bạn cần làm tay:[\s\S]*hook chung[\s\S]*CHƯA được kiểm trước khi commit/);
});

test('settings.json có sẵn: trộn thêm, không mất và không lặp mục của người dùng', async () => {
  const mine = {
    model: 'x',
    permissions: { allow: ['Bash(ls)'], deny: ['Read(./.env)', 'Bash(của tôi)'] },
    hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'node cua-toi.mjs' }] }], Stop: [] },
  };
  const root = target({ ...TS, '.claude/settings.json': mine });
  await install(root, fakeKit());
  const merged = json(root, '.claude/settings.json');
  assert.equal(merged.model, 'x');
  assert.deepEqual(merged.permissions.allow, ['Bash(ls)']);
  assert.deepEqual(merged.permissions.deny, ['Read(./.env)', 'Bash(của tôi)', 'Bash(git push --force*)']);
  assert.deepEqual(merged.hooks.PreToolUse, [mine.hooks.PreToolUse[0], KIT_SETTINGS.hooks.PreToolUse[0]]);
  assert.deepEqual(merged.hooks.Stop, []);
});

test('settings.json hỏng: dừng trước khi ghi bất cứ gì', async () => {
  const root = target({ ...TS, '.claude/settings.json': '{ hỏng' });
  const before = snapshot(root);
  const { exitCode, text } = await install(root, fakeKit());
  assert.equal(exitCode, 1);
  assert.match(text, /settings\.json không phải JSON/);
  assert.deepEqual(snapshot(root), before);
});

test('nâng cấp: mục cũ của bộ khung được thay, tệp cũ của bộ khung được gỡ, mục người dùng còn nguyên', async () => {
  const root = target({ ...TS, '.claude/settings.json': { permissions: { deny: ['Bash(của tôi)'] } } });
  const kit = fakeKit();
  write(kit, { 'core/rules/cu.mjs': '// luật cũ\n' });
  await install(root, kit);
  fs.unlinkSync(path.join(kit, 'core/rules/cu.mjs'));
  write(kit, { 'templates/settings.json': { permissions: { deny: ['Read(./.env)', 'Bash(mới)'] } } });
  await install(root, kit);
  assert.deepEqual(json(root, '.claude/settings.json'), { permissions: { deny: ['Bash(của tôi)', 'Read(./.env)', 'Bash(mới)'] } });
  assert.ok(!fs.existsSync(path.join(root, 'harness/rules/cu.mjs')));
});

test('repo có husky và CI riêng: nối vào hook, không đụng workflow của người dùng', async () => {
  const ci = 'on: push\n';
  const root = target({ ...TS, '.husky/pre-commit': 'npm test\n', '.github/workflows/ci.yml': ci });
  const { text } = await install(root, fakeKit());
  assert.match(read(root, '.husky/pre-commit'), /^npm test\n# sdlc-harness\nnode harness/);
  assert.equal(read(root, '.github/workflows/ci.yml'), ci);
  assert.match(text, /ci\.yml/);
});

test('nhánh chính là master: harness.json và workflow theo đúng nhánh', async () => {
  const root = target(TS);
  runFile('git', ['branch', '-m', 'master'], { cwd: root });
  await install(root, fakeKit());
  assert.deepEqual(json(root, 'harness.json').mainBranches, ['master']);
  assert.match(read(root, '.github/workflows/harness-check.yml'), /branches: \[master\]/);
});

test('harness.json đã có: giữ nguyên từng chữ, chỉ báo chỗ khác', async () => {
  const root = target(TS);
  const kit = fakeKit();
  await install(root, kit);
  const mine = { ...json(root, 'harness.json'), mainBranches: ['phat-hanh'], maxLines: { limit: 250, exclude: [] } };
  write(root, { 'harness.json': mine });
  const before = read(root, 'harness.json');
  const { text } = await install(root, kit);
  assert.equal(read(root, 'harness.json'), before);
  assert.match(text, /mainBranches đang là \["phat-hanh"\]/);
});

test('thiếu lệnh: nói rõ thiếu gì, đề xuất, và không cài dở dang', async () => {
  const scripts = { test: 'echo "Error: no test specified" && exit 1', lint: 'eslint . --fix' };
  const root = target({ 'package.json': packageJson({ scripts }), 'tsconfig.json': '{}' });
  const before = snapshot(root);
  const { text, exitCode } = await install(root, fakeKit());
  assert.equal(exitCode, 1);
  assert.match(text, /lint.*tự sửa tệp/);
  assert.match(text, /test.*chỗ giữ sẵn của npm/);
  assert.match(text, /"build"/);
  assert.doesNotMatch(text, /thiếu lệnh types/, 'có tsc và tsconfig thì dựng được lệnh types');
  assert.deepEqual(snapshot(root), before);
});

test('repo mới đủ gói: chép tính năng mẫu, CLAUDE.md có đúng một dòng chỉ tới mẫu', async () => {
  const root = target({ ...TS, 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }) });
  const kit = fakeKit();
  const { text } = await install(root, kit);
  assert.equal(read(root, 'src/features/ghi-chu/index.ts'), 'export const ghiChu = 1;\n');
  const config = json(root, 'harness.json');
  assert.equal(config.exampleFeature, 'src/features/ghi-chu');
  assert.deepEqual(config.featureRoots, ['src/features']);
  assert.equal(read(root, 'CLAUDE.md').split('\n').filter((l) => l.includes('src/features/ghi-chu')).length, 1);
  assert.match(text, /npm install -D dependency-cruiser/);
  assert.deepEqual((await install(root, kit)).ops, []);
});

test('repo mới thiếu gói, hoặc đã có tệp trùng tên: không chép mẫu và nói rõ', async () => {
  const lacking = target(TS);
  const a = await install(lacking, fakeKit());
  assert.equal(json(lacking, 'harness.json').exampleFeature, null);
  assert.match(a.text, /tính năng mẫu.*hono, react/i);
  const clash = target({ ...TS, '.gitignore': 'node_modules\n', 'node_modules/dependency-cruiser/package.json': '{}','package.json': packageJson({ dependencies: { hono: '1', react: '1' } }), 'src/features/ghi-chu/index.ts': 'của tôi\n' });
  await install(clash, fakeKit());
  assert.equal(read(clash, 'src/features/ghi-chu/index.ts'), 'của tôi\n');
  assert.equal(json(clash, 'harness.json').exampleFeature, null);
});

test('repo đang chạy: không chèn mẫu, đếm tệp quá dài, chưa chia tính năng thì không có danh sách vi phạm', async () => {
  const root = target({ ...RUNNING, 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }), 'src/dai.ts': lines(401), 'src/vua.ts': lines(400), 'src/dai.test.ts': lines(900) });
  const { text, exitCode } = await install(root, fakeKit());
  assert.equal(exitCode, 0);
  assert.match(text, /1 tệp dài hơn 400 dòng.*src\/dai\.ts \(401\)/s);
  assert.equal(json(root, 'harness.json').exampleFeature, null);
  assert.ok(!fs.existsSync(path.join(root, 'src/features')));
  assert.ok(!fs.existsSync(path.join(root, 'harness/known-violations.json')));
});

test('repo đang chạy có tính năng: ghi vi phạm cũ một lần, chạy lại không nhận thêm vi phạm mới', async () => {
  const one = { rule: 'boundaries', from: 'src/a.ts', to: 'src/features/x/data/b.ts' };
  const root = target({ ...RUNNING, 'src/features/x/index.ts': 'x', 'node_modules/dependency-cruiser/package.json': '{}', '.gitignore': 'node_modules\n' });
  await install(root, fakeKit({ violations: JSON.stringify([one]) }));
  assert.deepEqual(json(root, 'harness/known-violations.json'), [one]);
  const again = await install(root, fakeKit({ violations: JSON.stringify([one, { ...one, from: 'src/moi.ts' }]) }));
  assert.ok(!again.ops.some((o) => o.path.endsWith('known-violations.json')));
  assert.deepEqual(json(root, 'harness/known-violations.json'), [one]);
});

test('repo đang chạy có tính năng mà chưa cài dependency-cruiser: dừng, in lệnh cài', async () => {
  const kit = fakeKit({ violations: "(() => { throw new Error('chưa quét được'); })()" });
  const root = target({ ...RUNNING, 'src/features/x/index.ts': 'x' });
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 1);
  assert.match(text, /npm install -D dependency-cruiser@18,/, 'không ghim thì Node 25 lấy bản 17, bản đó không đọc được TypeScript 7');
  assert.ok(!fs.existsSync(path.join(root, 'harness.json')));
  const declared = target({ ...RUNNING, 'src/features/x/index.ts': 'x', 'package.json': packageJson({ devDependencies: { typescript: '1', 'dependency-cruiser': '1' } }) });
  assert.match((await install(declared, kit)).text, /Chạy: npm install, rồi/);
});

test('có dependency-cruiser nhưng nó không đọc được bản TypeScript của repo: lần đầu thì dừng, đã cài rồi thì chỉ nhắc', async () => {
  const stuck = fakeKit({ violations: "(() => { throw Object.assign(new Error('công cụ cũ quá'), { unchecked: true }); })()" });
  const files = { ...RUNNING, 'node_modules/dependency-cruiser/package.json': '{}', '.gitignore': 'node_modules\n' };
  const fresh = target({ ...files, 'src/features/x/index.ts': 'x' });
  const { text, exitCode } = await install(fresh, stuck);
  assert.equal(exitCode, 1);
  assert.match(text, /PHẢI XỬ LÝ TRƯỚC[^]*công cụ cũ quá[^]*CI/);
  assert.ok(!fs.existsSync(path.join(fresh, 'harness.json')));

  const running = target(files);
  await install(running, fakeKit());
  write(running, { 'src/features/x/index.ts': 'x', 'harness.json': { ...json(running, 'harness.json'), featureRoots: ['src/features'] } });
  const again = await install(running, stuck);
  assert.equal(again.exitCode, 0);
  assert.match(again.text, /CHƯA đo được.*công cụ cũ quá/);
});

test('lần cài đầu mà quét hỏng vì lý do bất kỳ, kể cả khi harness.json tự viết từ trước: dừng, có lối ra', async () => {
  const stuck = fakeKit({ violations: "(() => { throw new Error('không đọc được tệp .vue'); })()" });
  const files = { ...RUNNING, 'node_modules/dependency-cruiser/package.json': '{}', '.gitignore': 'node_modules\n', 'src/features/x/index.ts': 'x' };
  const fresh = target(files);
  const { text, exitCode } = await install(fresh, stuck);
  assert.equal(exitCode, 1);
  assert.match(text, /PHẢI XỬ LÝ TRƯỚC[^]*tệp \.vue[^]*để trống featureRoots/);

  await install(fresh, fakeKit());
  const written = json(fresh, 'harness.json');
  const own = target({ ...files, 'harness.json': written });
  assert.equal((await install(own, stuck)).exitCode, 1, 'có harness.json nhưng chưa từng cài');
  assert.ok(!fs.existsSync(path.join(own, 'harness')));
  const way = target({ ...files, 'harness.json': { ...written, featureRoots: [] } });
  assert.equal((await install(way, stuck)).exitCode, 0, 'lối ra đã chỉ phải đi được');
});

test('repo mới đủ gói để chép mẫu mà công cụ quét không hợp TypeScript, hoặc cài hỏng: dừng trước khi ghi', async () => {
  const tryWith = async (cruiser, typescript) => {
    const root = target({
      ...TS, '.gitignore': 'node_modules\n', 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }),
      'node_modules/dependency-cruiser/package.json': cruiser, 'node_modules/typescript/package.json': typescript,
    });
    return { root, ...(await install(root, fakeKit())) };
  };
  for (const [cruiser, typescript, want] of [
    [{ version: '18.7.2' }, { version: '7.1.2' }, /TypeScript 7\.1\.2.*dependency-cruiser@18/],
    [{ version: '18.9.1' }, { version: '7.0.2' }, /TypeScript 7\.0\.2/],
    ['{}', { version: '6.0.3' }, /node_modules\/dependency-cruiser cài hỏng/],
    [{ version: '18.9.1' }, '{', /node_modules\/typescript cài hỏng/],
  ]) {
    const r = await tryWith(cruiser, typescript);
    assert.equal(r.exitCode, 1, String(want));
    assert.match(r.text, want);
    assert.ok(!fs.existsSync(path.join(r.root, 'harness.json')) && !fs.existsSync(path.join(r.root, 'src/features')));
  }
  assert.equal((await tryWith({ version: '18.9.1' }, { version: '7.1.2' })).exitCode, 0);
});

test('repo mới chưa cài công cụ quét mà TypeScript là bản không công cụ nào đọc được: dừng, không đợi tới CI', async () => {
  const files = (version) => ({
    ...TS, '.gitignore': 'node_modules\n', 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }), 'node_modules/typescript/package.json': { version },
  });
  const stuck = await install(target(files('7.0.2')), fakeKit());
  assert.equal(stuck.exitCode, 1);
  assert.match(stuck.text, /chưa bản dependency-cruiser nào đọc được TypeScript 7\.0\.2/);
  for (const version of ['6.0.3', '7.1.2']) assert.equal((await install(target(files(version)), fakeKit())).exitCode, 0, version);
});

test('dừng ở repo mới được chép mẫu: làm đúng lối ra đã chỉ thì cài được và harness.json hợp lệ', async () => {
  const kit = fakeKit({ realCore: true });
  const root = target({
    ...TS, '.gitignore': 'node_modules\n', 'package.json': packageJson({ dependencies: { hono: '1', react: '1', vite: '8', pg: '8' } }),
    'node_modules/dependency-cruiser/package.json': { version: '18.9.1' }, 'node_modules/typescript/package.json': { version: '7.0.2' },
  });
  const { text, config } = await install(root, kit);
  const dropped = /bỏ luôn các mục ([\w, ]+) trong bản in/.exec(text)?.[1].split(', ');
  assert.deepEqual(dropped, ['exampleFeature', 'evidence', 'heavy', 'migrations']);
  const shown = JSON.parse(text.slice(text.indexOf('harness.json sẽ là:') + 'harness.json sẽ là:'.length).match(/\{[^]*?\n\}/)[0]);
  assert.ok(shown.heavy && shown.evidence, `bản in có mục của mẫu ${config ?? ''}`);
  for (const k of dropped) delete shown[k];
  write(root, { 'harness.json': { ...shown, featureRoots: [], browserRoots: [], serverRoots: [] } });
  const second = await install(root, kit);
  assert.equal(second.exitCode, 0, second.text);
  const check = runFile(process.execPath, ['harness/check.mjs', '--validate'], { cwd: root });
  assert.equal(check.code, 0, check.stdout);
});

test('bản cài cũ mất installed.json mà quét hỏng: không phải cài lần đầu nên không chặn, chỉ nhắc', async () => {
  // Lần đầu repo chưa có thư mục nào phải quét nên bộ khung giả này chưa ném lỗi.
  const kit = fakeKit({ violations: "(() => { throw new Error('quét hỏng'); })()" });
  const root = target({ ...RUNNING, 'node_modules/dependency-cruiser/package.json': '{}', '.gitignore': 'node_modules\n' });
  assert.equal((await install(root, kit)).exitCode, 0);
  fs.unlinkSync(path.join(root, 'harness/installed.json'));
  write(root, { 'src/features/x/index.ts': 'x', 'harness.json': { ...json(root, 'harness.json'), featureRoots: ['src/features'] } });
  const { text } = await install(root, kit);
  assert.match(text, /CHƯA đo được.*quét hỏng/);
  assert.doesNotMatch(text, /để trống featureRoots/);
});

test('luật ranh giới chưa áp dụng cho repo: không nói "0 vi phạm" như thể đã quét', async () => {
  const kit = fakeKit();
  write(kit, { 'core/rules/boundaries.mjs': 'export async function collectViolations() { return []; }\nexport default {};\n' });
  const root = target({ ...RUNNING, 'src/server/a.ts': "import pg from 'pg';\n" });
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 0);
  assert.doesNotMatch(text, /0 vi phạm/);
});

test('thư mục harness/ có sẵn không phải của bộ khung: dừng', async () => {
  const root = target({ ...TS, 'harness/check.mjs': 'của tôi\n' });
  assert.equal((await install(root, fakeKit())).exitCode, 1);
  assert.equal(read(root, 'harness/check.mjs'), 'của tôi\n');
});

test('kho bộ khung thiếu phần nào thì báo đúng phần đó', async () => {
  for (const p of ['templates/settings.json', 'templates/workflows/harness-guard.yml', 'init/git-hook.mjs', 'examples/typescript/manifest.json', 'core/rules/boundaries.mjs']) {
    const { exitCode, text } = await install(target(TS), fakeKit({ omit: [p] }));
    assert.equal(exitCode, 1, p);
    assert.ok(text.includes(p), p);
  }
  const kit = fakeKit();
  write(kit, { 'core/rules/boundaries.mjs': 'export default {};\n' });
  assert.match((await install(target(TS), kit)).text, /không xuất collectViolations/);
});

test('repo rỗng chưa có package.json: profile none; bộ khung thật chạy được --validate và --full', async () => {
  const root = target({ 'README.md': 'x\n' });
  assert.equal((await install(root, fakeKit({ realCore: true }))).exitCode, 0);
  assert.equal(json(root, 'harness.json').profile, 'none');
  const check = (mode) => runFile(process.execPath, ['harness/check.mjs', mode], { cwd: root });
  assert.equal(check('--validate').code, 0);
  assert.match(check('--full').stdout, /XANH/);
});

test('in đủ giới hạn phải nói với người dùng; không đọc .env', async () => {
  const bait = ['gia-tri', 'trong-env'].join('-');
  const { text } = await runInit({ root: target({ ...TS, '.env': `A=${bait}\n` }), sourceDir: fakeKit() });
  assert.match(text, /gói Pro/);
  assert.match(text, /tep-canh-gac/);
  assert.match(text, /nhánh mặc định/);
  assert.match(text, /clone/);
  assert.ok(!text.includes(bait));
});

test('không phải repo git, hoặc --root là thư mục con: báo lỗi rõ', async () => {
  const root = target({ ...TS, 'ben-trong/a.txt': 'x' });
  assert.match((await runInit({ root: path.join(root, 'ben-trong'), sourceDir: fakeKit() })).text, /gốc của repo/);
  assert.equal((await runInit({ root: path.join(root, 'khong-co'), sourceDir: fakeKit() })).exitCode, 1);
});
