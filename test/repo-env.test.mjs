// Mọi luật chạy lệnh của repo: lệnh đó nạp .env như app thật thì vẫn không được thấy địa chỉ cơ sở dữ liệu nào trong đó.
// Địa chỉ trong .env là giả và không tồn tại; lệnh giả chỉ ghi lại nơi nó định nối tới.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { launchItems } from '../core/lib/launch-items.mjs';
import { blockedHint, blockedUrl, repoEnv } from '../core/lib/repo-env.mjs';
import commands from '../core/rules/commands.mjs';
import evidence from '../core/rules/evidence.mjs';
import mutation from '../core/rules/mutation.mjs';
import permissions from '../core/rules/permissions.mjs';
import postgresTests from '../core/rules/postgres-tests.mjs';
import { EVIDENCE, SPEC, VI_DU } from './evidence-helpers.mjs';
import { commitAll, tmpDir, write } from './helpers.mjs';
import { branchRepo, messages, runRule } from './run-rule.mjs';

const REAL = 'CSDL-THAT';
const ENV = `DATABASE_URL=postgres://gia@127.0.0.1:2/${REAL}
DIRECT_URL="postgresql://gia@127.0.0.1:2/${REAL}"
MONGO=mongodb+srv://gia@khong-co.invalid/${REAL}
DATABASE_URL_TEST=postgres://gia@127.0.0.1:2/thu-trong-env
PGHOST=may-that.invalid
TEN_APP=giu-nguyen
`;
const NAMES = ['DATABASE_URL', 'DIRECT_URL', 'MONGO', 'DATABASE_URL_TEST', 'PGHOST', 'TEN_APP'];
// Tự tìm .env ở thư mục đang đứng rồi tới thư mục cha, vì package nằm ngoài gốc cũng hay làm vậy.
const PROBE = (log) => `import fs from 'node:fs';
for (const f of ['.env', '../.env']) try { process.loadEnvFile(f); } catch { /* không có tệp này */ }
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(Object.fromEntries(${JSON.stringify(NAMES)}.map((n) => [n, process.env[n]]))) + '\\n');
`;

async function withTestUrl(url, work) {
  const saved = process.env.DATABASE_URL_TEST;
  if (url) process.env.DATABASE_URL_TEST = url; else delete process.env.DATABASE_URL_TEST;
  try { return await work(); } finally { if (saved === undefined) delete process.env.DATABASE_URL_TEST; else process.env.DATABASE_URL_TEST = saved; }
}

function repo(config, files = {}) {
  const log = path.join(tmpDir('nhat-ky'), 'da-thay.txt');
  const root = branchRepo({ '.gitignore': '.env\nbang-chung/ket-qua/\n', 'do.mjs': PROBE(log), 'src/a.ts': 'export const a = 1;\n', ...files }, config);
  write(root, { '.env': ENV });
  const seen = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  return { root, seen };
}
function assertBlocked(seen, times) {
  assert.equal(seen.length, times, 'lệnh giả phải thật sự chạy');
  for (const s of seen) {
    assert.doesNotMatch(JSON.stringify(s), new RegExp(`${REAL}|may-that`));
    assert.equal(s.DATABASE_URL, blockedUrl());
    assert.equal(s.TEN_APP, 'giu-nguyen', 'biến khác trong .env vẫn tới được lệnh');
  }
}
const URL_TEST = 'postgres://gia@127.0.0.1:2/dung-cho-test';

test('commands và postgres-tests: chặn .env ở gốc repo, giữ DATABASE_URL_TEST của người gọi', () => withTestUrl(URL_TEST, async () => {
  const pkg = { path: 'app', types: 'node ../do.mjs', test: 'node ../do.mjs' };
  const { root, seen } = repo({ packages: [pkg] }, { 'app/package.json': '{}', 'app/a.pg.test.ts': 'x' });
  await runRule(commands, root);
  assertBlocked(seen(), 2);
  await runRule(postgresTests, root);
  assertBlocked(seen(), 3);
  for (const s of seen()) assert.equal(s.DATABASE_URL_TEST, URL_TEST);
}));

test('test của repo đọc DATABASE_URL_TEST từ .env thì vẫn đọc được như cũ', () => withTestUrl(null, async () => {
  const { root, seen } = repo({ packages: [{ path: '.', test: 'node do.mjs' }] });
  await runRule(commands, root);
  assertBlocked(seen(), 1);
  assert.match(seen()[0].DATABASE_URL_TEST, /thu-trong-env/);
}));

