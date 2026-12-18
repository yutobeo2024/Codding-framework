import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import browserSafe from '../core/rules/browser-safe.mjs';
import boundaries, { collectViolations } from '../core/rules/boundaries.mjs';
import { KNOWN_FILE } from '../core/lib/known-violations.mjs';
import { commitAll, tmpDir, write } from './helpers.mjs';
import { configOf, featureRepo, runRule } from './feature-repo.mjs';

const PAGE = 'src/features/stock/ui/StockPage.tsx';
const page = (imports, body = 'null') => ({ [PAGE]: `${imports}\nexport const StockPage = () => ${body};\n` });
const chains = (r) => r.findings.map((f) => f.message.split(': ')[1]);

test('giao diện chỉ dùng giao diện của mình và cửa giao diện của tính năng khác: xanh',async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { OrderButton } from '../../orders/ui/index.ts';", '<OrderButton />')));
  assert.deepEqual([r.status, r.findings], ['ok', []]);
});

test('import thẳng api/ hoặc data/ của chính mình: đỏ, chỉ đúng dòng và cách sửa',async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { x } from './x.ts';\nimport { stockRoutes } from '../api/routes.ts';", '<p>{String(stockRoutes) + x}</p>')));
  assert.equal(r.status, 'fail');
  assert.deepEqual(r.findings.map((f) => [f.file, f.line]), [[PAGE, 2]]);
  assert.match(r.findings[0].fix, /import type/);
});

test('đi vòng qua cửa máy chủ: đỏ',async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { orderRoutes } from '../../orders/index.ts';", '<p>{String(orderRoutes)}</p>')));
  assert.deepEqual(chains(r), [`${PAGE} -> src/features/orders/index.ts`]);
});

test('đi vòng qua thư mục dùng chung tới data/: đỏ, in cả đường đi',async () => {
  const r = await runRule(browserSafe, featureRepo({
    ...page("import { helper } from '@/shared/helper';", '<p>{helper}</p>'),
    'src/shared/helper.ts': "export { listOrders as helper } from './deep.ts';\n",
    'src/shared/deep.ts': "export * from '../features/orders/data/orders.ts';\n",
  }));
  assert.deepEqual(chains(r), [`${PAGE} -> src/shared/helper.ts -> src/shared/deep.ts -> src/features/orders/data/orders.ts`]);
});

test('import type: xanh',async () => {
  const r = await runRule(browserSafe, featureRepo(page("import type { Order } from '../../orders/data/orders.ts';\nexport type Row = Order;")));
  assert.equal(r.status, 'ok');
});

test('import { type X } khi bật verbatimModuleSyntax: đỏ, vì vẫn kéo mã máy chủ theo',async () => {
  const r = await runRule(browserSafe, featureRepo(page("import { type Order } from '../../orders/data/orders.ts';\nexport type Row = Order;")));
  assert.deepEqual(chains(r), [`${PAGE} -> src/features/orders/data/orders.ts`]);
});

