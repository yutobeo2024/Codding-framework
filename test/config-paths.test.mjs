import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runCheck, runValidate } from '../core/check.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { CONFIG, commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

function okRules() {
  const dir = tmpDir('luat');
  for (const id of EXPECTED_RULES) {
    fs.writeFileSync(path.join(dir, `${id}.mjs`), `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return { status: 'ok' }; } };\n`);
  }
  return dir;
}

const FILES = {
  'drizzle/0000_a.sql': 'create table a (id int);\n',
  'drizzle/meta/_journal.json': '{"entries":[]}\n',
  'src/features/mau/index.ts': 'export const a = 1;\n',
  'src/a.test.ts': "it('a', () => { expect(1).toBe(1); });\n",
};
const GOOD = { migrations: [{ files: 'drizzle/*.sql', journal: 'drizzle/meta/_journal.json' }], exampleFeature: 'src/features/mau' };

const check = async (root, mode = 'full') => {
  const r = await runCheck({ root, mode, rulesDir: okRules() });
  return { ...r, config: r.results.find((x) => x.id === 'config') };
};

test('harness.json khai đúng đường dẫn: --validate, --fast, --full đều xanh', async () => {
  const root = makeRepo(FILES, GOOD);
  assert.equal(runValidate({ root }).exitCode, 0, runValidate({ root }).text);
  assert.equal((await check(root, 'fast')).exitCode, 0);
  assert.equal((await check(root)).exitCode, 0);
});

test('gõ sai đường dẫn trong harness.json: đỏ ở --validate, --fast và --full, nói đúng tên trường', async () => {
  const cases = [
    [{ mainBranches: ['mian'] }, /mainBranches\[0\].*"mian"/],
    [{ migrations: [{ files: 'drizle/*.sql' }] }, /migrations\[0\]\.files.*drizle/],
    [{ migrations: [{ files: 'drizzle/*.sql', journal: 'drizzle/_journal.json' }] }, /migrations\[0\]\.journal/],
    [{ exampleFeature: 'src/features/mua' }, /exampleFeature.*src\/features\/mua/],
    [{ protectedTests: ['tests/**/*.test.ts'] }, /protectedTests/],
  ];
  for (const [bad, pattern] of cases) {
    const root = makeRepo(FILES, { ...GOOD, ...bad });
    const v = runValidate({ root });
    assert.equal(v.exitCode, 1, `${JSON.stringify(bad)}\n${v.text}`);
    assert.match(v.text, pattern);
    for (const mode of ['fast', 'full']) {
      const r = await check(root, mode);
      if (bad.mainBranches && mode === 'full') { assert.equal(r.exitCode, 1); continue; } // mốc không tính được cũng đỏ
      assert.equal(r.exitCode, 1, `${mode} ${JSON.stringify(bad)}\n${r.text}`);
      assert.match(r.text, pattern);
    }
  }
});

test('concurrentTests khai rõ mà không khớp tệp nào: ghi chú, không đỏ', async () => {
  const root = makeRepo(FILES, { ...GOOD, concurrentTests: ['*.pgg.test.ts'] });
  const r = await check(root);
  assert.equal(r.exitCode, 0, r.text);
  assert.match(r.config.notes.map((n) => n.message).join('\n'), /concurrentTests/);
});

test('mẫu mặc định, repo chưa có test, repo chưa có commit: không đỏ', async () => {
  const root = makeRepo({ 'src/a.ts': 'export const a = 1;\n' }, { protectedTests: ['tests/*.test.ts'] });
  assert.equal(runValidate({ root }).exitCode, 0, 'chưa có tệp test nào thì không biết mẫu đúng hay sai');
  const empty = tmpDir();
  gitIn(empty, 'init', '-q', '-b', 'trunk');
  write(empty, { 'harness.json': { ...CONFIG, mainBranches: ['main'] } });
  assert.equal(runValidate({ root: empty }).exitCode, 0, runValidate({ root: empty }).text);
});

test('xóa thư mục tính năng mẫu: đỏ, nói rõ exampleFeature; gỡ luôn khỏi harness.json thì thôi', async () => {
  const root = makeRepo(FILES, GOOD);
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  gitIn(root, 'rm', '-q', '-r', 'src/features/mau');
  commitAll(root);
  const r = await check(root);
  assert.equal(r.exitCode, 1);
  assert.match(r.config.findings[0].message, /^exampleFeature/);
  write(root, { 'harness.json': { ...CONFIG, ...GOOD, exampleFeature: null } });
  commitAll(root);
  assert.equal((await check(root)).exitCode, 0);
});

test('thay đổi này vừa dọn hết tệp test khớp mẫu khai riêng: chỉ ghi chú', async () => {
  const root = makeRepo({ ...FILES, 'tests/b.test.ts': "it('b', () => {});\n" }, { ...GOOD, protectedTests: ['tests/*.test.ts'] });
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  gitIn(root, 'rm', '-q', 'tests/b.test.ts');
  commitAll(root);
  const r = await check(root);
  assert.equal(r.config.status, 'ok');
  assert.match(r.config.notes[0].message, /protectedTests.*vừa hết tệp/);
});

test('CI: cấu hình của nhánh gốc, harness.json của PR đã sửa mục đó thì không báo theo bản cũ', async () => {
  const root = makeRepo(FILES, GOOD);
  const baseConfig = path.join(tmpDir('goc'), 'harness.json');
  fs.writeFileSync(baseConfig, JSON.stringify({ ...CONFIG, ...GOOD }));
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  gitIn(root, 'mv', 'src/features/mau', 'src/features/mau2');
  write(root, { 'harness.json': { ...CONFIG, ...GOOD, exampleFeature: 'src/features/mau2' } });
  commitAll(root);
  const r = await runCheck({ root, mode: 'full', ci: true, config: baseConfig, rulesDir: okRules() });
  assert.equal(r.results.find((x) => x.id === 'config').status, 'ok', r.text);
});
