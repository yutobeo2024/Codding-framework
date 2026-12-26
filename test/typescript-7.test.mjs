// Quét ranh giới bằng TypeScript 7 thật, so với TypeScript 6 của app mẫu trên cùng một bộ lỗi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import boundaries, { collectViolations } from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { configOf, featureRepo, runRule } from './feature-repo.mjs';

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

test('TypeScript 7 thật, code sạch: xanh, không có ghi chú', async () => {
  const root = featureRepo(MODERN, { modules: 'ts7' });
  for (const rule of [boundaries, browserSafe]) assert.deepEqual(shape(await runRule(rule, root)), ['ok', [], []], rule.id);
});