test('worker và tài nguyên của Vite: worker kéo mã máy chủ thì đỏ, ảnh và css không làm nhiễu',async () => {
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

test('tsconfig chỉ trỏ sang project khác: báo lỗi, vì không biết cách biên dịch thì import { type X } sẽ lọt',async () => {
  const root = featureRepo({ 'tsconfig.json': { files: [], references: [{ path: './tsconfig.app.json' }] }, 'tsconfig.app.json': { compilerOptions: {} } });
  await assert.rejects(runRule(browserSafe, root), /tsconfig\.json chỉ trỏ sang project khác/);
});

test('import động và tệp test trong ui/: động thì đỏ, test thì không tính vì không vào gói',async () => {
  const r = await runRule(browserSafe, featureRepo({
    ...page("export const load = () => import('../api/routes.ts');"),
    'src/features/stock/ui/StockPage.test.tsx': "import { stockRoutes } from '../index.ts';\nvoid stockRoutes;\n",
  }));
  assert.deepEqual(r.findings.map((f) => f.file), [PAGE]);
});

// Thư mục web và máy chủ nằm ngoài các tính năng.
const ROOTS = { browserRoots: ['src/web'], serverRoots: ['src/server'] };
const MAIN = 'src/web/main.tsx';
const SERVER = {
  'src/server/db.ts': 'export type Row = { id: number };\nexport const db = {};\n',
  'src/shared/rows.ts': "export { db } from '../server/db.ts';\nexport type { Row } from '../server/db.ts';\n",
  [MAIN]: "import { StockPage } from '../features/stock/ui/index.ts';\nexport const app = <StockPage />;\n",
};
const webRepo = (files, config = {}) => featureRepo({ ...SERVER, ...files }, { config: { ...ROOTS, ...config } });

test('trang web ngoài tính năng import cửa máy chủ: đỏ',async () => {
  const r = await runRule(browserSafe, webRepo({ [MAIN]: "import { orderRoutes } from '../features/orders/index.ts';\nexport const app = orderRoutes;\n" }));
  assert.deepEqual(chains(r), [`${MAIN} -> src/features/orders/index.ts`]);
});

test('trang web đi vòng qua thư mục dùng chung tới thư mục máy chủ: đỏ',async () => {
  const r = await runRule(browserSafe, webRepo({ [MAIN]: "import { db } from '../shared/rows.ts';\nexport const app = db;\n" }));
  assert.deepEqual(chains(r), [`${MAIN} -> src/shared/rows.ts -> src/server/db.ts`]);
});

test('ui/ của tính năng import thư mục máy chủ: đỏ',async () => {
  const r = await runRule(browserSafe, webRepo(page("import { db } from '../../../server/db.ts';", '<p>{String(db)}</p>')));
  assert.deepEqual(chains(r), [`${PAGE} -> src/server/db.ts`]);
});

test('chỉ import type qua cả ba đường đó: xanh; test và tệp khai kiểu của trang web không làm nhiễu',async () => {
  const r = await runRule(browserSafe, webRepo({
    ...page("import type { Row } from '../../../server/db.ts';\nexport type R = Row;"),
    [MAIN]: "import type { orderRoutes } from '../features/orders/index.ts';\nimport type { Row } from '../shared/rows.ts';\nexport type X = [typeof orderRoutes, Row];\n",
    'src/web/main.test.ts': "import { db } from '../server/db.ts';\nvoid db;\n",
    'src/web/env.d.ts': "declare module '*.svg';\n",
  }));
  assert.deepEqual([r.status, r.findings, r.notes], ['ok', [], []]);
});

test('không có tính năng nào vẫn giữ được ranh giới web và máy chủ',async () => {
  const files = { [MAIN]: "import { db } from '../server/db.ts';\nexport const app = db;\n" };
  const root = webRepo(files, { featureRoots: [] });
  assert.deepEqual(chains(await runRule(browserSafe, root)), [`${MAIN} -> src/server/db.ts`]);
  assert.equal((await runRule(boundaries, root)).status, 'not-applicable');
  assert.deepEqual(await collectViolations({ root, config: configOf(root) }), [{ rule: 'browser-safe', from: MAIN, to: 'src/server/db.ts' }]);
  const noTarget = await runRule(browserSafe, webRepo(files, { featureRoots: [], serverRoots: [] }));
  assert.match(noTarget.notes[0].message, /chưa khai serverRoots/);
});

test('thư mục lồng nhau: khai hẹp hơn thắng; trỏ sai chỗ hoặc khai cả hai bên: đỏ',async () => {
  const bad = { [MAIN]: "import { db } from '../server/db.ts';\nexport const app = db;\n" };
  for (const roots of [{ browserRoots: ['src'], serverRoots: ['./src/server/'] }, { browserRoots: ['src/web'], serverRoots: ['src'] }]) {
    assert.ok(chains(await runRule(browserSafe, webRepo(bad, roots))).includes(`${MAIN} -> src/server/db.ts`), JSON.stringify(roots));
  }
  for (const roots of [{ browserRoots: ['src/wed'] }, { serverRoots: ['src/sever'] }]) {
    assert.match((await runRule(browserSafe, webRepo({}, roots))).findings[0].message, /không có tệp code nào/);
  }
  assert.match((await runRule(browserSafe, webRepo({}, { serverRoots: ['src/web', 'src/server'] }))).findings[0].message, /khai ở cả/);
});

test('thay đổi này vừa dọn hết thư mục web và máy chủ: ghi chú, không đỏ',async () => {
  const root = webRepo({ 'src/shared/rows.ts': 'export const rows = [];\n' });
  commitAll(root, 'việc trước');
  const away = tmpDir('da-xoa');
  for (const d of ['web', 'server']) fs.renameSync(path.join(root, 'src', d), path.join(away, d));
  const r = await runRule(browserSafe, root);
  assert.deepEqual([r.status, r.findings], ['ok', []]);
  assert.deepEqual(r.notes.map((n) => /browserRoots|serverRoots/.exec(n.message)[0]), ['browserRoots', 'serverRoots']);
});

test('mở rộng phạm vi ở repo đang chạy: vi phạm vừa lọt vào phạm vi thì ghi danh sách được, trong phạm vi cũ thì không',async () => {
  const entry = { rule: 'browser-safe', from: MAIN, to: 'src/server/db.ts' };
  const root = webRepo({ [MAIN]: "import { db } from '../server/db.ts';\nexport const app = db;\n" }, { browserRoots: [], serverRoots: [] });
  const oldConfig = configOf(root);
  write(root, { 'harness.json': { ...oldConfig, ...ROOTS }, [KNOWN_FILE]: [entry] });
  assert.equal((await runRule(browserSafe, root)).status, 'ok');
  assert.equal((await runRule(browserSafe, root, 'full', oldConfig)).status, 'ok', 'CI dùng harness.json của nhánh gốc cũng không kẹt');
  commitAll(root, 'đã mở rộng');
  commitAll(root, 'việc sau'); // ở nhánh chính mốc là commit trước, nên cần thêm một commit
  write(root, { [KNOWN_FILE]: [entry, { ...entry, from: 'src/web/khac.tsx' }] });
  assert.deepEqual((await runRule(browserSafe, root)).findings.map((f) => f.file), [KNOWN_FILE]);
});

test('vi phạm cũ trong danh sách thành ghi chú; init đo được cả hai luật',async () => {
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
