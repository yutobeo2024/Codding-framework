import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildConfig } from '../init/config.mjs';
import { detectRepo, pnpmWorkspacePackages } from '../init/detect.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { gitIn } from './helpers.mjs';
import { SCRIPTS, packageJson, target } from './init-helpers.mjs';

const detect = (files, options) => detectRepo(target(files, options));
const build = (files) => buildConfig(detect(files));
const TS = { 'tsconfig.json': '{}' };

test('package manager: packageManager trước, rồi tới lockfile, mặc định npm', () => {
  assert.equal(detect({ 'package.json': '{"packageManager":"pnpm@10.16.0"}', 'yarn.lock': '' }).manager.name, 'pnpm');
  assert.equal(detect({ 'package.json': '{}', 'yarn.lock': '' }).manager.name, 'yarn');
  assert.equal(detect({ 'package.json': '{}', 'bun.lock': '' }).manager.name, 'bun');
  assert.equal(detect({ 'package.json': '{}' }).manager.name, 'npm');
  assert.match(detect({ 'package.json': '{}', 'yarn.lock': '', 'package-lock.json': '{}' }).manager.notes[0], /nhiều lockfile/);
});

test('pnpm-workspace.yaml: danh sách, chú thích, dấu nháy, dạng một dòng', () => {
  assert.deepEqual(pnpmWorkspacePackages("packages:\n  # ghi chú\n  - 'apps/*'\n  - \"libs/**\" # x\n  - '!apps/cu'\n\nminimumReleaseAge: 1\n"), ['apps/*', 'libs/**', '!apps/cu']);
  assert.deepEqual(pnpmWorkspacePackages('packages: ["a", b]\n'), ['a', 'b']);
  assert.deepEqual(pnpmWorkspacePackages('minimumReleaseAge: 1\nonlyBuiltDependencies:\n  - esbuild\n'), []);
});

test('monorepo: mỗi package có mã nguồn một mục; package không có mã nguồn và package bị loại thì bỏ', () => {
  const { config, missing } = build({
    'package.json': { workspaces: ['apps/*', '!apps/cu'] },
    'apps/web/package.json': packageJson(), 'apps/web/tsconfig.json': '{}', 'apps/web/src/a.ts': 'x',
    'apps/cu/package.json': packageJson(), 'apps/cu/src/a.ts': 'x',
    'apps/cau-hinh/package.json': '{}', 'apps/cau-hinh/base.json': '{}',
  });
  assert.deepEqual(missing, []);
  assert.deepEqual(config.packages.map((p) => p.path), ['apps/web']);
});

test('monorepo có package con thiếu lệnh: gốc đủ lệnh thì khai gốc, không thì báo thiếu', () => {
  const files = { 'apps/web/package.json': packageJson({ scripts: {} }), 'apps/web/tsconfig.json': '{}', 'apps/web/src/a.ts': 'x' };
  const whole = build({ ...files, 'package.json': { workspaces: ['apps/*'], scripts: SCRIPTS } });
  assert.deepEqual(whole.config.packages.map((p) => p.path), ['.']);
  assert.deepEqual(whole.missing, []);
  const lacking = build({ ...files, 'package.json': { workspaces: ['apps/*'] } });
  assert.deepEqual(lacking.missing.map((m) => `${m.dir}:${m.kind}`), ['apps/web:lint', 'apps/web:test', 'apps/web:build']);
});

test('lệnh: chọn script chỉ kiểm, dựng lệnh từ công cụ đã cài khi thiếu script', () => {
  const { config } = build({
    ...TS, 'eslint.config.js': '', 'pnpm-lock.yaml': '',
    'package.json': packageJson({
      scripts: { 'format': 'prettier --write .', 'format:check': 'prettier --check .', test: 'vitest run', build: 'vite build' },
      devDependencies: { typescript: '1', eslint: '1', vitest: '1' },
    }),
    'src/a.pg.test.ts': 'x',
  });
  assert.deepEqual(config.packages[0], {
    path: '.', tsconfig: 'tsconfig.json',
    types: 'pnpm exec tsc --noEmit -p tsconfig.json', lint: 'pnpm exec eslint .', format: 'pnpm run format:check',
    test: 'pnpm run test', testFast: 'pnpm exec vitest run --exclude "**/*.pg.test.ts"', build: 'pnpm run build',
  });
});

test('tsconfig chỉ trỏ sang tệp khác: không dựng lệnh "tsc --noEmit" vì nó kiểm 0 tệp', () => {
  const { missing, config } = build({
    'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }', 'tsconfig.app.json': { compilerOptions: { strict: true }, include: ['src'] },
    'package.json': packageJson({ scripts: { ...SCRIPTS, types: undefined } }),
  });
  assert.deepEqual(missing.map((m) => m.kind), ['types']);
  assert.match(missing[0].proposal, /tsc -b/);
  assert.equal(config.packages[0].tsconfig, 'tsconfig.app.json');
});

test('repo JavaScript không có TypeScript: profile none, chỉ khai lệnh có sẵn, cấu hình hợp lệ', () => {
  const { config, missing } = build({ 'package.json': { scripts: { test: 'node --test' } }, 'src/a.js': 'x' });
  assert.equal(config.profile, 'none');
  assert.deepEqual(config.packages, [{ path: '.', test: 'npm run test', testFast: 'npm run test' }]);
  assert.deepEqual(missing, []);
  assert.deepEqual(parseConfig(JSON.stringify(config)).errors, []);
});

test('migration: có sổ, chưa tạo lần nào, và kiểu mỗi lần một thư mục', () => {
  const only = (files) => detect({ 'package.json': '{}', ...files }).migrations;
  assert.deepEqual(only({ 'db/drizzle/meta/_journal.json': '{}', 'drizzle.config.ts': "export default { out: './db/drizzle' }" }), [{ files: 'db/drizzle/*.sql', journal: 'db/drizzle/meta/_journal.json' }]);
  assert.deepEqual(only({ 'apps/api/drizzle.config.ts': "export default { out: './migrations' }" }), [{ files: 'apps/api/migrations/**/*.sql', journal: 'apps/api/migrations/meta/_journal.json' }]);
  assert.deepEqual(only({ 'drizzle/20260101000000_a/migration.sql': 'x' }), [{ files: 'drizzle/**/*.sql' }]);
  assert.deepEqual(only({}), []);
});

test('nhánh chính: origin/HEAD trước, rồi main, master; không rõ thì nói là chưa chắc', () => {
  const root = target({ 'a.txt': 'x' });
  assert.deepEqual(detectRepo(root).mainBranch, { name: 'main', sure: true });
  gitIn(root, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  gitIn(root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.deepEqual(detectRepo(root).mainBranch, { name: 'trunk', sure: true });
  const odd = target({ 'a.txt': 'x' });
  gitIn(odd, 'branch', '-m', 'la');
  assert.deepEqual(detectRepo(odd).mainBranch, { name: 'la', sure: false });
});

test('repo mới hay đang chạy; repo chưa có commit nào vẫn nhận được', () => {
  assert.equal(detect({ 'src/a.ts': 'x' }, { commit: false }).isNew, true);
  const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`src/${i}.ts`, 'x']));
  assert.equal(detect(many).isNew, false);
});
