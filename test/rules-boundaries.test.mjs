import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import boundaries, { collectViolations } from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { KNOWN_FILE } from '../core/lib/known-violations.mjs';
import { commitAll, tmpDir, write } from './helpers.mjs';
import { configOf, featureRepo, runRule } from './feature-repo.mjs';

const INSIDE = 'src/features/orders/data/orders.ts';
const bad = { 'src/features/stock/api/routes.ts': `import { listOrders } from '../../orders/data/orders.ts';\nexport const stockRoutes = { listOrders };\n` };
const violation = { rule: 'boundaries', from: 'src/features/stock/api/routes.ts', to: INSIDE };
const failed = (r) => r.findings.map((f) => `${f.file}:${f.line ?? ''}`);

test('gọi nhau qua cửa máy chủ và cửa giao diện: xanh',async () => {
  const root = featureRepo({
    'src/features/stock/api/routes.ts': "import { orderRoutes } from '../../orders/index.ts';\nexport const stockRoutes = { orderRoutes };\n",
    'src/features/stock/ui/StockPage.tsx': "import { OrderButton } from '../../orders/ui/index.ts';\nexport const StockPage = () => <OrderButton />;\n",
  });
  const r = await runRule(boundaries, root);
  assert.deepEqual([r.status, r.findings, r.notes], ['ok', [], []]);
});

test('import thẳng vào ruột tính năng khác: đỏ, có dòng và cách sửa',async () => {
  const r = await runRule(boundaries, featureRepo(bad));
  assert.equal(r.status, 'fail');
  assert.deepEqual(failed(r), ['src/features/stock/api/routes.ts:1']);
  assert.match(r.findings[0].message, /bên trong tính năng src\/features\/orders/);
  assert.match(r.findings[0].fix, /orders\/index\.ts.*orders\/ui\/index\.ts/);
});

test('code cũ ngoài tính năng, import type, bí danh, import động, xuất lại: đều bị bắt',async () => {
  const r = await runRule(boundaries, featureRepo({
    'src/old-a.ts': `export const a = 1;\nimport type { Order } from './features/orders/data/orders.ts';\nexport type X = Order;\n`,
    'src/old-b.ts': "import { listOrders } from '@/features/orders/data/orders';\nexport const b = listOrders;\n",
    'src/old-c.ts': "export const c = () => import('./features/orders/data/orders.ts');\n",
    'src/old-d.ts': "export * from './features/orders/ui/OrderButton.js';\n",
    'src/old-e.cjs': "module.exports = require('./features/orders/api/routes.ts');\n",
  }));
  assert.deepEqual(failed(r).sort(), ['src/old-a.ts:2', 'src/old-b.ts:1', 'src/old-c.ts:1', 'src/old-d.ts:1', 'src/old-e.cjs:1']);
});

test('mã chạy thật import từ tệp test: đỏ, chỉ cách chuyển ra tệp nguồn riêng; test import test thì được',async () => {
  const root = featureRepo({
    'src/shared/tien.test.ts': "export const dinhDang = (n: number) => `${n} đ`;\nit('a', () => { expect(dinhDang(1)).toBe('1 đ'); });\n",
    'src/features/orders/ui/LoanList.tsx': "import { dinhDang } from '../../../shared/tien.test.ts';\nexport const LoanList = () => <p>{dinhDang(1)}</p>;\n",
    'src/features/orders/ui/LoanList.test.tsx': "import { dinhDang } from '../../../shared/tien.test.ts';\nit('b', () => { expect(dinhDang(2)).toBe('2 đ'); });\n",
  });
  const r = await runRule(boundaries, root);
  assert.equal(r.status, 'fail');
  assert.deepEqual(failed(r), ['src/features/orders/ui/LoanList.tsx:1']);
  assert.match(r.findings[0].message, /tệp test src\/shared\/tien\.test\.ts/);
  assert.match(r.findings[0].fix, /tệp nguồn riêng/);
  assert.deepEqual(await collectViolations({ root, config: configOf(root) }),
    [{ rule: 'boundaries', from: 'src/features/orders/ui/LoanList.tsx', to: 'src/shared/tien.test.ts' }], 'init ghi được vào danh sách vi phạm cũ');
});

