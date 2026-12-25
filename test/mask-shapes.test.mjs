// Hai phía kéo ngược nhau của lớp che: mật khẩu ở cách viết hay gặp phải mất, còn lỗi cần soát thì phải còn.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { maskKnown, maskText, MASK } from '../core/lib/second-mask.mjs';

const HUMAN = ['Phong', 'Kham', '@2024'].join('');
const RANDOM = ['q7Rk', '2ZpX', '9vLm', 'T4cW'].join('');
const PLAIN = ['mat', 'khau', 'phongkham'].join('');
const run = (file, text) => { const r = maskText(text, file); return { ...r, text: maskKnown(r.text, r.values) }; };

/** Chỗ này chắc chắn là giá trị, nên không có chữ số cũng che. */
const SURE = [
  ['a.ts', 'const env = z.object({ DB_PASSWORD: z.string().default("{P}") });'],
  ['a.ts', 'cleanEnv(process.env, { DB_PASSWORD: str({ default: "{P}" }) });'],
  ['a.ts', 'password: text("password").notNull().default("{P}"),'],
  ['a.ts', "t.string('password').defaultTo('{P}');"],
  ['a.ts', "yargs.option('password', { type: 'string', default: '{P}' });"],
  ['a.ts', 'const passwords: Record<string, string> = {\n  admin: "{P}",\n};'],
  ['a.ts', 'const passwords: { [k: string]: string } = { admin: "{P}" };'],
  ['a.ts', 'if ("{P}" === password) ok();'],
  ['a.ts', 'switch (password) {\n  case "{P}": return true;\n}'],
  ['a.ts', 'const password = /* tạm */ "{P}";'],
  ['a.ts', 'const password = isProd\n  ? process.env.DB_PASSWORD\n  : "{P}";'],
  ['a.ts', 'const a = { value: "{P}", name: "password" };'],
  ['a.tsx', '<Input type="password" defaultValue="{P}" />'],
  ['a.html', '<input value="{P}" name="password">'],
  ['a.ts', "await sql`INSERT INTO users (email, password) VALUES ('admin@x.invalid', '{P}')`;"],
  ['m/1.sql', "INSERT INTO users (email, password) VALUES\n  ('a@x.invalid', 'x'),\n  ('admin@x.invalid', '{P}');"],
  ['a.go', 'var jwtSecret = []byte("{P}")'],
  ['a.py', "'PASSWORD': env('DB_PASSWORD', default='{P}'),"],
  ['a.py', "PASSWORD = os.getenv('DB_PASSWORD') or '{P}'"],
  ['a.py', "p.add_argument('--password', default='{P}')"],
  ['a.rb', 'password = ENV.fetch("DB_PASSWORD") { "{P}" }'],
  ['a.php', "$db = new PDO($dsn, 'root', '{P}');"],
  ['a.php', "mysqli_connect('localhost', 'root', '{P}', 'pk');"],
  ['a.rs', 'let password = env::var("DB_PASSWORD").unwrap_or("{P}".to_string());'],
  ['a.kt', 'val password = System.getenv("DB_PASSWORD") ?: "{P}"'],
  ['a.ps1', '$password = ConvertTo-SecureString "{P}" -AsPlainText -Force'],
  ['a.sh', 'echo "{P}" | docker login -u a --password-stdin'],
  ['redis.conf', 'requirepass {P}'],
  ['a.ts', 'const JWT_KEY = "{P}";'],
  ['a.ts', 'const testPass = "{P}";'],
  ['a.ts', 'export const TEST_PASS = "{P}";'],
  ['a.ts', 'const allPass = "{P}";'],
];

/** Chỗ này chỉ gần tên nhạy cảm: che khi chuỗi trông như mật khẩu. */
const NEAR = [
  ['a.ts', 'const secret = new TextEncoder().encode("{P}");'],
  ['a.ts', 'const h = { Authorization: "Basic " + btoa("admin:{P}") };'],
  ['a.ts', 'const h = { Authorization: `Basic ${btoa("admin:{P}")}` };'],
  ['a.ts', 'await page.getByLabel("Mật khẩu").fill("{P}");'],
  ['docker-compose.yml', 'test: ["CMD", "mysqladmin", "ping", "-uroot", "-p{P}"]'],
  ['a.ts', 'const adminPin = "{P}";'],
  ['a.ts', 'const users = [{ u: "admin", p: "{P}" }];'],
  ['a.ts', '// mật khẩu admin là {P}'],
  ['a.ts', 'const passwordHash = await scrypt(\n  chuan("{P}"),\n  16,\n);'],
  ['a.ts', 'await api.login({\n  password: buoc(\n    "{P}",\n  ),\n});'],
];

test('mật khẩu ở cách viết hay gặp: mất khỏi gói, số dòng còn nguyên', () => {
  const missed = [];
  for (const [shapes, values] of [[SURE, [HUMAN, RANDOM, PLAIN]], [NEAR, [HUMAN, RANDOM]]]) {
    for (const [file, shape] of shapes) for (const value of values) {
      const text = shape.replaceAll('{P}', value);
      const r = run(file, text);
      if (r.text.includes(value) || !r.text.includes(MASK) || r.unsure || r.text.split('\n').length !== text.split('\n').length) missed.push(`${file}: ${shape}\n  → ${r.text}`);
    }
  }
  assert.deepEqual(missed, []);
});

