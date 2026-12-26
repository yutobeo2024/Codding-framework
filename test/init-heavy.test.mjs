// Cài đặt mức Nặng: repo mới đủ gói thì có sẵn, repo đang chạy thì chỉ đề xuất, người quyết.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseConfig } from '../core/lib/config.mjs';
import { runFile } from '../core/lib/run.mjs';
import { runInit } from '../init/init.mjs';
import { commitAll, write } from './helpers.mjs';
import { HEAVY_CONFIG, HEAVY_SAMPLE, fakeKit, packageJson, snapshot, target } from './init-helpers.mjs';

const read = (root, p) => fs.readFileSync(path.join(root, p), 'utf8');
const has = (root, p) => fs.existsSync(path.join(root, p));
const config = (root) => JSON.parse(read(root, 'harness.json'));
const install = (root, sourceDir, extra = {}) => runInit({ root, sourceDir, apply: true, ...extra });
const manual = (text) => text.split('Việc bạn cần làm tay:')[1]?.split('Giới hạn cần biết:')[0] ?? '';
const READY = {
  'package.json': packageJson({ dependencies: { hono: '1', react: '1', pg: '8' } }),
  'tsconfig.json': { compilerOptions: { strict: true }, include: ['src'] },
};
const RUNNING = {
  ...READY, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`src/cu-${i}.ts`, 'export {};\n'])),
  'src/thanh-toan/tinh.ts': 'export {};\n',
};
const HEAVY_LINES = /^# sdlc-harness: .*\n\.harness-moc\/\n# sdlc-harness: .*\n\.stryker-tmp\/\n$/;

test('repo mới đủ gói: chép tệp mẫu của mức Nặng, khai heavy, bỏ qua hai thư mục tạm, nhắc cài công cụ', async () => {
  const root = target(READY);
  const kit = fakeKit();
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 0, text);
  for (const [p, content] of Object.entries(HEAVY_SAMPLE)) assert.equal(read(root, p), content);
  assert.deepEqual(config(root).heavy, { ...HEAVY_CONFIG, mutation: { ...HEAVY_CONFIG.mutation, command: 'npx --no-install stryker run' } });
  assert.deepEqual(parseConfig(read(root, 'harness.json')).errors, []);
  assert.match(read(root, '.gitignore'), HEAVY_LINES);
  assert.match(manual(text), /npm install -D dependency-cruiser "@stryker-mutator\/core@10\.1\.1"/);
  assert.match(manual(text), /tsconfig\.json: thêm "quyen" vào include/);
  assert.doesNotMatch(text, /Cách bật mức Nặng/);
  assert.deepEqual((await install(root, kit)).ops, [], 'chạy lần hai không đổi gì');
});

test('repo mới đã có một tệp trùng, hoặc thiếu gói: không chép tệp nào của mức Nặng, nói rõ vì sao', async () => {
  const own = target({ ...READY, 'quyen/bang.md': 'của tôi\n' });
  const a = await install(own, fakeKit());
  assert.equal(read(own, 'quyen/bang.md'), 'của tôi\n');
  assert.equal(config(own).exampleFeature, 'src/features/ghi-chu');
  assert.equal(config(own).heavy, null);
  assert.ok(!has(own, 'stryker.config.mjs') && !has(own, '.gitignore'));
  assert.match(a.text, /Mức Nặng: .*quyen\/bang\.md/);
  assert.doesNotMatch(manual(a.text), /stryker/);
  const lacking = target({ ...READY, 'package.json': packageJson({ dependencies: { hono: '1', react: '1' } }) });
  const b = await install(lacking, fakeKit());
  assert.equal(config(lacking).heavy, null);
  assert.match(b.text, /Mức Nặng: .*chưa có pg/);
});

