// import.meta.glob của Vite gộp cả loạt tệp vào gói web mà công cụ quét import không thấy.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { globEdges } from '../core/lib/import-glob.mjs';
import boundaries from '../core/rules/boundaries.mjs';
import browserSafe from '../core/rules/browser-safe.mjs';
import { tmpDir, write } from './helpers.mjs';
import { featureRepo, runRule } from './feature-repo.mjs';

const MAIN = 'src/web/main.tsx';
const DATA = 'src/features/orders/data/orders.ts';
const webRepo = (main, files = {}) => featureRepo(
  { 'src/server/db.ts': 'export const db = {};\n', [MAIN]: main, ...files },
  { config: { browserRoots: ['src/web'], serverRoots: ['src/server'] } },
);
const places = (r) => r.findings.map((f) => `${f.file}:${f.line}`);

test('trang web glob vào data/ của tính năng: cả hai luật đỏ, đúng dòng', async () => {
  const root = webRepo(`// import.meta.glob('../features/orders/data/*.ts')\n\nexport const all = import.meta.glob('../features/orders/data/*.ts', { eager: true });\n`);
  for (const rule of [browserSafe, boundaries]) {
    const r = await runRule(rule, root);
    assert.deepEqual([r.status, places(r)], ['fail', [`${MAIN}:3`]], rule.id);
    assert.ok(r.findings[0].message.includes(DATA));
    assert.match(`${r.findings[0].message} ${r.findings[0].fix}`, /import\.meta\.glob/);
  }
});

test('glob đúng cửa giao diện: xanh ở cả hai luật; glob cửa máy chủ: chỉ luật 9 đỏ', async () => {
  const ui = webRepo("export const pages = import.meta.glob('../features/*/ui/index.ts');\n");
  for (const rule of [browserSafe, boundaries]) assert.deepEqual([(await runRule(rule, ui)).findings, (await runRule(rule, ui)).notes], [[], []], rule.id);
  const doors = webRepo("export const doors = import.meta.glob('../features/*/index.ts');\n");
  assert.equal((await runRule(boundaries, doors)).status, 'ok');
  assert.equal((await runRule(browserSafe, doors)).findings.length, 2);
});

test('đi vòng: import tệp dùng chung có glob, hoặc glob tệp dùng chung có import, đều bị bắt', async () => {
  const viaImport = await runRule(browserSafe, webRepo("import { all } from '../shared/all.ts';\nexport const a = all;\n", {
    'src/shared/all.ts': "export const all = import.meta.glob('../server/*.ts');\n",
  }));
  assert.match(viaImport.findings[0].message, /main\.tsx -> src\/shared\/all\.ts -> src\/server\/db\.ts/);
  const viaGlob = await runRule(browserSafe, webRepo("export const a = import.meta.glob('../shared/*.ts');\n", {
    'src/shared/rows.ts': "export { db } from '../server/db.ts';\n",
  }));
  assert.match(viaGlob.findings[0].message, /main\.tsx -> src\/shared\/rows\.ts -> src\/server\/db\.ts/);
});

test('mẫu không đọc được: ghi chú cho người xem, không đỏ', async () => {
  const root = webRepo("const dir = '../server/*.ts';\nexport const a = import.meta.glob(dir);\nexport const b = import.meta.glob('@/server/*.ts');\n");
  const r = await runRule(boundaries, root);
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.notes.map((n) => `${n.file}:${n.line}`), [`${MAIN}:2`, `${MAIN}:3`]);
  assert.deepEqual((await runRule(browserSafe, root)).notes, [], 'hai luật không nhắc trùng nhau');
});

const FILES = ['src/a/x.ts', 'src/a/x.test.ts', 'src/b/y.ts', 'src/b/[id]/z.ts', 'src/b/[id]/w.ts', 'apps/web/vite.config.ts', 'apps/web/src/v.ts', 'apps/web/lib/k.ts'];
function edgesOf(file, text) {
  const root = tmpDir('glob');
  write(root, { ...Object.fromEntries(FILES.map((f) => [f, ''])), [file]: text });
  const { edges, notes } = globEdges({ root, files: [...new Set([...FILES, file])] });
  return { files: (edges.get(file) ?? []).map((e) => e.resolved).sort(), lines: (edges.get(file) ?? []).map((e) => e.line), notes: notes.length };
}

test('đọc đúng các cách viết mà Vite nhận', () => {
  const ok = (text, files, file = 'src/b/main.ts') => {
    const r = edgesOf(file, text);
    assert.deepEqual([r.files, r.notes], [files, 0], text);
  };
  ok("import.meta.glob('../a/*.ts')", ['src/a/x.test.ts', 'src/a/x.ts']);
  ok("import.meta.glob(['../a/*.ts', '!**/*.test.ts'])", ['src/a/x.ts']);
  ok("import.meta.glob([\n  // ghi chú, có dấu ')'\n  `../a/x.ts`,\n  \"./y.ts\",\n] as const, { eager: true, query: '?raw' })", ['src/a/x.ts', 'src/b/y.ts']);
  ok("import.meta.glob<Record<string, () => Promise<void>>>('./{y,none}.ts')", ['src/b/y.ts']);
  ok("import.meta.glob('./*.ts', { base: '../a' })", ['src/a/x.test.ts', 'src/a/x.ts']);
  ok("import.meta.glob('./*.ts', { 'base': '/src/b' })", ['src/b/y.ts']);
  ok("import.meta.glob('./w.ts')", ['src/b/[id]/w.ts'], 'src/b/[id]/z.ts');
  ok("import.meta.glob('/lib/*.ts')", ['apps/web/lib/k.ts'], 'apps/web/src/v.ts');
  ok("const s = \"import.meta.glob('../a/*.ts')\"; /* import.meta.glob('../a/*.ts') */", []);
  assert.deepEqual(edgesOf('src/b/main.ts', "import.meta.glob([\n  './y.ts',\n  '../a/x.ts',\n])").lines, [2, 3]);
});

test('cách viết không đọc được, hoặc mẫu từ gốc không khớp tệp nào, đều thành ghi chú', () => {
  for (const arg of ["'../a/' + name", '`../a/${name}.ts`', "['../a/x.ts', ...more]", "'#a/*.ts'", "['./y.ts', '!@/b/*.ts']", "'./*.ts', { base: dir }", "'/khong-co/*.ts'", "'../\\x61/*.ts'"]) {
    assert.equal(edgesOf('src/b/main.ts', `import.meta.glob(${arg})`).notes, 1, arg);
  }
});
