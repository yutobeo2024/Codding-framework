// Quét ranh giới bằng TypeScript 7 thật, so với TypeScript 6 của app mẫu trên cùng một bộ lỗi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { findTool } from '../core/lib/depcruise.mjs';
import boundaries, { collectViolations } from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { configOf, featureRepo, runRule } from './feature-repo.mjs';
import { tmpDir, write } from './helpers.mjs';

const ORDERS = 'features/orders/data/orders';
const BAD = {
  'src/features/stock/api/routes.ts': `import { listOrders } from '../../orders/data/orders.ts';\nexport const stockRoutes = { listOrders };\n`,
  'src/old-type.ts': `import type { Order } from './${ORDERS}.ts';\nexport type X = Order;\n`,
  'src/old-alias.ts': `import { listOrders } from '@/${ORDERS}';\nexport const b = listOrders;\n`,
  'src/old-dynamic.ts': `export const c = () => import('./${ORDERS}.ts');\n`,
  'src/old-export.ts': "export * from './features/orders/ui/OrderButton.js';\n",
  // Màn hình kéo mã máy chủ vào gói; dòng chỉ lấy kiểu thì không tính.
  'src/features/orders/ui/OrderButton.tsx': "import type { Order } from '../data/orders.ts';\nimport { listOrders } from '../data/orders.ts';\nexport const OrderButton = ({ o }: { o: Order }) => <button>{o.id}{listOrders().length}</button>;\n",
};
// Cú pháp công cụ cũ hay vấp: tệp không đọc được phải đỏ, không được im lặng bỏ qua.
const MODERN = {
  'src/features/stock/data/modern.ts': "export enum Kind { A = 'a' }\nexport const pick = <const T,>(x: T) => x;\nexport const k = { a: 1 } satisfies Record<string, number>;\nexport class Box { accessor n = 1; #x = 2; get x() { return this.#x; } }\n",
};
const versionOf = (root, name) => JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version;
const shape = (r) => [r.status, r.findings.map((f) => `${f.file}:${f.line ?? ''}`).sort(), r.notes.map((n) => n.message)];

test('TypeScript 7 thật: bắt đủ các lỗi ranh giới, trùng từng dòng với TypeScript 6', async () => {
  const [six, seven] = ['all', 'ts7'].map((modules) => featureRepo({ ...BAD, ...MODERN }, { modules }));
  assert.match(versionOf(seven, 'typescript'), /^7\./);
  assert.match(versionOf(six, 'typescript'), /^6\./);
  const results = {};
  for (const rule of [boundaries, browserSafe]) {
    results[rule.id] = shape(await runRule(rule, seven));
    assert.deepEqual(results[rule.id], shape(await runRule(rule, six)), rule.id);
  }
  assert.deepEqual(results.boundaries.slice(0, 2), ['fail', [
    'src/features/stock/api/routes.ts:1', 'src/old-alias.ts:1', 'src/old-dynamic.ts:1', 'src/old-export.ts:1', 'src/old-type.ts:1',
  ]]);
  assert.equal(results['browser-safe'][0], 'fail', 'màn hình import mã máy chủ');
  const measure = (root) => collectViolations({ root, config: configOf(root) });
  assert.deepEqual(await measure(seven), await measure(six), 'init đo hiện trạng cũng như nhau');
});