test('repo đang chạy: heavy để null, chỉ in đề xuất và cách bật theo hai PR', async () => {
  const root = target(RUNNING);
  const { text } = await install(root, fakeKit());
  assert.equal(config(root).heavy, null);
  assert.ok(!has(root, 'quyen') && !has(root, '.gitignore'));
  assert.match(text, /Tiền.*src\/thanh-toan\/\*\*/);
  assert.match(text, /PR thứ nhất: .*"heavy": \{"paths":\["src\/thanh-toan\/\*\*"\]\}.*PR thứ hai: /);
  assert.match(text, /npm install -D "@stryker-mutator\/core@10\.1\.1"/);
  assert.match(text, /lint bỏ qua \.harness-moc\/ và \.stryker-tmp\//);
  assert.doesNotMatch(manual(text), /stryker/, 'không bắt cài thứ repo chưa dùng');
});

test('đề xuất dán vào harness.json là dùng được; chạy lại init thì thêm .gitignore, không sửa harness.json, không đề xuất nữa', async () => {
  const eslint = "export default [{ ignores: ['harness/**'] }];\n";
  const root = target({ ...RUNNING, '.gitignore': 'node_modules/\n.stryker-tmp\n', 'eslint.config.js': eslint });
  const kit = fakeKit({ realCore: true });
  const first = await install(root, kit);
  const heavy = JSON.parse(/"heavy": (\{"paths":\[.*?\]\})/.exec(first.text)[1]);
  assert.doesNotMatch(manual(first.text), /harness-moc/);
  write(root, { 'harness.json': { ...config(root), heavy } });
  const before = read(root, 'harness.json');
  const { text } = await install(root, kit);
  assert.equal(read(root, 'harness.json'), before);
  assert.match(read(root, '.gitignore'), /^node_modules\/\n\.stryker-tmp\n# sdlc-harness: .*\n\.harness-moc\/\n$/, 'dòng người dùng đã có thì không thêm lần nữa');
  assert.doesNotMatch(text, /Cách bật mức Nặng/);
  assert.match(manual(text), /eslint\.config\.js: thêm .*'\.harness-moc\/\*\*', '\.stryker-tmp\/\*\*'/);
  assert.equal(read(root, 'eslint.config.js'), eslint,'không tự sửa cấu hình lint');
  commitAll(root);
  const r = runFile(process.execPath, ['harness/check.mjs', '--validate'], { cwd: root });
  assert.equal(r.code, 0, r.stdout);
  await install(root, kit, { remove: true });
  assert.equal(read(root, '.gitignore'), 'node_modules/\n.stryker-tmp\n');
});

test('ESLint đã bỏ qua đủ thì không nhắc; chỉ bỏ qua .harness-moc thì vẫn nhắc harness/', async () => {
  const lint = async (ignores) => manual((await install(target({ ...READY, 'eslint.config.js': `export default [{ ignores: ${ignores} }];\n` }), fakeKit())).text);
  assert.doesNotMatch(await lint("['harness', '.harness-moc', '.stryker-tmp']"), /eslint/);
  assert.match(await lint("['.harness-moc', '.stryker-tmp']"), /ignores: \['harness\/\*\*'\]/);
});

test('oxlint: nhắc bỏ qua harness/ và hai thư mục tạm, kể cả khi chưa có tệp cấu hình; đã bỏ qua đủ thì không nhắc', async () => {
  const lint = async (files) => manual((await install(target({ ...READY, ...files }), fakeKit())).text);
  const full = /\.oxlintrc\.json: thêm "ignorePatterns": \["harness\/\*\*", "\.harness-moc\/\*\*", "\.stryker-tmp\/\*\*"\]/;
  assert.match(await lint({ '.oxlintrc.json': '{"rules":{}}\n' }), full);
  assert.match(await lint({ 'package.json': { ...READY['package.json'], devDependencies: { typescript: '^6.0.0', oxlint: '^1.98.0' } } }), full);
  assert.doesNotMatch(await lint({ '.oxlintrc.json': '{"ignorePatterns":["harness/**",".harness-moc/**",".stryker-tmp/**"]}\n' }), /oxlint/);
  assert.doesNotMatch(await lint({}), /oxlint/);
});

test('gỡ ra: bỏ đúng các dòng .gitignore của bộ khung, tệp mẫu ở lại, nói rõ không còn máy thử bảng quyền', async () => {
  const root = target({ ...READY, 'package.json': packageJson({ dependencies: { hono: '1', react: '1', pg: '8', vite: '8' } }), '.gitignore': 'node_modules/\n' });
  const kit = fakeKit();
  await install(root, kit);
  assert.equal(read(root, '.gitignore').match(/^# sdlc-harness/gm).length, 3);
  write(root, { '.gitignore': `${read(root, '.gitignore')}cua-toi/\n`, '.harness-moc/x/a.txt': 'sót\n' });
  const { text } = await install(root, kit, { remove: true });
  assert.equal(read(root, '.gitignore'), 'node_modules/\ncua-toi/\n');
  for (const p of Object.keys(HEAVY_SAMPLE)) assert.ok(has(root, p), p);
  assert.match(text, /Giữ lại quyen\/bang\.md, quyen\/dung\.ts.*không còn/);
  assert.match(text, /\.harness-moc\/.*tự xóa/);
  assert.ok(has(root, '.harness-moc/x/a.txt'), 'không tự xóa thư mục tạm');
});

test('gỡ ra khi người dùng đã xóa dòng thư mục, chỉ còn dấu mốc: không lấy nhầm dòng của họ', async () => {
  const root = target(READY);
  const kit = fakeKit();
  await install(root, kit);
  write(root, { '.gitignore': read(root, '.gitignore').replace('.harness-moc/\n', 'cua-toi/\n') });
  await install(root, kit, { remove: true });
  assert.equal(read(root, '.gitignore'), 'cua-toi/\n');
});

test('nâng cấp: bản khung mới không đụng tệp mẫu người dùng đã sửa; từ bản chưa có mức Nặng thì dặn gộp trước rồi mới khai', async () => {
  const root = target(READY);
  await install(root, fakeKit());
  write(root, { 'quyen/bang.md': 'bảng của tôi\n' });
  const kit = fakeKit();
  write(kit, { 'core/rules/moi.mjs': '// luật mới\n', 'examples/typescript/quyen/bang.md': 'mẫu mới\n' });
  await install(root, kit);
  assert.equal(read(root, 'quyen/bang.md'), 'bảng của tôi\n');
  assert.ok(has(root, 'harness/rules/moi.mjs'));

  const old = target(RUNNING);
  await install(old, fakeKit());
  const record = JSON.parse(read(old, 'harness/installed.json'));
  write(old, { 'harness/installed.json': { ...record, files: record.files.filter((f) => f !== 'harness/rules/mutation.mjs') } });
  const before = snapshot(old)['harness.json'];
  const { text } = await install(old, fakeKit());
  assert.match(text, /gộp PR nâng cấp trước/);
  assert.equal(read(old, 'harness.json'), before);
  assert.doesNotMatch((await install(old, fakeKit())).text, /gộp PR nâng cấp trước/);
});

test('nhắc kho công khai: phải tự cho phép harness-guard.yml, không thì dấu "tep-canh-gac" im lặng', async () => {
  const { text } = await runInit({ root: target(READY), sourceDir: fakeKit() });
  assert.match(text, /[Kk]ho công khai.*pull_request_target.*Settings.*Actions.*Policies.*harness-guard\.yml/);
});

test('kho bộ khung thật: mức Nặng mẫu khai giống app mẫu, tệp khai nào cũng được chép, cài xong --validate đạt', async () => {
  const kit = fileURLToPath(new URL('../', import.meta.url));
  const mine = (p) => read(kit, `examples/typescript/${p}`);
  const root = target({ 'package.json': mine('package.json'), 'tsconfig.json': mine('tsconfig.json'), 'eslint.config.js': mine('eslint.config.js') });
  const { text, exitCode } = await install(root, kit);
  assert.equal(exitCode, 0, text);
  assert.deepEqual(config(root).heavy, JSON.parse(mine('harness.json')).heavy, 'manifest.json phải theo kịp harness.json của app mẫu');
  assert.doesNotMatch(manual(text), /eslint|tsconfig|stryker/, 'dùng cấu hình của mẫu thì không còn gì phải làm tay');
  const r = runFile(process.execPath, ['harness/check.mjs', '--validate'], { cwd: root });
  assert.equal(r.code, 0, r.stdout);
  assert.deepEqual((await install(root, kit)).ops, []);
});

const PAGE_LINES = /^# sdlc-harness: .*\nra-mat\.html\n/m;

test('đã khai thứ chỉ --launch dùng: bỏ qua ra-mat.html dưới dấu mốc riêng; gỡ thì bỏ đúng dòng đó, không đụng ra-mat.md', async () => {
  const words = 'lời của tôi\n';
  const root = target({ ...RUNNING, 'ra-mat.md': words, '.gitignore': 'node_modules/\n' });
  const kit = fakeKit();
  await install(root, kit);
  assert.doesNotMatch(read(root, '.gitignore'), /ra-mat/, 'chưa khai thì chưa thêm');
  const bare = config(root);
  for (const [label, extra] of Object.entries({
    personalData: { heavy: { paths: ['src/thanh-toan/**'], personalData: 'quyen/du-lieu-ca-nhan.md' } },
    launch: { launch: { command: 'npx --no-install vitest run --outputFile={out}', tests: {} } },
  })) {
    write(root, { 'harness.json': { ...bare, ...extra } });
    assert.equal((await install(root, kit)).exitCode, 0, label);
    assert.match(read(root, '.gitignore'), PAGE_LINES, label);
    assert.deepEqual((await install(root, kit)).ops, [], `${label}: chạy lần hai không đổi gì`);
    write(root, { 'ra-mat.html': 'trang cũ\n', '.gitignore': `${read(root, '.gitignore')}cua-toi/\n` });
    const { text } = await install(root, kit, { remove: true });
    assert.equal(read(root, '.gitignore'), 'node_modules/\ncua-toi/\n', label);
    assert.match(text, /ra-mat\.html.*tự xóa/, label);
    assert.ok(has(root, 'ra-mat.html'), 'không tự xóa trang');
    assert.equal(read(root, 'ra-mat.md'), words, label);
    write(root, { '.gitignore': 'node_modules/\n' });
  }
  write(root, { 'harness.json': { ...bare, launch: { command: 'x {out}', tests: {} } }, '.gitignore': 'ra-mat.html\n' });
  await install(root, kit);
  assert.equal(read(root, '.gitignore'), 'ra-mat.html\n', 'dòng người dùng đã có thì không thêm lần nữa');
});

test('.gitignore đang bỏ qua soat/ mà heavy đã khai thì nhắc, vì CI sẽ không thấy báo cáo soát; không tự sửa', async () => {
  const run = async (ignore, files = READY) => {
    const root = target({ ...files, '.gitignore': ignore });
    const { text } = await install(root, fakeKit());
    assert.ok(read(root, '.gitignore').startsWith(ignore));
    return manual(text);
  };
  assert.match(await run('soat/\n'), /\.gitignore: .*soat\/.*báo cáo soát/);
  assert.match(await run('*.md\n!quyen/*.md\n'), /báo cáo soát/);
  assert.doesNotMatch(await run('node_modules/\n'), /soat/);
  assert.doesNotMatch(await run('soat/\n', RUNNING), /soat/, 'chưa khai heavy thì chưa cần');
});

test('đã khai heavy hay secondReview: nhắc kho công khai là báo cáo soát có thể lộ lỗ hổng chưa vá; chưa khai thì không', async () => {
  const PUBLIC = /Lưu ý:[\s\S]*Kho công khai: .*soat\/.*chưa vá.*[\s\S]*Giới hạn cần biết:/;
  assert.match((await install(target(READY), fakeKit())).text, PUBLIC);
  const root = target(RUNNING);
  assert.doesNotMatch((await install(root, fakeKit())).text, /Kho công khai: .*soat\//);
  write(root, { 'harness.json': { ...config(root), secondReview: { tool: 'codex' } } });
  assert.match((await install(root, fakeKit())).text, PUBLIC);
});

test('chưa khai secondReview: nhắc là bật được, nói rõ code gửi sang OpenAI và chủ dự án quyết; không tự khai; khai rồi thì thôi', async () => {
  const HINT = /Người soát thứ hai.*"secondReview": \{ "tool": "codex" \}.*OpenAI.*chủ dự án/;
  for (const files of [READY, RUNNING]) {
    const root = target(files);
    const { text } = await install(root, fakeKit());
    assert.match(text, HINT);
    assert.doesNotMatch(manual(text), /secondReview/, 'không phải việc bắt buộc');
    assert.ok(!config(root).secondReview);
    write(root, { 'harness.json': { ...config(root), secondReview: { tool: 'codex' } } });
    assert.doesNotMatch((await install(root, fakeKit())).text, HINT);
  }
});

test('kho bộ khung thiếu tệp mẫu của mức Nặng thì báo đúng tệp', async () => {
  const { text, exitCode } = await install(target(READY), fakeKit({ omit: ['examples/typescript/quyen/dung.ts'] }));
  assert.equal(exitCode, 1);
  assert.match(text, /examples\/typescript\/quyen\/dung\.ts/);
});
