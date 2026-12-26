import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule from '../core/rules/guard-files.mjs';
import { GUARD_PATTERNS } from '../core/lib/guard-patterns.mjs';
import { matchAny } from '../core/lib/glob.mjs';
import { digest } from '../core/lib/installed.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { CONFIG, commitAll, write } from './helpers.mjs';
import { branchRepo, compare, messages, runRule } from './run-rule.mjs';

test('mẫu tệp canh gác: khớp đủ loại, không khớp code thường', () => {
  const hit = [
    'harness.json', 'harness/check.mjs', 'harness/rules/max-lines.mjs', '.claude/settings.json', '.github/workflows/kiem.yml',
    '.husky/pre-commit', '.npmrc', 'packages/a/.npmrc', '.gitattributes', 'tsconfig.json', 'packages/a/tsconfig.build.json',
    'eslint.config.js', '.eslintrc.cjs', '.eslintignore', 'biome.json', 'vitest.config.ts', 'apps/web/vite.config.ts', 'playwright.config.ts',
    '.pnpmfile.cjs', 'patches/vitest@5.0.0.patch', '.yarn/patches/vitest.patch',
    '.oxlintrc.json', 'apps/web/.oxlintrc.jsonc', 'oxlint.config.ts', '.oxfmtrc.json', 'oxfmt.config.ts',
  ];
  for (const p of hit) assert.ok(matchAny(p, GUARD_PATTERNS), p);
  for (const p of ['src/a.ts', 'package.json', 'README.md', 'src/harness/a.ts', 'src/config.ts', 'docs/eslint.md']) {
    assert.ok(!matchAny(p, GUARD_PATTERNS), p);
  }
});

test('tệp canh gác bị sửa, thêm, xóa, đổi tên đi chỗ khác: có ghi chú, không bao giờ đỏ', async () => {
  const long = Array.from({ length: 20 }, (_, i) => `dong ${i}`).join('\n');
  const r = await compare(rule,
    { '.npmrc': 'a=1\n', '.husky/pre-commit': long, 'tsconfig.json': '{}', 'src/a.ts': 'a' },
    { '.npmrc': 'a=2\n', '.husky/pre-commit': null, 'cu/pre-commit': long, 'tsconfig.json': null, '.github/workflows/x.yml': 'on: push', 'src/a.ts': 'b' });
  assert.equal(r.status, 'ok');
  const text = messages(r.notes);
  assert.match(text, /^\.npmrc .*sửa/m);
  assert.match(text, /^tsconfig\.json .*xóa/m);
  assert.match(text, /^\.github\/workflows\/x\.yml .*thêm/m);
  assert.match(text, /\.husky\/pre-commit.*cu\/pre-commit/);
  assert.doesNotMatch(text, /src\/a\.ts/);
});

test('cài lần đầu: tệp khớp bản ghi gộp một dòng; tệp lạ, tệp bị sửa, tệp canh gác khác vẫn kê riêng; nâng cấp thì không gộp', async () => {
  const kit = { 'harness/check.mjs': 'a\n', 'harness/lib/b.mjs': 'b\n', 'harness/lib/c.mjs': 'c\n' };
  const record = (files) => ({ files: Object.keys(files), hashes: Object.values(files).map(digest) });
  const after = {
    ...kit, 'harness/lib/c.mjs': 'đã sửa\n', 'harness/la.mjs': 'lạ\n', '.oxlintrc.json': '{}',
    'harness/installed.json': record({ ...kit, 'src/ngoai.ts': 'x\n', '.npmrc': 'y\n' }), 'src/ngoai.ts': 'x\n', '.npmrc': 'y\n',
  };
  const files = async (before, change) => (await compare(rule, before, change)).notes.map((n) => n.file).sort();
  const r = await compare(rule, {}, after);
  assert.match(messages(r.notes), /^harness\/ .*thêm 2 tệp.*không biết.*bản gốc/m);
  assert.deepEqual(r.notes.map((n) => n.file).sort(), ['.npmrc', '.oxlintrc.json', 'harness/', 'harness/installed.json', 'harness/la.mjs', 'harness/lib/c.mjs']);
  const known = { ...kit, 'harness/known-violations.json': '[]\n' };
  assert.deepEqual(await files({}, { ...known, 'harness/installed.json': record(known) }), ['harness/', 'harness/installed.json', 'harness/known-violations.json'],
    'danh sách vi phạm cũ luôn hiện riêng, dù bản ghi có kê');
  assert.deepEqual(await files({ 'harness/check.mjs': 'cũ\n' }, { ...kit, 'harness/installed.json': record(kit) }),
    ['harness/check.mjs', 'harness/installed.json', 'harness/lib/b.mjs', 'harness/lib/c.mjs']);
  for (const broken of ['{', '[]', '{"files":["harness/check.mjs"]}']) {
    assert.deepEqual(await files({}, { 'harness/check.mjs': 'a\n', 'harness/installed.json': broken }), ['harness/check.mjs', 'harness/installed.json'], broken);
  }
});

