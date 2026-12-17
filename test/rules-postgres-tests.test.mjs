import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import commands from '../core/rules/commands.mjs';
import rule from '../core/rules/postgres-tests.mjs';
import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { CONFIG, makeRepo } from './helpers.mjs';

const URL_TEST = ['postgres://nguoi', ':matkhaugia', '@localhost:1/x'].join('');
const FAKE = `import fs from 'node:fs';
fs.appendFileSync('da-chay.txt', process.argv[2] + (process.env.DATABASE_URL_TEST ? ' co-db' : '') + '\\n');
if (process.argv[2] === 'loi') { console.log('không nối được ' + process.env.DATABASE_URL_TEST); process.exit(1); }
`;
const ALL = Object.fromEntries(['types', 'lint', 'test', 'testFast', 'build'].map((n) => [n, `node gia.mjs ${n}`]));

function repo(files, pkg = {}) {
  const config = { profile: 'typescript', packages: [{ path: 'app', ...ALL, ...pkg }] };
  const root = makeRepo({ 'app/package.json': '{}', 'app/gia.mjs': FAKE, ...files }, config);
  return { root, config: parseConfig(JSON.stringify({ ...CONFIG, ...config })).config };
}
async function run({ root, config }, mode, { db, which = rule } = {}) {
  const before = process.env.DATABASE_URL_TEST;
  delete process.env.DATABASE_URL_TEST;
  if (db) process.env.DATABASE_URL_TEST = db;
  try {
    return await which.run(buildContext({ root, mode, ci: false, config, base: resolveBase(root, { mode, mainBranches: ['main'] }) }));
  } finally {
    delete process.env.DATABASE_URL_TEST;
    if (before !== undefined) process.env.DATABASE_URL_TEST = before;
  }
}
const ran = (root) => fs.readFileSync(path.join(root, 'app/da-chay.txt'), 'utf8').trim().split('\n');
const PG = { 'app/src/dat-cho.pg.test.ts': 'x' };

test('lệnh test hỏng trên Postgres: đỏ, không lộ DATABASE_URL_TEST', async () => {
  const result = await run(repo(PG, { test: 'node gia.mjs loi' }), 'full', { db: URL_TEST });
  assert.equal(result.status, 'fail');
  assert.match(result.findings[0].message, /không nối được \*\*\*/);
  assert.doesNotMatch(JSON.stringify(result), /matkhaugia/);
});

test('full có DATABASE_URL_TEST: chạy lệnh test của package với biến đó', async () => {
  const r = repo(PG);
  assert.equal((await run(r, 'full', { db: URL_TEST })).status, 'ok');
  assert.deepEqual(ran(r.root), ['test co-db']);
});

test('full không có DATABASE_URL_TEST: chưa kiểm; mục commands chạy testFast nên không đỏ oan', async () => {
  const r = repo(PG);
  const result = await run(r, 'full');
  assert.equal(result.status, 'unchecked');
  assert.match(result.reason, /tranh nhau, chờ CI/);
  const other = await run(r, 'full', { which: commands });
  assert.equal(other.status, 'ok');
  assert.match(other.reason, /test đầy đủ chạy ở mục postgres-tests/);
  assert.deepEqual(ran(r.root), ['types', 'lint', 'testFast', 'build']);
});

test('không có tệp nào khớp: chưa áp dụng; fast: để dành cho --full, không ghi là đạt', async () => {
  assert.equal((await run(repo({ 'app/a.test.ts': 'x' }), 'full', { db: URL_TEST })).status, 'not-applicable');
  const fast = await run(repo(PG), 'fast', { db: URL_TEST });
  assert.equal(fast.status, 'deferred');
  assert.match(fast.reason, /1 tệp test/);
});

test('test Postgres nằm ngoài mọi package: đỏ', async () => {
  const result = await run(repo({ 'khac/a.pg.test.ts': 'x' }), 'full', { db: URL_TEST });
  assert.equal(result.status, 'fail');
  assert.equal(result.findings[0].file, 'khac/a.pg.test.ts');
});
