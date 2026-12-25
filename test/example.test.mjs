// Tính năng mẫu phải đúng, vì agent chép theo nó kể cả cái sai.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { scan } from '../core/lib/depcruise.mjs';
import { runFile, runShell } from '../core/lib/run.mjs';
import boundaries from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { configOf, EXAMPLE, exampleRepo } from './feature-repo.mjs';
import { tmpDir } from './helpers.mjs';

const config = configOf(EXAMPLE);
const manifest = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'manifest.json'), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'package.json'), 'utf8'));
const sources = fs.readdirSync(path.join(EXAMPLE, 'src'), { recursive: true })
  .map((f) => `src/${f.replaceAll('\\', '/')}`).filter((f) => /\.tsx?$/.test(f));

test('mẫu đạt luật 8 và 9',async () => {
  const ctx = { root: EXAMPLE, config, base: { sha: null }, files: () => sources, read: () => null, readBase: () => null };
  for (const rule of [boundaries, browserSafe]) {
    assert.deepEqual(await rule.run(ctx), { status: 'ok', findings: [], notes: [] }, rule.id);
  }
});

test('mẫu đạt check --full ở một repo riêng; không có Postgres thì chỉ mục đó chưa kiểm',async (t) => {
  const root = exampleRepo();
  const { DATABASE_URL_TEST: _, ...env } = process.env;
  const r = runFile(process.execPath, ['harness/check.mjs', '--full'], { cwd: root, env });
  t.diagnostic(`\n${r.stdout}${r.stderr}`);
  assert.equal(r.code, 3, r.stdout);
  const unchecked = r.stdout.split('\n').filter((l) => l.startsWith('  CHƯA KIỂM'));
  assert.ok(unchecked.some((l) => l.includes('DATABASE_URL_TEST')));
  assert.deepEqual(unchecked.filter((l) => !/DATABASE_URL_TEST|gitleaks/.test(l)), []);
});

test('gói gửi cho trình duyệt không có mã cơ sở dữ liệu',() => {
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

test('manifest: tệp có thật, và chép đúng danh sách là tính năng mẫu chạy được',() => {
  for (const f of manifest.files) assert.ok(fs.existsSync(path.join(EXAMPLE, f)), f);
  assert.deepEqual(sources.filter((f) => f.startsWith(`${manifest.feature}/`) && !manifest.files.includes(f)), [], 'thiếu tệp của tính năng mẫu');
  const copied = manifest.files.filter((f) => /\.tsx?$/.test(f));
  const { groups } = scan({ root: EXAMPLE, config, tool: path.join(EXAMPLE, 'node_modules/dependency-cruiser'), files: copied, typeImports: true });
  const used = [...groups[0].graph].flatMap(([, deps]) => deps);
  const local = new Set(used.filter((d) => d.resolved.startsWith('src/')).map((d) => d.resolved));
  assert.deepEqual([...local].filter((f) => !manifest.files.includes(f)), [], 'tệp chép đi còn cần các tệp này');

  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const { evidence } = manifest;
  for (const part of [manifest, evidence]) {
    assert.deepEqual([...part.requires, ...Object.keys(part.devDependencies)].filter((name) => !all[name]), []);
    for (const [name, range] of Object.entries(part.devDependencies)) assert.equal(range, all[name], name);
  }

  const shown = fs.readdirSync(path.join(EXAMPLE, 'bang-chung'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.relative(EXAMPLE, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).filter((f) => !f.startsWith('bang-chung/ket-qua/'));
  const given = new Set([...manifest.files, ...evidence.files]);
  for (const f of evidence.files) assert.ok(fs.existsSync(path.join(EXAMPLE, f)), f);
  assert.deepEqual([...shown, ...sources.filter((f) => f.startsWith('src/web/'))].filter((f) => !given.has(f)), [], 'thiếu tệp của phần bằng chứng');
  assert.ok(shown.some((f) => f.startsWith(`${evidence.example}/`)));
  assert.deepEqual({ command: `pnpm exec ${evidence.command}`, screens: evidence.screens }, JSON.parse(fs.readFileSync(path.join(EXAMPLE, 'harness.json'), 'utf8')).evidence);
});

test('manifest, mức Nặng: đủ tệp trong quyen/, đúng phiên bản công cụ, tệp chép đi không cần tệp nào ngoài danh sách',() => {
  const { heavy } = manifest;
  const given = new Set([...manifest.files, ...heavy.files]);
  assert.deepEqual(fs.readdirSync(path.join(EXAMPLE, 'quyen')).map((f) => `quyen/${f}`).filter((f) => !given.has(f)), [], 'thiếu tệp của mức Nặng');
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.deepEqual(heavy.requires.filter((name) => !all[name]), []);
  for (const [name, range] of Object.entries(heavy.devDependencies)) assert.equal(range, all[name], name);
  for (const f of heavy.files) {
    const text = fs.readFileSync(path.join(EXAMPLE, f), 'utf8');
    const local = [...text.matchAll(/\bfrom '(\.[^']+)'/g)].map((m) => path.posix.join(path.posix.dirname(f), m[1]));
    assert.deepEqual(local.filter((p) => !given.has(p)), [], `${f} còn cần các tệp này`);
  }
});
