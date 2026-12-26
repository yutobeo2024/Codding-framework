// Cài đặt phần bằng chứng: repo mới đủ gói thì có sẵn, còn lại thì để trống và chỉ cách bật.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { parseConfig } from '../core/lib/config.mjs';
import { runInit } from '../init/init.mjs';
import { write } from './helpers.mjs';
import { EVIDENCE_SAMPLE, fakeKit, packageJson, snapshot, target } from './init-helpers.mjs';

const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const config = (root) => JSON.parse(read(root, 'harness.json'));
const install = (root, sourceDir, extra = {}) => runInit({ root, sourceDir, apply: true, ...extra });
const TSCONFIG = { compilerOptions: { strict: true }, include: ['src'] };
const READY = { 'package.json': packageJson({ dependencies: { hono: '1', react: '1', vite: '8' } }), 'tsconfig.json': TSCONFIG };
const RUNNING = { ...READY, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/cu-${i}.ts`, 'export {};\n'])) };

test('repo mới đủ gói: chép bằng chứng mẫu, khai evidence, bỏ qua thư mục kết quả, CLAUDE.md thêm đúng một dòng', async () => {
  const root = target({ ...READY, '.gitignore': 'node_modules/' });
  const kit = fakeKit();
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 0, text);
  for (const [p, content] of Object.entries(EVIDENCE_SAMPLE)) assert.equal(read(root, p), content);
  assert.deepEqual(config(root).evidence, { command: 'npx --no-install playwright test', screens: ['may-tinh', 'dien-thoai'] });
  assert.deepEqual(parseConfig(read(root, 'harness.json')).errors, []);
  assert.match(read(root, '.gitignore'), /^node_modules\/\n(#.*\n)bang-chung\/ket-qua\/\n$/);
  const lines = read(root, 'CLAUDE.md').split('\n').filter((l) => /bang-chung|--evidence/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /bang-chung\/ghi-chu.*--evidence/);
  assert.match(text, /npm install -D dependency-cruiser "@playwright\/test@\^1\.66\.0"/);
  assert.match(text, /tsconfig\.json.*bang-chung/);
  assert.deepEqual((await install(root, kit)).ops, [], 'chạy lần hai không đổi gì');
});

test('gỡ ra: .gitignore về như cũ, ví dụ và kịch bản ở lại vì là của ứng dụng, nói rõ chúng cần harness/', async () => {
  const root = target({ ...READY, '.gitignore': 'node_modules/\n' });
  const kit = fakeKit();
  await install(root, kit);
  const { text } = await install(root, kit, { remove: true });
  assert.equal(read(root, '.gitignore'), 'node_modules/\n');
  assert.ok(fs.existsSync(path.join(root, 'bang-chung/ghi-chu/vi-du.md')));
  assert.match(text, /bang-chung.*harness\//);
  const bare = target(READY);
  await install(bare, kit);
  await install(bare, kit, { remove: true });
  assert.ok(!fs.existsSync(path.join(bare, '.gitignore')), 'tệp do init tạo thì biến mất');
});

test('repo mới đã có vỏ app riêng, hoặc thiếu gói: vẫn chép tính năng mẫu, không chép bằng chứng, chỉ cách bật', async () => {
  const own = target({ ...READY, 'index.html': 'của tôi\n' });
  const a = await install(own, fakeKit());
  assert.equal(read(own, 'index.html'), 'của tôi\n');
  assert.equal(config(own).exampleFeature, 'src/features/ghi-chu');
  assert.equal(config(own).evidence, null);
  assert.ok(!fs.existsSync(path.join(own, 'bang-chung')) && !fs.existsSync(path.join(own, '.gitignore')));
  assert.match(a.text, /Bằng chứng chạy thật: chưa bật.*index\.html/);
  assert.doesNotMatch(read(own, 'CLAUDE.md'), /--evidence/);
  const lacking = target({ ...READY, 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }) });
  const b = await install(lacking, fakeKit());
  assert.equal(config(lacking).evidence, null);
  assert.match(b.text, /Bằng chứng chạy thật: chưa bật.*vite/);
});

test('repo đang chạy: không thêm gói hay tệp nào, in cách bật theo hai PR và nhắc giới hạn bộ test đơn vị', async () => {
  const root = target(RUNNING);
  const { text } = await install(root, fakeKit());
  assert.equal(config(root).evidence, null);
  assert.ok(!fs.existsSync(path.join(root, 'bang-chung')));
  assert.match(text, /PR thứ nhất.*npm install -D "@playwright\/test@\^1\.66\.0".*PR thứ hai/s);
  assert.match(text, /bộ test đơn vị/);
  assert.match(text, /chỉ có giao diện.*examples\/chi-giao-dien\/try\.mjs.*POST \/__thu\/lam-lai/);
  assert.ok(fs.existsSync(new URL('../examples/chi-giao-dien/try.mjs', import.meta.url)));
  assert.doesNotMatch(text.split('Việc bạn cần làm tay:')[1] ?? '', /playwright/, 'không bắt cài thứ repo chưa dùng');
});

test('repo đã tự khai evidence: giữ nguyên, thêm thư mục kết quả vào .gitignore, không nhắc cách bật nữa', async () => {
  const root = target(RUNNING);
  const kit = fakeKit();
  await install(root, kit);
  write(root, { 'harness.json': { ...config(root), evidence: { dir: 'nghiem-thu', command: 'npx playwright test', screens: ['may-tinh'] } } });
  const before = read(root, 'harness.json');
  const { text } = await install(root, kit);
  assert.equal(read(root, 'harness.json'), before);
  assert.match(read(root, '.gitignore'), /^nghiem-thu\/ket-qua\/$/m);
  assert.doesNotMatch(text, /chưa bật/);
  await install(root, kit, { remove: true });
  assert.ok(!snapshot(root)['.gitignore']);
});

test('nâng cấp từ bản chưa có phép kiểm bằng chứng: nói rõ PR này chưa chạy bằng chứng nào', async () => {
  const root = target(RUNNING);
  await install(root, fakeKit());
  const record = JSON.parse(read(root, 'harness/installed.json'));
  write(root, { 'harness/installed.json': { ...record, files: record.files.filter((f) => f !== 'harness/rules/evidence.mjs') } });
  const { text } = await install(root, fakeKit());
  assert.match(text, /PR nâng cấp này.*chưa chạy bằng chứng/);
  assert.doesNotMatch((await install(root, fakeKit())).text, /PR nâng cấp này/);
});
