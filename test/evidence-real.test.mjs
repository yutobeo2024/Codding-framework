// Bằng chứng chạy bằng Playwright và trình duyệt thật. Các ca chỉ cần công cụ giả nằm ở rules-evidence.test.mjs.
// Ca hiếm chạy trên một app nhỏ kiểu CommonJS, vừa nhanh vừa thử luôn repo không phải ESM; ca chính chạy trên app mẫu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import { addHarness, EXAMPLE, exampleRepo } from './feature-repo.mjs';
import { runInit } from '../init/init.mjs';
import { commitAll, gitIn, makeRepo, write } from './helpers.mjs';
import { target } from './init-helpers.mjs';

const CHANNEL = process.platform === 'win32' ? 'msedge' : 'chrome';

// ---- App nhỏ: mỗi đường là một kiểu trang. ----
const SERVER = `const http = require('node:http');
const fs = require('node:fs');
fs.writeFileSync('pid.txt', String(process.pid));
const page = (script) => '<!doctype html><meta charset="utf-8"><body><p id="a">Đang tải…</p><script>' + script + '</script>';
const set = "const a = document.getElementById('a');";
const PAGES = {
  '/cham': page(set + "fetch('/tra-loi-cham').then((r) => r.text()).then((t) => { a.textContent = t; });"),
  '/khong-yen': page(set + "let n = 0; setInterval(() => { a.textContent = 'Lần ' + n++; }, 100);"),
  '/cho-mai': page("fetch('/khong-tra-loi');"),
  '/mo-mai': page(set + "new EventSource('/dong-su-kien'); a.textContent = 'Xong';"),
  '/dai': page(set + "a.textContent = 'Đầu trang'; document.body.insertAdjacentHTML('beforeend', '<div style=\\"height:5000px\\"></div><p>Cuối trang</p>');"),
  '/cat': page(set + "a.textContent = 'Máy chiếu, hạn 15/03/2026, đang mượn'; a.style.cssText = 'width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis'; document.body.insertAdjacentHTML('beforeend', '<span style=\\"position:absolute;width:1px;height:1px;overflow:hidden\\">Chỉ cho trình đọc màn hình</span>');"),
  '/an': page(set + "a.textContent = 'Xong'; document.body.insertAdjacentHTML('beforeend', '<p style=\\"opacity:0\\">Chữ trong suốt</p><p style=\\"font-size:0\\">Chữ cỡ không</p><p style=\\"position:absolute;left:-9999px\\">Chữ ngoài màn hình</p><p style=\\"color:transparent;background:linear-gradient(red,blue);background-clip:text\\">Chữ chuyển sắc</p>');"),
  '/hoi-khi-roi': page(set + "a.textContent = 'Đang nhập dở'; addEventListener('beforeunload', (e) => e.preventDefault());"),
  '/nhung': page(set + "a.textContent = 'Xong'; document.body.insertAdjacentHTML('beforeend', '<iframe srcdoc=\\"<p>Máy chiếu trong khung</p>\\"></iframe>'); alert('Máy chiếu trong hộp thoại'); window.open('/cua-so');"),
  '/cua-so': page(set + "a.textContent = 'Máy chiếu ở cửa sổ khác';"),
};
http.createServer((req, res) => {
  if (req.url === '/__thu/lam-lai') return res.end(JSON.stringify({ ok: true, run: process.env.GIA_MA ?? process.env.HARNESS_EVIDENCE_RUN }));
  if (req.url === '/tra-loi-cham') return setTimeout(() => res.end('Máy chiếu của Lan'), 1200);
  if (req.url === '/khong-tra-loi') return;
  if (req.url === '/dong-su-kien') { res.writeHead(200, { 'content-type': 'text/event-stream' }); return res.write(': mở\\n\\n'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(PAGES[req.url] ?? 'ok');
}).listen(Number(process.env.HARNESS_EVIDENCE_PORT), '127.0.0.1');
`;
const CONFIG = (channel) => `const { defineConfig } = require('@playwright/test');
const port = process.env.HARNESS_EVIDENCE_PORT;
module.exports = defineConfig({
  testDir: 'bang-chung', outputDir: 'bang-chung/ket-qua/tam', workers: 1, retries: 0,
  reporter: [['line'], [process.env.HARNESS_EVIDENCE_REPORTER]],
  use: { baseURL: 'http://127.0.0.1:' + port, channel: '${channel}' },
  projects: [{ name: 'may-tinh', use: { viewport: { width: 1000, height: 700 } } }],
  webServer: { command: 'node server.js', url: 'http://127.0.0.1:' + port + '/' },
});
`;
const taskFiles = (name, url, lines) => ({
  [`bang-chung/${name}/vi-du.md`]: `# Việc ${name}\n\n## K1. Ví dụ\n${lines.join('\n')}\n`,
  [`bang-chung/${name}/vi-du.spec.ts`]: `import { test } from '@playwright/test';
import { evidence } from '../../harness/evidence/index.mjs';
const { step } = evidence(test);
test('K1 Ví dụ', async ({ page }) => {
  await step(page, 'Lan', 'mở trang', async () => { await page.goto('${url}'); });
});
`,
});