test('tên tệp có dấu ngoặc vuông vẫn được quét',async () => {
  const r = await runRule(boundaries, featureRepo({ 'src/features/stock/ui/[id].tsx': `import { listOrders } from '../../orders/data/orders.ts';\nexport const P = () => <p>{listOrders.length}</p>;\n` }));
  assert.deepEqual(failed(r), ['src/features/stock/ui/[id].tsx:1']);
});

test('import trông như trỏ vào repo mà không lần ra được: ghi chú cho người xem',async () => {
  const r = await runRule(boundaries, featureRepo({ 'src/old.ts': "import x from '~/features/orders/data/orders.ts';\nimport y from 'goi-npm-chua-cai';\nexport { x, y };\n" }));
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.notes.map((n) => [n.file, n.line]), [['src/old.ts', 1]]);
});

test('nhiều package, mỗi package một tsconfig có bí danh riêng',async () => {
  const commands = { types: 'x', lint: 'x', test: 'x', testFast: 'x', build: 'x' };
  const tsconfig = { compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', paths: { '#f/*': ['./features/*'] } } };
  const r = await runRule(boundaries, featureRepo({
    'apps/web/tsconfig.app.json': tsconfig,
    'apps/web/features/a/data/a.ts': 'export const a = 1;\n',
    'apps/web/features/b/index.ts': "import { a } from '#f/a/data/a';\nexport const b = a;\n",
  }, { config: { featureRoots: ['./apps/web/features/', 'src/features'], packages: [{ path: 'apps/web', tsconfig: 'tsconfig.app.json', ...commands }] } }));
  assert.deepEqual(failed(r), ['apps/web/features/b/index.ts:1']);
});

test('featureRoots trống: chưa áp dụng; thiếu công cụ hoặc TypeScript 7: chưa kiểm, không xanh giả',async () => {
  for (const rule of [boundaries, browserSafe]) {
    const empty = await runRule(rule, featureRepo(bad, { config: { featureRoots: [] } }));
    assert.equal(empty.status, 'not-applicable');
    assert.match(empty.reason, /ranh giới.*trống/);
    const noTool = await runRule(rule, featureRepo(bad, { modules: 'none' }));
    assert.deepEqual([noTool.status, /dependency-cruiser/.test(noTool.reason)], ['unchecked', true]);
    const ts7 = await runRule(rule, featureRepo(bad, { modules: { typescript: '7.0.2' } }));
    assert.deepEqual([ts7.status, /TypeScript 6/.test(ts7.reason)], ['unchecked', true]);
  }
  await assert.rejects(collectViolations(await repoArgs(featureRepo(bad, { modules: 'none' }))), /chưa đo được/);
});

// Chỉ thử chỗ xét số bản: công cụ mượn của app mẫu vẫn đọc bằng TypeScript 6. Bản 7.1 thật thì thử tay, xem hợp đồng.
test('TypeScript 7.1 với dependency-cruiser từ 18.8: có kiểm; công cụ cũ hơn hoặc bản TypeScript lạ: chưa kiểm, nói rõ cách nâng',async () => {
  const scanned = await runRule(boundaries, featureRepo(bad, { modules: { typescript: '7.1.2' } }));
  assert.deepEqual([scanned.status, failed(scanned)], ['fail', ['src/features/stock/api/routes.ts:1']]);
  assert.equal((await runRule(browserSafe, featureRepo(bad, { modules: { typescript: '7.1.2' } }))).status, 'ok');
  for (const modules of [{ typescript: '7.1.2', cruiser: '17.4.3' }, { typescript: '7.1.2', cruiser: '18.7.2' }, { typescript: '8.0.0' }]) {
    const root = featureRepo(bad, { modules });
    for (const rule of [boundaries, browserSafe]) {
      const r = await runRule(rule, root);
      assert.equal(r.status, 'unchecked', JSON.stringify(modules));
      assert.match(r.reason, new RegExp(`TypeScript ${modules.typescript.replaceAll('.', '\\.')}.*dependency-cruiser@18.*TypeScript 6`));
    }
    await assert.rejects(collectViolations(await repoArgs(root)), (e) => e.unchecked === true);
  }
});

test('số tệp quét được lệch số tệp nguồn, hoặc featureRoots trỏ sai chỗ: đỏ',async () => {
  const unreadable = await runRule(boundaries, featureRepo({ 'src/features/stock/ui/Old.vue': '<template><p/></template>\n' }));
  assert.equal(unreadable.status, 'fail');
  assert.deepEqual(failed(unreadable), ['src/features/stock/ui/Old.vue:']);
  const typo = await runRule(boundaries, featureRepo({}, { config: { featureRoots: ['src/feature'] } }));
  assert.match(typo.findings[0].message, /"src\/feature" ở mục featureRoots.*không có tệp code nào/);
});

test('xóa tính năng cuối cùng: ghi chú nhắc gỡ khỏi harness.json; quên gỡ thì lần sau đỏ, gỡ rồi thì hết đỏ',async () => {
  const root = featureRepo({ 'src/main.ts': 'export const app = {};\n' });
  commitAll(root, 'việc trước');
  fs.renameSync(path.join(root, 'src/features'), path.join(tmpDir('da-xoa'), 'features'));
  const r = await runRule(boundaries, root);
  assert.deepEqual([r.status, r.findings], ['ok', []]);
  assert.match(r.notes[0].message, /src\/features.*vừa hết tệp.*featureRoots trong harness\.json/);

  commitAll(root, 'xóa tính năng');
  commitAll(root, 'việc sau');
  assert.equal((await runRule(boundaries, root)).status, 'fail');
  const stale = configOf(root);
  write(root, { 'harness.json': { ...stale, featureRoots: [] } });
  assert.equal((await runRule(boundaries, root, 'full', stale)).status, 'ok', 'CI vẫn dùng harness.json cũ của nhánh gốc, PR sửa nó không được kẹt');
});

test('bản chưa git add không làm kẹt pre-commit',async () => {
  const root = featureRepo();
  write(root, { 'src/nhap.ts': `import './features/orders/data/orders.ts';\n` });
  assert.equal((await runRule(boundaries, root, 'fast', undefined, true)).status, 'ok');
  assert.equal((await runRule(boundaries, root, 'fast')).status, 'fail');
  assert.equal((await runRule(boundaries, root, 'full')).status, 'fail');
});

const repoArgs = async (root) => ({ root, config: configOf(root) });

test('vi phạm cũ: nằm trong danh sách ở mốc thì là ghi chú, vi phạm mới vẫn đỏ',async () => {
  const root = featureRepo({ ...bad, [KNOWN_FILE]: [violation] });
  assert.deepEqual(await collectViolations(await repoArgs(root)), [violation], 'init sinh đúng danh sách này');
  write(root, { 'src/moi.ts': `import { listOrders } from './features/orders/data/orders.ts';\nexport const m = listOrders;\n` });
  const r = await runRule(boundaries, root);
  assert.deepEqual(failed(r), ['src/moi.ts:1']);
  assert.deepEqual(r.notes.map((n) => n.file), [violation.from]);
});

test('thêm mục vào danh sách vi phạm cũ: đỏ; bớt mục: xanh; mục thừa: nhắc xóa',async () => {
  const root = featureRepo({ [KNOWN_FILE]: [] });
  commitAll(root, 'đã có mốc');
  write(root, { ...bad, [KNOWN_FILE]: [violation] });
  const added = await runRule(boundaries, root);
  assert.deepEqual(failed(added), [`${KNOWN_FILE}:`, `${violation.from}:1`]);

  const listed = featureRepo({ ...bad, [KNOWN_FILE]: [violation] });
  write(listed, { [violation.from]: 'export const stockRoutes = {};\n' });
  const stale = await runRule(boundaries, listed);
  assert.equal(stale.status, 'ok');
  assert.match(stale.notes[0].message, /xóa mục này/);
  write(listed, { [KNOWN_FILE]: [] });
  assert.deepEqual((await runRule(boundaries, listed)).notes, []);
});

test('lần đầu bật luật thì danh sách hiện trạng được nhận; danh sách sai định dạng thì báo lỗi',async () => {
  const root = featureRepo(bad, { config: { featureRoots: [] } });
  commitAll(root, 'chưa bật');
  const config = JSON.parse(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  write(root, { 'harness.json': { ...config, featureRoots: ['src/features'] }, [KNOWN_FILE]: [violation] });
  assert.equal((await runRule(boundaries, root)).status, 'ok');
  write(root, { [KNOWN_FILE]: [{ ...violation, rule: 'boundary' }] });
  await assert.rejects(runRule(boundaries, root), /known-violations\.json phải là danh sách/);
});
