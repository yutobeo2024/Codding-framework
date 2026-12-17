// Vi phạm ranh giới có từ trước: đo khi bất kỳ trường nào trong featureRoots, browserRoots, serverRoots vừa được khai.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runInit } from '../init/init.mjs';
import { commitAll, write } from './helpers.mjs';
import { fakeKit, packageJson, target } from './init-helpers.mjs';

const FEATURE = { rule: 'boundaries', from: 'src/a.ts', to: 'src/features/x/data/b.ts' };
const FEATURE_NEW = { rule: 'boundaries', from: 'src/moi.ts', to: 'src/features/x/data/b.ts' };
const WEB = { rule: 'browser-safe', from: 'src/web/a.ts', to: 'src/server/b.ts' };

/** Bộ khung giả: vi phạm tính năng hiện ra khi khai featureRoots, vi phạm giao diện khi khai đủ hai trường kia. */
const kitWith = (feature, web) => fakeKit({
  violations: `[...(config.featureRoots.length ? ${JSON.stringify(feature)} : []), ...(config.browserRoots.length && config.serverRoots.length ? ${JSON.stringify(web)} : [])]`,
});
const RUNNING = {
  'package.json': packageJson(), 'tsconfig.json': { compilerOptions: { strict: true } },
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/cu-${i}.ts`, 'export {};\n'])),
};
const CLEAR = { 'src/web/a.ts': "import 'react-dom/client';\n", 'src/server/b.ts': "import 'pg';\n" };
const VAGUE = { 'src/web/a.ts': 'export {};\n', 'src/server/b.ts': 'export {};\n' };
const FEATURES = { 'src/features/x/index.ts': 'export {};\n' };

const install = (root, sourceDir) => runInit({ root, sourceDir, apply: true });
const json = (root, p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const KNOWN = 'harness/known-violations.json';
const known = (root) => (fs.existsSync(path.join(root, KNOWN)) ? json(root, KNOWN) : null);
const declare = (root, extra) => write(root, { 'harness.json': { ...json(root, 'harness.json'), ...extra } });
const BOTH = { browserRoots: ['src/web'], serverRoots: ['src/server'] };

test('repo chưa chia tính năng nhưng có src/web và src/server: vi phạm giao diện có sẵn được ghi ngay lúc cài', async () => {
  const root = target({ ...RUNNING, ...CLEAR });
  const { text, exitCode } = await install(root, kitWith([FEATURE], [WEB]));
  assert.equal(exitCode, 0);
  assert.deepEqual(known(root), [WEB]);
  assert.match(text, /1 vi phạm có từ trước/);
});

test('khai thêm hai trường sau khi đã cài: chỉ thêm vi phạm vừa lọt vào phạm vi, không nhận vi phạm tính năng mới', async () => {
  const root = target({ ...RUNNING, ...VAGUE, ...FEATURES });
  await install(root, kitWith([FEATURE], [WEB]));
  assert.deepEqual(known(root), [FEATURE]);
  commitAll(root);
  declare(root, BOTH);
  const kit = kitWith([FEATURE, FEATURE_NEW], [WEB]);
  await install(root, kit);
  assert.deepEqual(known(root), [FEATURE, WEB]);
  assert.deepEqual((await install(root, kit)).ops, []);
});

test('lúc cài không có vi phạm nào, sau đó mới có: chạy lại init không nhận vào, kể cả khi chưa commit', async () => {
  const root = target({ ...RUNNING, ...CLEAR });
  await install(root, kitWith([], []));
  assert.equal(known(root), null);
  await install(root, kitWith([], [WEB]));
  assert.equal(known(root), null);
  commitAll(root);
  await install(root, kitWith([], [WEB]));
  assert.equal(known(root), null);
});

test('thư mục đã khai và commit ở mốc mà chưa đo: check không cho thêm vào danh sách nữa, init cũng không thêm', async () => {
  const root = target({ ...RUNNING, ...VAGUE });
  const kit = kitWith([], [WEB]);
  await install(root, kit);
  declare(root, BOTH);
  commitAll(root);
  commitAll(root, 'commit sau');
  await install(root, kit);
  assert.equal(known(root), null);
});

test('chưa đo được thì không ghi là đã đo: cài công cụ xong chạy lại sẽ đo', async () => {
  const root = target({ ...RUNNING, ...VAGUE, '.gitignore': 'node_modules\n' });
  await install(root, kitWith([], []));
  commitAll(root);
  declare(root, BOTH);
  const broken = await install(root, fakeKit({ violations: "(() => { throw new Error('thiếu công cụ'); })()" }));
  assert.match(broken.text, /npm install -D dependency-cruiser/);
  await install(root, kitWith([], [WEB]));
  assert.deepEqual(known(root), [WEB]);
});