function smallRepo(tasks, channel = CHANNEL) {
  const root = makeRepo({
    'package.json': { name: 'app-nho', version: '1.0.0', type: 'commonjs' },
    '.gitignore': 'node_modules\nbang-chung/ket-qua/\npid.txt\n',
    'server.js': SERVER,
    'playwright.config.js': CONFIG(channel),
    ...Object.assign({}, ...tasks.map((t) => taskFiles(...t))),
  }, { evidence: { command: 'node node_modules/@playwright/test/cli.js test', screens: ['may-tinh'] } });
  addHarness(root);
  return root;
}

/** Chạy node, không chặn vòng lặp để test còn giữ được cổng hay máy chủ của nó. */
function node(args, { cwd, env = {}, until } = {}) {
  return new Promise((resolve) => {
    const { CI: _ci, GITHUB_ACTIONS: _gh, ...own } = process.env;
    const child = spawn(process.execPath, args, { cwd, env: { ...own, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    for (const s of [child.stdout, child.stderr]) {
      s.setEncoding('utf8');
      s.on('data', (text) => { out += text; if (until?.test(out)) resolve({ out, child }); });
    }
    child.on('close', (code) => resolve({ code, out, child }));
  });
}
const check = (root, args = [], env = {}) => node(['harness/check.mjs', '--evidence', ...args], { cwd: root, env });
const resultOf = (root) => JSON.parse(fs.readFileSync(path.join(root, 'bang-chung/ket-qua/ket-qua.json'), 'utf8'));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Chiều cao ảnh PNG, đọc thẳng trong phần đầu tệp. */
const pngHeight = (file) => fs.readFileSync(file).readUInt32BE(20);
const edit = (root, file, from, to) => {
  const at = path.join(root, file);
  const text = fs.readFileSync(at, 'utf8');
  assert.ok(text.includes(from), `${file} không còn đoạn "${from}"`);
  fs.writeFileSync(at, text.replace(from, () => to));
};

test('trang thật: chờ đủ dữ liệu rồi mới so; trang không yên là đỏ; chụp cả trang dài; không sót máy chủ', async () => {
  const root = smallRepo([
    ['cham', '/cham', ['- Phải thấy: "Máy chiếu của Lan"']],
    ['ro-cham', '/cham', ['- Phải thấy: "Lan"', '- Không được thấy: "Máy chiếu"']],
    ['khong-yen', '/khong-yen', ['- Phải thấy: "Lần"']],
    ['cho-mai', '/cho-mai', ['- Phải thấy: "Đang tải"']],
    ['mo-mai', '/mo-mai', ['- Phải thấy: "Xong"']],
    ['dai', '/dai', ['- Phải thấy: "Cuối trang"']],
    ['cat', '/cat', ['- Phải thấy: "đang mượn"', '- Phải thấy: "Chỉ cho trình đọc màn hình"']],
    ['an', '/an', ['- Phải thấy: "Chữ trong suốt"', '- Phải thấy: "Chữ cỡ không"', '- Phải thấy: "Chữ ngoài màn hình"', '- Phải thấy: "Chữ chuyển sắc"']],
    ['nhung', '/nhung', ['- Phải thấy: "Xong"', '- Không được thấy: "Máy chiếu"']],
  ]);
  // Máy chủ của người khác, và lỗi do chính kịch bản ném ra cho giống "thiếu trình duyệt".
  const spec = (name) => path.join(root, `bang-chung/${name}/vi-du.spec.ts`);
  for (const [name, body] of [
    ['noi-khac', "const khac = require('node:http').createServer((_, res) => res.end('<p>Xong</p>'));\n  await new Promise((xong) => khac.listen(0, '127.0.0.1', xong));\n  await step(page, 'Lan', 'mở trang', async () => { await page.goto('http://127.0.0.1:' + khac.address().port + '/'); });\n  khac.close();"],
    // Trình duyệt chỉ hỏi "rời trang?" khi người dùng đã bấm vào trang.
    ['roi-trang', "await step(page, 'Lan', 'nhập dở', async () => { await page.goto('/hoi-khi-roi'); await page.click('#a'); });\n  await step(page, 'Lan', 'sang trang khác', async () => { await page.goto('/mo-mai', { timeout: 5000 }); });"],
    ['gia-thieu', "throw new Error(\"browserType.launch: Chromium distribution 'chrome-canary' is not found at C:/chrome.exe\");"],
  ]) {
    write(root, taskFiles(name, '/dai', ['- Phải thấy: "Xong"']));
    fs.writeFileSync(spec(name), fs.readFileSync(spec(name), 'utf8').replace(/await step\(page[\s\S]*?\}\);\n\}\);/, () => `${body}\n});`));
  }
  const { code, out } = await check(root);
  assert.equal(code, 1, out);
  const items = new Map(resultOf(root).items.map((i) => [i.task, i]));
  const problem = (task) => items.get(task).final.problem;
  assert.deepEqual(items.get('roi-trang').final.outside, [], 'câu hỏi rời trang là của trình duyệt, không phải của app');
  for (const task of ['cham', 'ro-cham', 'mo-mai', 'dai', 'roi-trang'])assert.equal(problem(task), null, task);
  assert.match(problem('khong-yen'), /quá 10 giây trang chưa yên \(chữ trên trang còn đổi\)/);
  assert.match(problem('cho-mai'), /quá 10 giây trang chưa yên \(còn chờ GET \/khong-tra-loi\)/);
  const red = [...out.matchAll(/LỖI \[evidence\] bang-chung\/([\w-]+)\//g)].map((m) => m[1]);
  assert.deepEqual([...new Set(red)].sort(), ['cho-mai', 'gia-thieu', 'khong-yen', 'nhung', 'noi-khac', 'ro-cham'], out);
  assert.match(problem('noi-khac'), /trang cuối ở http:\/\/127\.0\.0\.1:\d+, không phải bản chạy thử/);
  assert.deepEqual(items.get('an').final.clipped.sort(), ['Chữ cỡ không', 'Chữ ngoài màn hình', 'Chữ trong suốt'].sort());
  assert.deepEqual(items.get('nhung').final.outside.map((o) => o.where).sort(), ['cửa sổ khác', 'hộp thoại', 'khung nhúng']);
  assert.match(out, /K1, may-tinh: "Không được thấy" mà lại có trong khung nhúng: "Máy chiếu"/);
  assert.deepEqual(items.get('dai').final.size, { width: 1000, height: 700 });
  assert.deepEqual(items.get('cat').final.clipped, ['Máy chiếu, hạn 15/03/2026, đang mượn']);
  assert.deepEqual(items.get('dai').final.clipped, []);
  assert.match(out, /K1, may-tinh: chữ bị cắt hoặc bị ẩn, người dùng có thể không đọc được: "đang mượn"/);
  assert.match(out, /an\/vi-du\.md:3: K1, may-tinh: chữ bị cắt hoặc bị ẩn[^\n]*"Chữ trong suốt", "Chữ cỡ không", "Chữ ngoài màn hình"/);
  for (const where of ['cửa sổ khác', 'hộp thoại']) assert.ok(out.includes(`điều không được thấy có ở ${where}: "Máy chiếu"`), where);
  assert.ok(pngHeight(path.join(root, 'bang-chung/ket-qua', items.get('dai').final.image)) > 5000, 'ảnh phải là cả trang');
  assert.ok(!alive(Number(fs.readFileSync(path.join(root, 'pid.txt'), 'utf8'))), 'máy chủ chạy thử phải tắt');
});

test('đang xem nhầm app của bản code khác: đỏ', async () => {
  const root = smallRepo([['cham', '/cham', ['- Phải thấy: "Máy chiếu của Lan"']]]);
  const { code, out } = await check(root, ['cham'], { GIA_MA: 'lan-chay-khac' });
  assert.equal(code, 1, out);
  assert.match(out, /app vừa xem không phải bản do lần kiểm này bật/);
});

test('máy không có trình duyệt mà cấu hình chọn: CHƯA KIỂM', async () => {
  // Bản thử nghiệm của Chrome: không máy nào của bộ khung cài. Có cài thì test này đỏ và nói rõ.
  const root = smallRepo([['cham', '/cham', ['- Phải thấy: "Máy chiếu của Lan"']]], 'chrome-canary');
  const { code, out } = await check(root);
  assert.equal(code, 3, out);
  assert.match(out, /CHƯA KIỂM.*trình duyệt/);
});

test('app mẫu: hai người, hai cỡ màn hình, kể cả khi có người đang mở cổng mặc định và biến cơ sở dữ liệu trỏ nơi khác', async () => {
  const root = exampleRepo();
  const other = net.createServer((s) => s.destroy()).listen(5181, '127.0.0.1');
  try {
    const { code, out } = await check(root, [], { DATABASE_URL: 'postgres://khong-co.invalid/that' });
    assert.equal(code, 0, out);
  } finally { other.close(); }
  const { items } = resultOf(root);
  assert.equal(items.length, 12);
  const k1 = items.find((i) => i.id === 'K1' && i.screen === 'dien-thoai');
  assert.deepEqual(k1.steps.map((s) => s.who), ['Lan', 'Lan', 'Minh']);
  assert.equal(k1.final.who, 'Minh');
  const page = fs.readFileSync(path.join(root, 'bang-chung/ket-qua/muon-thiet-bi.html'), 'utf8');
  assert.match(page, /ĐẠT/);
  assert.ok(!/KHÔNG ĐẠT|CHƯA ĐỦ/.test(page.replace(/<style[\s\S]*?<\/style>/g, '')));
});

test('repo mới tinh, cài bằng kho bộ khung thật: có sẵn bằng chứng mẫu và đạt ngay', async () => {
  const own = (p) => fs.readFileSync(path.join(EXAMPLE, p), 'utf8');
  const root = target({ '.gitignore': 'node_modules/\ndist/\n', ...Object.fromEntries(['package.json', 'tsconfig.json', 'eslint.config.js'].map((p) => [p, own(p)])) });
  const { text, exitCode } = await runInit({ root, apply: true });
  assert.equal(exitCode, 0, text);
  fs.symlinkSync(path.join(EXAMPLE, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  commitAll(root, 'cài bộ khung');
  const { out } = await node(['harness/check.mjs', '--full'], { cwd: root });
  assert.match(out, /đạt: Bằng chứng chạy thật/, out);
  assert.doesNotMatch(out, /LỖI/, out);
  assert.equal(gitIn(root, 'status', '--porcelain'), '', 'kết quả chạy không được lẫn vào kho');
});

test('app mẫu cài lỗi lộ lượt mượn của người khác, máy chủ trả lời chậm: K1 đỏ cả 5 lần', async () => {
  const root = exampleRepo();
  const file = 'src/features/loans/data/loans.ts';
  edit(root, file, 'eq(loans.borrowerId, viewer.id)', 'sql`true`');
  edit(root, file, "from 'drizzle-orm';", "from 'drizzle-orm';\nimport { sql } from 'drizzle-orm';");
  edit(root, 'harness.json', 'playwright test"', 'playwright test -g K1"'); // chỉ cần K1; các ví dụ khác báo thiếu. Không dùng ^: shell của Windows nuốt mất nó
  for (let n = 1; n <= 5; n++) {
    const { out } = await check(root, [], { TRY_DELAY_MS: '400' });
    for (const screen of ['may-tinh', 'dien-thoai']) {
      assert.match(out, new RegExp(`K1, ${screen}: .*"Không được thấy" mà lại có: "Máy chiếu"`), `lần ${n}: ${out}`);
    }
  }
});

test('bản chạy thử: chỉ dữ liệu giả, không chạy ở production, cổng bận thì không chiếm bừa; app thật không có đường làm hộ', async () => {
  const run = (env, until) => node(['src/server/try.ts'], { cwd: EXAMPLE, env, until });
  const refused = await run({ NODE_ENV: 'production' });
  assert.notEqual(refused.code, 0);
  assert.match(refused.out, /không chạy với NODE_ENV=production/);

  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
  const busy = await run({ HARNESS_EVIDENCE_PORT: String(taken.address().port) });
  taken.close();
  assert.notEqual(busy.code, 0);
  assert.match(busy.out, /EADDRINUSE/);

  const opened = await run({ DATABASE_URL: 'postgres://khong-co.invalid/that' }, /Ctrl\+C/);
  try {
    const origin = /Lan: (http:\/\/127\.0\.0\.1:\d+)/.exec(opened.out)?.[1];
    assert.ok(origin, opened.out);
    assert.equal((await fetch(`${origin}/api/me`)).status, 401, 'chưa chọn người thì vẫn phải bị chặn');
    const entered = await fetch(`${origin}/__thu/vao/minh`, { redirect: 'manual' });
    const cookie = entered.headers.get('set-cookie').split(';')[0];
    assert.deepEqual(await (await fetch(`${origin}/api/me`, { headers: { cookie } })).json(), { name: 'Minh' });
    assert.deepEqual(await (await fetch(`${origin}/__thu/lam-lai`, { method: 'POST' })).json(), { ok: true, run: null });
  } finally { opened.child.kill(); }

  const source = fs.readFileSync(path.join(EXAMPLE, 'src/server/index.ts'), 'utf8') + fs.readFileSync(path.join(EXAMPLE, 'src/server/app.ts'), 'utf8');
  assert.ok(!/__thu|try\.ts/.test(source));
});