test('package.json: chỉ tính khi mục scripts đổi', async () => {
  const pkg = { name: 'x', version: '1.0.0', scripts: { test: 'vitest run', build: 'tsc' } };
  const run = (after) => compare(rule, { 'packages/a/package.json': pkg }, { 'packages/a/package.json': after });
  assert.deepEqual((await run({ ...pkg, version: '1.0.1', dependencies: { zod: '4' } })).notes, []);
  assert.deepEqual((await run({ ...pkg, scripts: { build: 'tsc', test: 'vitest run' } })).notes, [], 'đổi thứ tự không tính');
  assert.match(messages((await run({ ...pkg, scripts: { test: 'echo ok', build: 'tsc' } })).notes), /scripts\.test.*"vitest run".*"echo ok"/);
  assert.match(messages((await run({ ...pkg, scripts: { test: 'vitest run' } })).notes), /scripts.*build/);
  assert.match(messages((await run('{')).notes), /không đọc được/);
  const swapped = { ...pkg, devDependencies: { vitest: 'npm:goi-rong@1.0.0', zod: '^4.1.0' }, jest: { testMatch: [] } };
  const text = messages((await run(swapped)).notes);
  assert.match(text, /nguồn gói.*vitest.*npm:goi-rong@1\.0\.0/, 'công cụ test bị tráo bằng gói khác');
  assert.match(text, /jest.*testMatch/);
  assert.doesNotMatch(text, /zod/);
});

test('harness.json: nói rõ trường nào từ bao nhiêu thành bao nhiêu', async () => {
  const pkg = { path: '.', test: 'vitest run', lint: 'eslint .' };
  const exception = { rule: 'max-lines', file: 'src/a.ts', reason: 'gấp', expires: '2027-01-31', approvedBy: 'chủ dự án' };
  const r = await compare(rule, {}, {}, {
    config: { packages: [pkg], featureRoots: ['src/features', 'src/modules'] },
    afterConfig: {
      ...CONFIG, packages: [{ ...pkg, test: 'echo ok' }], featureRoots: ['src/features'],
      maxLines: { limit: 900, exclude: ['src/legacy/**'] }, exceptions: [exception],
    },
  });
  assert.equal(r.status, 'ok');
  const text = messages(r.notes);
  assert.match(text, /maxLines\.limit.*400.*900/, 'trường chưa khai thì so với mặc định');
  assert.match(text, /maxLines\.exclude.*thêm "src\/legacy\/\*\*"/);
  assert.match(text, /maxLines\.exclude.*bớt .*"\*\*\/drizzle\/\*\*"/);
  assert.match(text, /featureRoots.*bớt "src\/modules"/);
  assert.match(text, /packages\[\.\]\.test.*"vitest run".*"echo ok"/);
  assert.match(text, /ngoại lệ mới, CI chưa nhận cho tới khi gộp:.*max-lines.*src\/a\.ts.*2027-01-31/);
  assert.doesNotMatch(text, /lint/);
});

