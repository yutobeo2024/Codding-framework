// Che mật khẩu viết thẳng trong code trước khi gói rời máy, và phần code quanh nó vẫn soát được.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { maskKnown, maskText, MASK } from '../core/lib/second-mask.mjs';
import { parseResult } from '../core/lib/second-report.mjs';
import { commitAll, gitIn, write } from './helpers.mjs';
import { answer, events, fakeCodex, repo, resultFile, runSecond } from './second-helpers.mjs';

const PW = ['Mat', 'Khau', '2024'].join('');
const clean = { lines: events(answer()) };
const FILES = {
  'src/db.ts': `export const db = connect("postgres://admin:${PW}@db.vi-du.invalid:5432/that");\n`,
  'src/mail.ts': `export const mail = { user: "phongkham", pass: "${PW}" };\n`,
  'docker-compose.yml': `services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: ${PW}\n`,
  'src/sms.php': `<?php $password = '${PW}';\n`,
};

test('chỉ giá trị bị che đổi: Codex được báo đúng dòng, vì hai bên trông giống nhau', async () => {
  const [a, b] = [PW, ['Khac', 'Hoan', '99'].join('')];
  const root = repo({ after: { 'src/mail.ts': `export const host = "x";\nexport const mail = { pass: "${a}" };\nexport const cong = 1;\n` } });
  gitIn(root, 'branch', '-f', 'main');
  write(root, { 'src/mail.ts': `export const host = "x";\nexport const mail = { pass: "${b}" };\nexport const cong = 2;\n` });
  commitAll(root);
  const codex = fakeCodex(clean);
  await runSecond(root, codex);
  const { input } = codex.call();
  assert.ok(!input.includes(a) && !input.includes(b));
  assert.match(input, /MASKED VALUE CHANGED[^\n]*---\n2\n/);
});

test('gói gửi đi: giá trị bị che ở vài ngôn ngữ, code quanh nó còn nguyên, kết quả nói đã che mấy chỗ ở tệp nào', async () => {
  const root = repo({ after: { ...FILES, 'src/dung.ts': `login("${PW}");\nexport const role = "quan-tri";\n` } });
  const codex = fakeCodex(clean);
  const r = await runSecond(root, codex);
  const { input } = codex.call();
  assert.ok(!input.includes(PW));
  for (const part of [`postgres://admin:${MASK}@db.vi-du.invalid`, `pass: "${MASK}"`, `POSTGRES_PASSWORD: ${MASK}`, `$password = '${MASK}'`, `login("${MASK}")`, 'role = "quan-tri"']) assert.ok(input.includes(part), part);
  const { result } = parseResult(resultFile(root).text);
  const said = result.remarks.join('\n');
  for (const f of Object.keys(FILES)) assert.ok(said.includes(`${f} (1)`), `${f}: ${said}`);
  assert.match(r.text, /đã che/i);
  assert.ok(!r.text.includes(PW) && !resultFile(root).text.includes(PW));
});

test('dòng vừa bị xóa: mật khẩu cũ không đi theo chính lần dọn nó', async () => {
  const root = repo({ after: { 'src/db.ts': FILES['src/db.ts'], 'src/bo.ts': `const secret = "${PW}";\n` } });
  gitIn(root, 'branch', '-f', 'main');
  gitIn(root, 'rm', '-q', 'src/bo.ts');
  write(root, { 'src/db.ts': 'export const db = connect(process.env.DATABASE_URL);\n' });
  commitAll(root);
  const codex = fakeCodex(clean);
  await runSecond(root, codex);
  const { input } = codex.call();
  assert.ok(!input.includes(PW));
  assert.ok(input.includes(`postgres://admin:${MASK}@`));
  assert.ok(input.includes('connect(process.env.DATABASE_URL)'));
});

