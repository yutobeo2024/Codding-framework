// Mọi luật chạy lệnh của repo: lệnh đó nạp .env như app thật thì vẫn không được thấy địa chỉ cơ sở dữ liệu nào trong đó.
// Địa chỉ trong .env là giả và không tồn tại; lệnh giả chỉ ghi lại nơi nó định nối tới.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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

// Bộ khung chạy test này thì đã tự đặt DATABASE_URL. Còn biến đó thì mọi lời báo đều nói "do môi trường đặt".
delete process.env.DATABASE_URL;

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

/** DATABASE_URL mà lệnh nhận được khi .env, tệp mẫu, và môi trường của người gọi ghi như sau. */
function urlFor(files, outside = null, options) {
  const dir = tmpDir('kieu');
  write(dir, files);
  const saved = process.env.DATABASE_URL;
  if (outside) process.env.DATABASE_URL = outside; else delete process.env.DATABASE_URL;
  try { return { dir, env: repoEnv([dir], options), hint: (output = '') => blockedHint(output, [dir]) }; } finally {
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
}

test('DATABASE_URL giữ đúng kiểu đã nhận ra: MySQL, MongoDB, kiểu lạ đều là địa chỉ chặn đúng giao thức', () => {
  const real = `gia@may-that.invalid/${REAL}`;
  for (const [scheme, blocked] of [['mysql', 'mysql'], ['mariadb', 'mariadb'], ['mongodb+srv', 'mongodb'], ['postgresql', 'postgresql'], ['postgres+asyncpg', 'postgres+asyncpg'], ['sqlserver', 'sqlserver']]) {
    assert.equal(urlFor({ '.env': `DATABASE_URL="${scheme}://${real}"\n` }).env.DATABASE_URL, blockedUrl(blocked), scheme);
    assert.equal(urlFor({}, `${scheme}://${real}`).env.DATABASE_URL, blockedUrl(blocked), `${scheme} do môi trường đặt`);
  }
  // CI không có .env: tệp mẫu cho biết kiểu, nhưng không làm nảy ra biến mới.
  const sample = urlFor({ '.env.example': `DATABASE_URL=mysql://${real}\nDB_KHAC=mysql://${real}\n` }).env;
  assert.deepEqual([sample.DATABASE_URL, 'DB_KHAC' in sample], [blockedUrl('mysql'), false]);
  assert.equal(urlFor({ '.env': 'DATABASE_URL=\n' }).env.DATABASE_URL, blockedUrl());
  const migrating = urlFor({ '.env': `DATABASE_URL=mysql://${real}\n` }, null, { database: URL_TEST, test: URL_TEST }).env;
  assert.equal(migrating.DATABASE_URL, URL_TEST, 'phép kiểm migration vẫn thắng');
});

test('SQLite: lệnh nhận tệp tạm trống đúng cách viết, không phải tệp dữ liệu thật; tệp khác thì để yên', () => {
  const temp = fs.realpathSync(os.tmpdir()).replaceAll('\\', '/').toLowerCase();
  const pathOf = (url) => fs.realpathSync(path.dirname(url.replace(/^file:\/\/\/?(?=[a-z]:)|^(file|sqlite):(\/\/\/(?=[a-z]:))?/i, ''))).replaceAll('\\', '/').toLowerCase();
  const seen = new Set();
  for (const [value, shape] of [['file:./dev.db', /^file:[^/]*\/.*\.db$/], ['file:./du-lieu', /^file:/], ['sqlite:///./app.db', /^sqlite:\/\/\//], ['sqlite:app.db', /^sqlite:(?!\/\/)/], ['./data/app.sqlite3', /^(?!file:|sqlite:).*\.db$/]]) {
    for (const env of [urlFor({ '.env': `DATABASE_URL="${value}"\n` }).env, urlFor({}, value).env]) {
      assert.match(env.DATABASE_URL, shape, value);
      assert.doesNotMatch(env.DATABASE_URL, /dev\.db|du-lieu|app\.(db|sqlite3)/);
      assert.ok(pathOf(env.DATABASE_URL).startsWith(temp), env.DATABASE_URL);
      seen.add(env.DATABASE_URL);
    }
  }
  assert.equal(seen.size, 10, 'mỗi lệnh một tệp, không lệnh nào thấy dữ liệu của lệnh trước');
  const { env } = urlFor({ '.env': 'DATABASE_URL=file::memory:?cache=shared\nDB_PHU=file:./phu.db\nLOGO=file:./logo.png\nTRANG=https://a.invalid/x.db\n' });
  assert.equal(env.DATABASE_URL, 'file::memory:?cache=shared', 'trong bộ nhớ thì không có gì để chặn');
  assert.match(env.DB_PHU, /^file:(?!\.)/);
  for (const k of ['LOGO', 'TRANG']) assert.equal(k in env, false, k);
});

test('tệp SQLite tạm được dọn khi check thoát', () => {
  const dir = tmpDir('don');
  write(dir, { '.env': 'DATABASE_URL=file:./dev.db\n', 'dev.db': 'DU-LIEU-THAT' });
  const code = `import fs from 'node:fs'; import path from 'node:path'; const { repoEnv } = await import(${JSON.stringify(new URL('../core/lib/repo-env.mjs', import.meta.url).href)});
const file = repoEnv([process.argv[1]]).DATABASE_URL.slice(5); fs.writeFileSync(file, 'x'); console.log(path.dirname(file));`;
  const { DATABASE_URL: _, ...env } = process.env;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, dir], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(r.stdout.trim()), false, r.stdout);
  assert.equal(fs.readFileSync(path.join(dir, 'dev.db'), 'utf8'), 'DU-LIEU-THAT');
});

test('lời giải thích: luôn có khi địa chỉ thật bị đặt đè, nói đúng nó đến từ đâu, và không lộ giá trị', () => {
  const file = urlFor({ '.env.local': `DATABASE_URL=mysql://a@b.invalid/${REAL}\nDIRECT_URL=mysql://a@b.invalid/${REAL}\n` });
  assert.match(file.hint('lỗi gì đó'), /DATABASE_URL \(trong \.env\.local\), DIRECT_URL \(trong \.env\.local\).*DATABASE_URL_TEST/);
  const lite = urlFor({ '.env': 'DATABASE_URL=file:./dev.db\n' });
  assert.match(lite.hint('no such table: loans'), /tệp tạm trống.*migration/);
  for (const text of [file.hint(), lite.hint()]) assert.doesNotMatch(text, new RegExp(`${REAL}|dev\\.db|môi trường`));
  assert.equal(urlFor({ '.env': 'TEN=x\n' }).hint('lỗi kiểu'), '', 'không có gì bị đặt đè thì không nói thừa');

  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `postgres://a@b.invalid/${REAL}`;
  try {
    const hint = blockedHint('connect ECONNREFUSED 127.0.0.1:1', [tmpDir('ci')]);
    assert.match(hint, /địa chỉ chặn.*DATABASE_URL \(do môi trường đặt/);
    assert.doesNotMatch(hint, new RegExp(`\\.env|${REAL}`));
  } finally { if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved; }
});

test('commands: test hỏng ở repo SQLite thì cách sửa nói DATABASE_URL đã bị đặt đè', async () => {
  const root = branchRepo({ '.gitignore': '.env\n', 't.mjs': "process.loadEnvFile('.env'); console.error('no such table'); process.exit(process.env.DATABASE_URL.startsWith('file:') ? 1 : 2);\n" }, { packages: [{ path: '.', test: 'node t.mjs' }] });
  write(root, { '.env': 'DATABASE_URL="file:./dev.db"\n' });
  const [finding] = (await runRule(commands, root)).findings;
  assert.match(finding.message, /mã 1/);
  assert.match(finding.fix, /DATABASE_URL \(trong \.env\).*tệp tạm/);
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