test('lỗi cần soát và cấu hình thường: giữ nguyên từng chữ', () => {
  const lost = [];
  for (const [file, text] of [
    ['a.js', `db.query("SELECT * FROM users WHERE name='" + name + "' AND password='" + req.body.password + "'");`],
    ['a.php', `$q = "SELECT * FROM users WHERE password = '$_POST[pass]'";`],
    ['a.php', `$q = "SELECT * FROM users WHERE password = '{$_POST['pass']}'";`],
    ['a.php', `$q = "SELECT * FROM users WHERE password = '$row->pass' AND a = 1";`],
    ['a.php', `$q = "SELECT * FROM users WHERE password = '" . $_POST['pass'] . "'";`],
    ['a.py', `cur.execute(f"SELECT * FROM users WHERE password = '{password}'")`],
    ['a.ts', 'db.query(`SELECT * FROM users WHERE token = \'${req.query.token}\' AND a = 1`);'],
    ['a.ts', 'fetch(url, { credentials: "include" });'], ['a.ts', 'fetch(url, { credentials: "same-origin" });'],
    ['a.ts', 'const auth = { tokenStorage: "localStorage" };'], ['a.ts', 'const auth = { tokenStorage: "cookie" };'],
    ['a.ts', 'const ROUTES = { resetPassword: "/api/reset-password", token: "/api/token" };'],
    ['openapi.yaml', 'paths:\n  /reset-password:\n    post:\n      security: []\n      summary: ai cũng gọi được\n'],
    ['.github/workflows/a.yml', 'jobs:\n  rotate-secrets:\n    runs-on: ubuntu-latest\n    permissions: write-all\n    steps:\n      - run: echo hi\n'],
    ['a.ts', 'if (tokenType === "refresh") allow();'], ['a.ts', 'if ("refresh" === tokenType) allow();'],
    ['a.ts', 'const t = { wrongPassword: "Sai mật khẩu hoặc tài khoản không tồn tại" };'],
    ['a.ts', 'const { password, ...safe } = user; return pick(user, ["id", "password", "role"]);'],
    ['a.ts', 'const passwordHash = createHash("md5").update(password).digest("hex");'],
    ['a.ts', 'tokenScope: z.enum(["read", "admin"]),'],
    ['a.ts', 'export const users = pgTable("users", {\n  password: text("password").notNull(),\n  role: text("role").default("khach"),\n});'],
    ['a.ts', 'function resetPassword(user: User) {\n  log("buoc2-doi-mat-khau");\n  return "xong-buoc-2";\n}'],
    ['a.ts', 'const env = z.object({ DB_PASSWORD: z.string(), APP_REGION: z.string().default("ap-southeast-1") });'],
    ['a.ts', 'res.redirect("/login?token=" + token + "&next=" + req.query.next);'], ['a.tsx', '<Label htmlFor="password">Mật khẩu</Label>'],
    ['a.ts', "export function dropped(tokens, kind = 'table') {}"], ['a.ts', "const mustPass = ['git push', 'git status'];"],
    ['a.ts', 'switch (token) {\n  case "if": return 1;\n}'],
    ['a.ts', 'const SECRET_ENV = "DB_PASSWORD";'], ['a.ts', 'const key = process.env["STRIPE_SECRET_KEY"];'],
    ['a.sql', "INSERT INTO users (email, password) VALUES ($1, $2);"],
    ['a.json', '{\n  "tokens": {\n    "type": "text",\n    "primaryKey": true\n  }\n}'],
  ]) {
    const r = run(file, text);
    if (r.unsure || r.text !== text) lost.push(`${file}: ${text}\n  → ${r.unsure ? '(bỏ cả tệp)' : r.text}`);
  }
  assert.deepEqual(lost, []);
});

test('chuỗi SQL có cả mật khẩu viết thẳng lẫn phép nối: che chữ, giữ khung và biến', () => {
  assert.equal(run('a.js', `q("UPDATE u SET password='${HUMAN}" + req.body.duoi + "' WHERE id=" + id);`).text, `q("UPDATE u SET password='${MASK}" + req.body.duoi + "' WHERE id=" + id);`);
  assert.equal(run('a.ts', `const loiPassword = "Mật khẩu mặc định của quản trị là ${HUMAN} nhé";`).text, `const loiPassword = "Mật khẩu mặc định của quản trị là ${MASK} nhé";`);
  assert.ok(!run('a.ts', 'const password = "ngua xe pin ghim dung";').text.includes('ngua xe'), 'cụm từ ghép không dấu là mật khẩu, không phải lời văn');
});

test('chữ lặp dài: không chạy lâu, quá giờ thì không gửi chứ không treo', () => {
  for (const [file, text] of [['a.ts', 'a.'.repeat(75_000)], ['a.ts', 'a-'.repeat(75_000)], ['a.ts', 'token = ['.repeat(16_000)], ['a.sh', 'curl '.repeat(30_000)], ['a.sh', 'mysql '.repeat(25_000)], ['a.ts', 'password "'.repeat(15_000)], ['a.ts', 'token(`'.repeat(20_000)]]) {
    const started = Date.now();
    run(file, text);
    assert.ok(Date.now() - started < 6000, `${text.slice(0, 12)}: ${Date.now() - started} ms`);
  }
});