test('không biết giá trị hết ở đâu: không gửi tệp đó, nêu tên', async () => {
  const root = repo({ after: { 'deploy.sh': `PASSWORD='${PW}\nhai dòng'\n` } });
  const codex = fakeCodex(clean);
  await runSecond(root, codex);
  assert.ok(!codex.call().input.includes(PW));
  assert.match(parseResult(resultFile(root).text).result.unsent.join('\n'), /deploy\.sh: .*che/);
});

/** [tệp, chữ có {P} là mật khẩu]: phải che. */
const HIDDEN = [
  ['a.ts', 'const password: string = "{P}";'], ['a.ts', 'const apiKey =\n  "{P}";'], ['a.ts', 'if (password === "{P}") ok();'], ['a.ts', 'const pw = process.env.DB_PASS ?? "{P}";'],
  ['a.ts', "jwt.verify(token, '{P}');"], ['a.ts', 'const secret = dev ? "x1" : "{P}";'], ['a.ts', 'const t = { "matKhau": `{P}` };'], ['a.ts', 'const PASSWORDS = {\n  admin: "{P}",\n  lan: "x"\n};'],
  ['a.ts', 'const tokens = ["a", "{P}"];'], ['a.ts', 'const s = "Server=x;User=a;Password={P};";'], ['a.ts', '// mật khẩu: {P}'], ['a.ts', 'const u = "?token=" + "{P}";'], ['a.ts', 'const j = "{\\"password\\":\\"{P}\\"}";'],
  ['a.ts', "const j = '{\"password\":\"{P}\"}';"], ['a.ts', 'fetch(u, { headers: { Authorization: "Bearer {P}" } });'], ['a.ts', 'const secret = "a" + "{P}";'], ['a.ts', 'x({ name: "password", value: "{P}" });'],
  ['a.ts', 'setPassword("{P}");'], ['a.ts', 'const url = `mysql://root:{P}@${host}/x`;'], ['a.tsx', '<p>Mật khẩu: {P}</p>'], ['a.html', '<input name="password" value="{P}">'],
  ['a.py', 'PASSWORD = "{P}"'], ['a.py', 'password = os.environ.get("X", "{P}")'], ['a.py', 'connect(user="a", passwd=\'{P}\')'], ['a.py', 'secret = """{P}"""'],
  ['a.go', 'var dbPassword string = "{P}"'], ['a.go', 'token := `{P}`'], ['A.java', 'private static final String PASSWORD = "{P}";'], ['a.cs', 'var pwd = @"{P}";'], ['a.rb', "config['password'] = '{P}'"], ['a.rb', 'password: "{P}",'],
  ['a.php', "define('DB_PASSWORD', '{P}');"], ['a.php', "'password' => '{P}',"], ['a.rs', 'let api_key: &str = "{P}";'], ['a.kt', 'val authToken = "{P}"'], ['a.sql', "CREATE USER a WITH PASSWORD '{P}';"], ['a.sql', "ALTER USER a IDENTIFIED BY '{P}';"],
  ['a.yml', 'password: {P} # tạm'], ['a.yml', 'db:\n  secret: |\n    {P}\n  b: 1'], ['a.yml', 'env:\n  - name: DB_PASSWORD\n    value: {P}'], ['a.yml', 'environment:\n  - POSTGRES_PASSWORD={P}'], ['a.yml', 'passwords:\n  admin: {P}'], ['a.yml', 'db: { user: a, password: "{P}" }'],
  ['a.yml', 'kind: Secret\nstringData:\n  abc: {P}'], ['a.yml', 'run: |\n  TOKEN={P} ./chay'], ['a.toml', 'password = "{P}"'], ['a.ini', 'smtp_pass = {P}'], ['a.ini', '[passwords]\nadmin = {P}\n'], ['a.conf', 'requirepass: {P}'],
  ['a.sh', 'export DB_PASS={P}'], ['a.sh', 'tool --password {P} -v'], ['a.sh', ['curl -u admin', '{P} https://x.invalid'].join(':')], ['a.sh', 'sshpass -p {P} ssh x'], ['a.sh', 'PASS=${PASS:-{P}}'], ['Dockerfile', 'ENV DB_PASSWORD {P}'],
  ['a.tf', 'variable "db_password" {\n  type = string\n  default = "{P}"\n}'], ['a.xml.html', '<password>{P}</password>'], ['a.ps1', '$password = "{P}"'], ['a.ts', 'const password = 12345678;', '12345678'],
];

