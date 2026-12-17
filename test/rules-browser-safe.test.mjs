import { test } from 'node:test';
import assert from 'node:assert/strict';

import browserSafe from '../core/rules/browser-safe.mjs';
import boundaries, { collectViolations } from '../core/rules/boundaries.mjs';
import { KNOWN_FILE } from '../core/lib/known-violations.mjs';
import { write } from './helpers.mjs';
import { configOf, featureRepo, runRule, skip } from './feature-repo.mjs';

const PAGE = 'src/features/stock/ui/StockPage.tsx';
const page = (imports, body = 'null') => ({ [PAGE]: `${imports}\nexport const StockPage = () => ${body};\n` });
const chains = (r) => r.findings.map((f) => f.message.split(': ')[1]);

test('giao diện chỉ dùng giao diện của mình và cửa giao diện của tính năng khác: xanh', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { OrderButton } from '../../orders/ui/index.ts';", '<OrderButton />')));
  assert.deepEqual([r.status, r.findings], ['ok', []]);
});

test('import thẳng api/ hoặc data/ của chính mình: đỏ, chỉ đúng dòng và cách sửa', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { x } from './x.ts';\nimport { stockRoutes } from '../api/routes.ts';", '<p>{String(stockRoutes) + x}</p>')));
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.findings.map((f) => [f.file, f.line]), [[PAGE, 2]]);
  assert.match(r.findings[0].fix, /import type/);
});

test('đi vòng qua cửa máy chủ: đỏ', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { orderRoutes } from '../../orders/index.ts';", '<p>{String(orderRoutes)}</p>')));
  assert.deepEqual(chains(r), [`${PAGE} -> src/features/orders/index.ts`]);
});

test('đi vòng qua thư mục dùng chung tới data/: đỏ, in cả đường đi', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo({
    ...page("import { helper } from '@/shared/helper';", '<p>{helper}</p>'),
    'src/shared/helper.ts': "export { listOrders as helper } from './deep.ts';\n",
    'src/shared/deep.ts': "export * from '../features/orders/data/orders.ts';\n",
  }));
  assert.deepEqual(chains(r), [`${PAGE} -> src/shared/helper.ts -> src/shared/deep.ts -> src/features/orders/data/orders.ts`]);
});

test('import type: xanh', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo(page("import type { Order } from '../../orders/data/orders.ts';\nexport type Row = Order;")));
  assert.equal(r.status, 'ok');
});

test('import { type X } khi bật verbatimModuleSyntax: đỏ, vì vẫn kéo mã máy chủ theo', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { type Order } from '../../orders/data/orders.ts';\nexport type Row = Order;")));
  assert.deepEqual(chains(r), [`${PAGE} -> src/features/orders/data/orders.ts`]);
});

test('worker và tài nguyên của Vite: worker kéo mã máy chủ thì đỏ, ảnh và css không làm nhiễu', { skip }, async () => {
  const files = {
    ...page("import './page.css';\nimport logo from './logo.svg?react';\nimport Job from './job.ts?worker';\nexport { logo, Job };"),
    'src/features/stock/ui/page.css': 'p { margin: 0 }\n',
    'src/features/stock/ui/logo.svg': '<svg/>\n',
    'src/features/stock/ui/job.ts': "import { stockRoutes } from '../api/routes.ts';\nexport const job = stockRoutes;\n",
  };
  const root = featureRepo(files);
  assert.deepEqual((await runRule(browserSafe, root)).findings.map((f) => f.file), ['src/features/stock/ui/job.ts']);
  assert.deepEqual((await runRule(boundaries, root)).notes, []);
});

test('tsconfig chỉ trỏ sang project khác: báo lỗi, vì không biết cách biên dịch thì import { type X } sẽ lọt', { skip }, async () => {
  const root = featureRepo({ 'tsconfig.json': { files: [], references: [{ path: './tsconfig.app.json' }] }, 'tsconfig.app.json': { compilerOptions: {} } });
  await assert.rejects(runRule(browserSafe, root), /tsconfig\.json chỉ trỏ sang project khác/);
});

test('import động và tệp test trong ui/: động thì đỏ, test thì không tính vì không vào gói', { skip }, async () => {
  const r = await runRule(browserSafe, featureRepo({
    ...page("export const load = () => import('../api/routes.ts');"),
    'src/features/stock/ui/StockPage.test.tsx': "import { stockRoutes } from '../index.ts';\nvoid stockRoutes;\n",
  }));
  assert.deepEqual(r.findings.map((f) => f.file), [PAGE]);
});

test('vi phạm cũ trong danh sách thành ghi chú; init đo được cả hai luật', { skip }, async () => {
  const files = page("import { listOrders } from '../../orders/data/orders.ts';", '<p>{listOrders.length}</p>');
  const root = featureRepo(files);
  const list = await collectViolations({ root, config: configOf(root) });
  assert.deepEqual(list.map((v) => v.rule), ['boundaries', 'browser-safe']);
  const known = featureRepo({ ...files, [KNOWN_FILE]: list });
  const r = await runRule(browserSafe, known);
  assert.deepEqual([r.status, r.notes.length], ['ok', 1]);
  write(known, { 'src/features/stock/ui/New.tsx': "import { stockRoutes } from '../api/routes.ts';\nexport const n = stockRoutes;\n" });
  assert.deepEqual((await runRule(browserSafe, known)).findings.map((f) => f.file), ['src/features/stock/ui/New.tsx']);
});
