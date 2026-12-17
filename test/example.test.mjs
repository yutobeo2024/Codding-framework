// Tính năng mẫu phải đúng, vì agent chép theo nó kể cả cái sai.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { scan } from '../core/lib/depcruise.mjs';
import { runFile, runShell } from '../core/lib/run.mjs';
import boundaries from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { configOf, EXAMPLE, skip } from './feature-repo.mjs';
import { commitAll, gitIn, tmpDir } from './helpers.mjs';

const config = configOf(EXAMPLE);
const manifest = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'package.json'), 'utf8'));
const sources = fs.readdirSync(path.join(EXAMPLE, 'src'), { recursive: true })
  .map((f) => `src/${f.replaceAll('\\', '/')}`).filter((f) => /\.tsx?$/.test(f));

test('mẫu đạt luật 8 và 9', { skip }, async () => {
  const ctx = { root: EXAMPLE, config, base: { sha: null }, files: () => sources, read: () => null, readBase: () => null };
  for (const rule of [boundaries, browserSafe]) {
    assert.deepEqual(await rule.run(ctx), { status: 'ok', findings: [], notes: [] }, rule.id);
  }
});

test('mẫu đạt check --full ở một repo riêng; không có Postgres thì chỉ mục đó chưa kiểm', { skip }, async (t) => {
  const root = tmpDir('mau');
  const own = new Set(['node_modules', 'dist', '.data']);
  fs.cpSync(EXAMPLE, root, { recursive: true, filter: (p) => !own.has(path.relative(EXAMPLE, p)) });
  // Có filter thì Node chép bằng mã JavaScript; bản không filter ghi sai chỗ khi đường dẫn Windows có dấu.
  fs.cpSync(new URL('../core/', import.meta.url), path.join(root, 'harness'), { recursive: true, filter: () => true });
  fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  gitIn(root, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'Nguoi Thu'], ['user.email', 'nguoi-thu@example.invalid'], ['core.autocrlf', 'false'], ['core.hooksPath', '.git/hooks']]) gitIn(root, 'config', k, v);
  commitAll(root, 'mẫu');

  const { DATABASE_URL_TEST: _, ...env } = process.env;
  const r = runFile(process.execPath, ['harness/check.mjs', '--full'], { cwd: root, env });
  t.diagnostic(`\n${r.stdout}${r.stderr}`);
  assert.equal(r.code, 3, r.stdout);
  const unchecked = r.stdout.split('\n').filter((l) => l.startsWith('  CHƯA KIỂM'));
  assert.ok(unchecked.some((l) => l.includes('DATABASE_URL_TEST')));
  assert.deepEqual(unchecked.filter((l) => !/DATABASE_URL_TEST|gitleaks/.test(l)), []);
});

test('gói gửi cho trình duyệt không có mã cơ sở dữ liệu', { skip }, () => {
  const out = tmpDir('goi-web');
  const r = runShell(`pnpm exec vite build --outDir "${out}" --emptyOutDir`, { cwd: EXAMPLE });
  assert.equal(r.code, 0, r.stderr);
  const bundle = fs.readdirSync(out, { recursive: true }).filter((f) => /\.(js|css|html)$/.test(f))
    .map((f) => fs.readFileSync(path.join(out, f), 'utf8')).join('\n');
  assert.match(bundle, /Mượn thiết bị/, 'phải đúng là gói của mẫu');
  for (const server of ['drizzle', 'pglite', 'loans_one_open_per_device', 'borrower_id', 'token_hash', 'DATABASE_URL']) {
    assert.ok(!bundle.includes(server), `gói web có "${server}"`);
  }
});

test('manifest: tệp có thật, và chép đúng danh sách là tính năng mẫu chạy được', { skip }, () => {
  for (const f of manifest.files) assert.ok(fs.existsSync(path.join(EXAMPLE, f)), f);
  assert.deepEqual(sources.filter((f) => f.startsWith(`${manifest.feature}/`) && !manifest.files.includes(f)), [], 'thiếu tệp của tính năng mẫu');
  const copied = manifest.files.filter((f) => /\.tsx?$/.test(f));
  const { groups } = scan({ root: EXAMPLE, config, tool: path.join(EXAMPLE, 'node_modules/dependency-cruiser'), files: copied, typeImports: true });
  const used = [...groups[0].graph].flatMap(([, deps]) => deps);
  const local = new Set(used.filter((d) => d.resolved.startsWith('src/')).map((d) => d.resolved));
  assert.deepEqual([...local].filter((f) => !manifest.files.includes(f)), [], 'tệp chép đi còn cần các tệp này');

  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const declared = [...manifest.requires, ...Object.keys(manifest.devDependencies)];
  assert.deepEqual(declared.filter((name) => !all[name]), []);
  for (const [name, range] of Object.entries(manifest.devDependencies)) assert.equal(range, all[name], name);
});