test('TypeScript 7 cài thiếu gói của hệ máy, màn hình toàn .jsx: chưa kiểm, không xanh giả', async () => {
  const files = {
    'src/web/App.jsx': "import { x } from '../shared/x.ts';\nexport const App = () => <p>{x}</p>;\n",
    'src/shared/x.ts': "import { db } from '../server/db.ts';\nexport const x = db;\n",
    'src/server/db.ts': 'export const db = 1;\n',
  };
  const config = { featureRoots: [], browserRoots: ['src/web'], serverRoots: ['src/server'] };
  assert.equal((await runRule(browserSafe, featureRepo(files, { config, modules: 'ts7' }))).status, 'fail', 'cài đủ thì bắt được');
  const root = featureRepo(files, { config, modules: 'none' });
  // Chép thật chứ không liên kết: gói liên kết vẫn tìm thấy phần còn thiếu ở chỗ gốc.
  const from = fileURLToPath(new URL('./typescript-7/node_modules/', import.meta.url));
  fs.cpSync(from, path.join(root, 'node_modules'), { recursive: true, filter: (p) => !/[\\/]node_modules[\\/](?:@typescript|\.bin)(?:[\\/]|$)/.test(p) });
  const r = await runRule(browserSafe, root);
  assert.equal(r.status, 'unchecked');
  assert.match(r.reason, /TypeScript 7\.1\.2.*Cài lại.*--omit=optional.*dependency-cruiser@18/);
});

test('repo không cài gói typescript, màn hình .jsx dẫn tới tệp .ts: chưa kiểm; toàn JavaScript thì vẫn kiểm được', async () => {
  const config = { featureRoots: [], browserRoots: ['src/web'], serverRoots: ['src/server'] };
  const scanWith = async (specifier, shared, more = {}) => {
    const root = featureRepo({
      'src/web/App.jsx': `import { x } from '${specifier}';\nexport const App = () => <p>{x}</p>;\n`,
      [shared]: "import { db } from '../server/db.js';\nexport const x = db;\n", 'src/server/db.js': 'export const db = 1;\n', ...more,
    }, { config, modules: 'none' });
    const from = fileURLToPath(new URL('./typescript-7/node_modules/', import.meta.url));
    fs.cpSync(from, path.join(root, 'node_modules'), { recursive: true, filter: (p) => !/[\\/]node_modules[\\/](?:@typescript|typescript|\.bin)(?:[\\/]|$)/.test(p) });
    return runRule(browserSafe, root);
  };
  for (const specifier of ['../shared/x.ts', '../shared/x']) {
    const r = await scanWith(specifier, 'src/shared/x.ts');
    assert.equal(r.status, 'unchecked', specifier);
    assert.match(r.reason, /chưa cài gói typescript/);
  }
  const alias = await scanWith('@/shared/x', 'src/shared/x.ts');
  assert.deepEqual([alias.status, alias.notes.map((n) => `${n.file}:${n.line}`)], ['ok', ['src/web/App.jsx:1']], 'bí danh không lần ra: người xem phải thấy');
  const plain = { 'src/web/vite-env.d.ts': 'declare const X: string;\n', 'src/web/anh.jsx': "import logo from '/logo.svg';\nimport I from '~icons/a/b';\nexport const a = [logo, I];\n" };
  const js = await scanWith('../shared/x.js', 'src/shared/x.js', plain);
  assert.deepEqual([js.status, js.notes], ['fail', []], 'JavaScript thuần vẫn bắt được; .d.ts, ảnh, biểu tượng không gây kêu oan');
});

test('nhiều package có nhiều bản công cụ: dùng bản đọc được TypeScript của repo; gói cài hỏng thì nói rõ', () => {
  const pkg = (version) => JSON.stringify({ version });
  const root = tmpDir('nhieu-goi');
  const config = { packages: [{ path: '.' }, { path: 'web' }] };
  write(root, { 'node_modules/dependency-cruiser/package.json': pkg('17.4.3'), 'web/node_modules/dependency-cruiser/package.json': pkg('18.9.1'), 'web/node_modules/typescript/package.json': pkg('7.1.2') });
  assert.equal(findTool(root, config).tool, path.join(root, 'web/node_modules/dependency-cruiser'));
  write(root, { 'web/node_modules/typescript/package.json': '{}' });
  assert.match(findTool(root, config).reason, /web\/node_modules\/typescript cài hỏng/);
});

test('TypeScript 7 thật, code sạch: xanh, không có ghi chú', async () => {
  const root = featureRepo(MODERN, { modules: 'ts7' });
  for (const rule of [boundaries, browserSafe]) assert.deepEqual(shape(await runRule(rule, root)), ['ok', [], []], rule.id);
});