test('harness.json: thêm package, nới ngoại lệ có sẵn, đổi nhánh chính, bản hỏng đều hiện ra', async () => {
  const e = { rule: 'max-lines', file: 'a.ts', reason: 'gấp', expires: '2026-12-31', approvedBy: 'x' };
  const config = { exceptions: [e] };
  const diff = async (extra) => messages((await compare(rule, {}, {}, { config, afterConfig: { ...CONFIG, ...config, ...extra } })).notes);
  assert.match(await diff({ packages: [{ path: 'apps/x' }] }), /packages: thêm apps\/x/);
  assert.match(await diff({ exceptions: [{ ...e, expires: '2030-01-01' }] }), /ngoại lệ mới.*2030-01-01/);
  assert.match(await diff({ exceptions: [] }), /bỏ ngoại lệ.*max-lines/);
  assert.match(await diff({ mainBranches: ['main', 'dev'] }), /mainBranches.*\["main"\].*\["main","dev"\]/);

  const root = branchRepo({});
  write(root, { 'harness.json': '{' });
  commitAll(root);
  const { config: good } = parseConfig(JSON.stringify(CONFIG)); // trên CI, cấu hình lấy từ nhánh gốc
  assert.match(messages((await runRule(rule, root, { config: good })).notes), /harness\.json .*không đọc được/);
});

test('harness.json: thêm package ngoài gốc làm tắt phép thử lùi thì nói thẳng; không khai migrate, hay đã có sẵn, thì không nói', async () => {
  const migrate = { apply: 'x', seed: 'x', pgTest: 'x', released: 'v*' };
  const settings = (paths, heavy) => ({ migrations: [{ files: 'drizzle/*.sql' }], packages: paths.map((path) => ({ path })), heavy });
  const diff = async (from, to, heavy = { paths: ['src/**'], migrate }) => messages((await compare(rule, {}, {}, {
    config: settings(from, heavy), afterConfig: { ...CONFIG, ...settings(to, heavy) },
  })).notes);
  assert.match(await diff(['.'], ['.', 'cong-cu']), /cong-cu.*phép thử lùi.*\[migration-rollback\].*không chạy nữa/);
  assert.doesNotMatch(await diff(['.'], ['.', 'cong-cu'], { paths: ['src/**'] }), /phép thử lùi/);
  assert.doesNotMatch(await diff(['.', 'a'], ['.', 'a', 'cong-cu']), /phép thử lùi/, 'đã tắt từ trước');
  assert.doesNotMatch(await diff([], ['./']), /phép thử lùi/, 'gốc repo');
});

test('.claude/settings.json: nói rõ luật chặn và hook nào bị gỡ', async () => {
  const hook = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node harness/hook-push.mjs' }] };
  const before = { permissions: { deny: ['Bash(git push --force*)', 'Bash(npm publish *)'], ask: [] }, hooks: { PreToolUse: [hook] } };
  const after = { permissions: { deny: ['Bash(npm publish *)'], ask: [], allow: ['Bash(git push *)'] }, hooks: { PreToolUse: [] } };
  const run = async (text) => messages((await compare(rule, { '.claude/settings.json': before }, { '.claude/settings.json': text })).notes);
  const text = await run(after);
  assert.match(text, /permissions\.deny.*bớt "Bash\(git push --force\*\)"/);
  assert.match(text, /permissions\.allow.*Bash\(git push \*\)/);
  assert.match(text, /hooks\.PreToolUse.*bớt .*hook-push\.mjs/);
  assert.doesNotMatch(text, /npm publish/);
  assert.match(await run('{'), /không đọc được/);
});

test('không đổi tệp canh gác: không có ghi chú', async () => {
  assert.deepEqual((await compare(rule, {}, { 'src/a.ts': 'a' })).notes, []);
});