test('permissions, evidence, --launch: không lệnh nào thấy địa chỉ thật', async () => {
  const table = '| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác |\n|---|---|---|---|---|\n| Xem | GET /a | không | được | không |\n';
  const a = repo({ heavy: { paths: ['src/**'], permissions: { table: 'quyen/bang.md', setup: 'quyen/dung.mjs', command: 'node' } } }, { 'quyen/bang.md': table });
  write(a.root, { 'quyen/dung.mjs': "import '../do.mjs';\nexport default {};\n" });
  await runRule(permissions, a.root);
  assertBlocked(a.seen(), 1);

  const b = repo({ evidence: { ...EVIDENCE, command: 'node do.mjs' } });
  write(b.root, { 'bang-chung/muon/vi-du.md': VI_DU, 'bang-chung/muon/muon.spec.ts': SPEC, 'src/a.ts': 'export const a = 2;\n' });
  commitAll(b.root);
  await runRule(evidence, b.root, { mode: 'full', task: 'muon' });
  assertBlocked(b.seen(), 1);

  const c = repo({});
  const launch = { command: 'node do.mjs {out}', tests: { 'loi-kin': 'x' } };
  const words = { done: new Map(), skipped: new Map(), rotated: new Map(), approved: new Map() };
  await launchItems({ root: c.root, config: { launch, heavy: null, migrations: [] }, results: [], exitCode: 0, words, files: [], tracked: [], read: () => null, audit: () => ({ code: 0, stdout: '{}' }) });
  assertBlocked(c.seen(), 1);
});

test('mutation: chặn cả DATABASE_URL_TEST trong .env, để test chờ Postgres tự bỏ qua', () => withTestUrl(URL_TEST, async () => {
  const { root, seen } = repo({ heavy: { paths: ['src/**'], mutation: { command: 'node do.mjs' } } });
  write(root, { 'src/a.ts': 'export const a = 2;\n' });
  commitAll(root);
  await runRule(mutation, root);
  assertBlocked(seen(), 1);
  assert.equal(seen()[0].DATABASE_URL_TEST, '');
}));

test('môi trường của lệnh: migration thì mọi địa chỉ Postgres là đúng cơ sở dữ liệu thử; tệp mẫu và biến tên TEST không đụng tới', () => {
  const dir = tmpDir('env');
  write(dir, {
    '.env.local': `POSTGRES_URL=postgres://a@b.invalid/${REAL}\nTEST_DB=postgres://a@b.invalid/thu\nTRANG=https://a.invalid\n`,
    'cau-hinh.env': `CU=mysql://a@b.invalid/${REAL}\n`, '.env.example': 'CHI_LA_MAU=postgres://a@b.invalid/x\n',
  });
  const own = repoEnv([dir, path.join(dir, 'khong-co')], { database: URL_TEST, test: URL_TEST });
  assert.deepEqual(['DATABASE_URL', 'DATABASE_URL_TEST', 'POSTGRES_URL', 'CU'].map((k) => own[k]), [URL_TEST, URL_TEST, URL_TEST, blockedUrl('mysql')]);
  for (const k of ['TEST_DB', 'TRANG', 'CHI_LA_MAU']) assert.equal(k in own, false, k);
});

test('nối tới địa chỉ chặn thì hỏng ngay, và lời báo nói vì sao', () => {
  const r = spawnSync(process.execPath, ['-e', "const u = new URL(process.env.DATABASE_URL); require('net').connect(u.port, u.hostname).on('error', (e) => { console.log(e.message); process.exit(1); })"], { env: repoEnv([]), encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 1);
  assert.match(blockedHint(r.stdout), /DATABASE_URL_TEST/);
  assert.equal(blockedHint('connect ECONNREFUSED 127.0.0.1:15432'), '');
});

test('lệnh của package hỏng vì gặp địa chỉ chặn: cách sửa chỉ đúng chỗ', async () => {
  const { root } = repo({ packages: [{ path: '.', test: 'node hong.mjs' }] }, { 'hong.mjs': "console.log('ECONNREFUSED 127.0.0.1:1'); process.exit(1);\n" });
  const r = await runRule(commands, root);
  assert.match(r.findings[0].fix, /địa chỉ chặn/, messages(r.findings));
});