test('nhiều ngôn ngữ và kiểu viết: đều che, số dòng không đổi', () => {
  for (const [file, shape, value = PW] of HIDDEN) {
    const text = shape.replaceAll('{P}', value);
    const r = maskText(text, file);
    assert.ok(!r.text.includes(value) && r.text.includes(MASK), `${file}: ${shape}\n→ ${r.text}`);
    assert.equal(r.text.split('\n').length, text.split('\n').length, shape);
    assert.equal(maskText(text.replaceAll('\n', '\r\n'), file).text.includes(value), false, `CRLF ${shape}`);
  }
});

test('code thường, tên biến, cấu hình quyền: giữ nguyên để còn soát được', () => {
  for (const [file, text] of [
    ['a.ts', 'const token = req.headers["authorization"];'], ['a.ts', 'if (!token) throw new Error("chưa đăng nhập");'], ['a.ts', 'import { hashPassword } from "./mat-ma";'], ['a.ts', 'const password = process.env.DB_PASSWORD;'],
    ['a.ts', 'const isAdmin = token ? "quan-tri" : "khach";'], ['a.ts', 'if (token.kind === "lam-moi") return;'], ['a.ts', 'db.query(token, "SELECT * FROM a WHERE b");'], ['a.ts', 'jwt.sign(a, secret, { algorithm: "HS256" });'],
    ['a.ts', 'const u = "?token=" + encode(token) + "&a=" + b;'], ['a.ts', 'const u = `postgres://${user}:${pass}@${host}`;'], ['a.ts', 'case "token": return "abc";'], ['a.ts', 'password: z.string().min(8, "quá ngắn"),'],
    ['a.ts', 'const tokenTtl = 86400;'], ['a.ts', 'function f(password: string) {\n  return "abc";\n}'], ['a.ts', 'const a = { token, type: "email" };'], ['a.ts', "// the token isn't here, don't worry"], ['a.ts', 'const bypass = "abc";'],
    ['a.ts', 'if (tokens[at]?.kind !== "khac") return;'], ['a.ts', 'h.set("authorization", `Bearer ${token}`);'], ['a.ts', 'const c = ok ? "pass" : "fail";'],
    ['a.ts', 'const x = await fetch("http://localhost:" + port);'], ['a.html', '<input name="password" type="password" placeholder="Nhập">'],
    ['a.yml', 'permissions:\n  id-token: write\n  contents: read'], ['a.yml', 'with:\n  token: ${{ secrets.X }}'], ['a.sh', 'PASSWORD=$OTHER ./chay'], ['a.sh', 'if [ -z "$PASSWORD" ]; then exit 1; fi'], ['a.sh', 'PASSWORD=$(cat /run/x)'],
  ]) {
    const r = maskText(text, file);
    assert.equal(r.text, text, file);
    assert.equal(r.unsure, false, text);
  }
});

test('giá trị đã biết: che cả chỗ khác và dạng viết trong địa chỉ web; chữ ngắn thì không đụng', () => {
  const value = ['Mk', '#2024', 'abc'].join('');
  assert.equal(maskKnown(`f("${value}", "${encodeURIComponent(value)}")`, [value]), `f("${MASK}", "${MASK}")`);
  assert.equal(maskKnown('admin1 admin1', ['admin1']), 'admin1 admin1');
});

test('tệp lớn, dòng dài: không chạy lâu', () => {
  const started = Date.now();
  maskText('const token = a.b(c); '.repeat(6000), 'a.ts');
  maskText('password '.repeat(15000), 'a.yml');
  maskText(`x: ${'a:'.repeat(60000)}`, 'a.yml');
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
});
