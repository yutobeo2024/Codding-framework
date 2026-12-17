import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildConfig } from '../init/config.mjs';
import { detectRepo } from '../init/detect.mjs';
import { runInit } from '../init/init.mjs';
import { fakeKit, packageJson, target } from './init-helpers.mjs';

const roots = (files) => {
  const { browserRoots, serverRoots, rootNotes } = detectRepo(target({ 'package.json': packageJson(), ...files }));
  return { browserRoots, serverRoots, notes: rootNotes.join('\n') };
};
const WEB = "import { createRoot } from 'react-dom/client';\ncreateRoot(document.body);\n";
const SERVER = "import { Hono } from 'hono';\nexport const app = new Hono();\n";

test('src/web và src/server đúng như tên gọi: điền cả hai', () => {
  const r = roots({ 'src/web/main.tsx': WEB, 'src/server/index.ts': SERVER, 'src/shared/a.ts': 'export const a = 1;\n' });
  assert.deepEqual(r, { browserRoots: ['src/web'], serverRoots: ['src/server'], notes: '' });
});

test('src/api chỉ là chỗ gọi fetch của giao diện: không nhận là máy chủ, nói rõ', () => {
  const r = roots({ 'src/api/client.ts': "export const get = () => fetch('/x');\n", 'src/client/main.tsx': WEB });
  assert.deepEqual(r.serverRoots, []);
  assert.deepEqual(r.browserRoots, ['src/client']);
  assert.match(r.notes, /src\/api.*để trống serverRoots/);
});

test('giao diện có mã máy chủ bên trong, hoặc src/client là bộ gọi HTTP: để trống, nói rõ', () => {
  const mixed = roots({ 'src/web/main.tsx': WEB, 'src/web/load.ts': "import fs from 'node:fs';\n" });
  assert.deepEqual(mixed.browserRoots, []);
  assert.match(mixed.notes, /src\/web\/load\.ts.*node:fs/);
  const http = roots({ 'src/client/index.ts': 'export const get = fetch;\n' });
  assert.deepEqual(http.browserRoots, []);
  assert.match(http.notes, /src\/client.*để trống browserRoots/);
});

test('import type, hono/client và tệp test không tính là dấu hiệu máy chủ', () => {
  const r = roots({
    'src/web/main.tsx': WEB,
    'src/web/api.ts': "import type { Hono } from 'hono';\nimport { hc } from 'hono/client';\n",
    'src/web/main.test.tsx': "import fs from 'node:fs';\n",
  });
  assert.deepEqual(r.browserRoots, ['src/web']);
});

test('máy chủ dựng giao diện trong trình duyệt ở cùng thư mục: để trống', () => {
  assert.deepEqual(roots({ 'src/server/index.ts': SERVER, 'src/server/page.tsx': WEB }).serverRoots, []);
});

test('monorepo: package riêng lấy thư mục src; Next.js chạy cả hai nơi nên để trống', () => {
  const root = (next) => detectRepo(target({
    'package.json': { workspaces: ['apps/*'] },
    'apps/web/package.json': packageJson(next ? { dependencies: { next: '1' } } : {}), 'apps/web/src/main.tsx': WEB, 'apps/web/vite.config.ts': "import path from 'node:path';\n",
    'apps/api/package.json': packageJson(), 'apps/api/index.ts': SERVER,
  }));
  const plain = root(false);
  assert.deepEqual([plain.browserRoots, plain.serverRoots], [['apps/web/src'], ['apps/api']]);
  const next = root(true);
  assert.deepEqual(next.browserRoots, []);
  assert.match(next.rootNotes.join(), /apps\/web.*next/);
});

test('không có thư mục nào mang tên đó: để trống, không có gì phải nói', () => {
  assert.deepEqual(roots({ 'src/a.ts': SERVER }), { browserRoots: [], serverRoots: [], notes: '' });
});

const tsconfig = (files) => {
  const { config, notes } = buildConfig(detectRepo(target({ 'package.json': packageJson(), 'src/a.ts': 'x', ...files })));
  return { chosen: config.packages[0].tsconfig, notes: notes.join('\n') };
};
const REFS = (...paths) => `{\n  // chỉ trỏ đi\n  "files": [],\n  "references": [${paths.map((p) => `{ "path": "${p}" }`).join(', ')},],\n}`;

test('tsconfig chỉ có references: chọn tệp con có compilerOptions và chứa src', () => {
  const app = { compilerOptions: { strict: true }, include: ['src'] };
  const node = { compilerOptions: { strict: true }, include: ['vite.config.ts'] };
  assert.equal(tsconfig({ 'tsconfig.json': REFS('./tsconfig.node.json', './tsconfig.web.json'), 'tsconfig.web.json': app, 'tsconfig.node.json': node }).chosen, 'tsconfig.web.json');
  assert.equal(tsconfig({ 'tsconfig.json': REFS('./con'), 'con/tsconfig.json': { ...app, include: ['../src/**/*'] } }).chosen, 'con/tsconfig.json');
});

test('tsconfig chỉ có references mà không rõ tệp con nào: không đoán, báo người dùng', () => {
  const app = { compilerOptions: { strict: true }, include: ['src'] };
  const two = tsconfig({ 'tsconfig.json': REFS('./a.json', './b.json'), 'a.json': app, 'b.json': app });
  assert.equal(two.chosen, undefined);
  assert.match(two.notes, /tsconfig.*a\.json, b\.json/);
  assert.match(tsconfig({ 'tsconfig.json': REFS('./khong-co.json') }).notes, /tsconfig/);
});

test('tsconfig có compilerOptions thật thì dùng, kể cả có chú thích, extends hay references', () => {
  for (const text of ['{ /* x */ "compilerOptions": { "strict": true, }, }', '{ "extends": "./goc.json" }', '{ "compilerOptions": { "strict": true }, "references": [{ "path": "./x" }] }']) {
    assert.equal(tsconfig({ 'tsconfig.json': text }).chosen, 'tsconfig.json', text);
  }
});

const SAMPLE_READY = packageJson({ dependencies: { hono: '1', react: '1' } });
const REAL = { compilerOptions: { strict: true } };

test('mẫu có tệp ngoài tính năng: trùng một tệp bất kỳ là không chép tệp nào, nói rõ tệp nào trùng', async () => {
  const root = target({ 'package.json': SAMPLE_READY, 'tsconfig.json': REAL, 'vitest.config.ts': 'của tôi\n' });
  const { text, exitCode } = await runInit({ root, sourceDir: fakeKit(), apply: true });
  assert.equal(exitCode, 0);
  assert.match(text, /không chép tính năng mẫu vì repo đã có vitest\.config\.ts/);
  assert.ok(!fs.existsSync(path.join(root, 'src')));
  assert.equal(fs.readFileSync(path.join(root, 'vitest.config.ts'), 'utf8'), 'của tôi\n');
});

test('tsconfig không có compilerOptions thật: không chép mẫu, nói rõ', async () => {
  const root = target({ 'package.json': SAMPLE_READY, 'tsconfig.json': '{}' });
  const { text } = await runInit({ root, sourceDir: fakeKit(), apply: true });
  assert.match(text, /không chép tính năng mẫu vì tsconfig/);
  assert.ok(!fs.existsSync(path.join(root, 'src')));
});

test('chép mẫu thì serverRoots nhận theo tệp của mẫu', async () => {
  const root = target({ 'package.json': SAMPLE_READY, 'tsconfig.json': REAL });
  await runInit({ root, sourceDir: fakeKit(), apply: true });
  const config = JSON.parse(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  assert.deepEqual([config.browserRoots, config.serverRoots], [[], ['src/server']]);
});
