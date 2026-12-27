// Bản chạy thử mẫu cho app Vite chỉ có giao diện: chạy trọn đường bằng chứng với trình duyệt thật.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXAMPLE } from './feature-repo.mjs';
import { makeRepo, write } from './helpers.mjs';

const TRY = fs.readFileSync(new URL('../examples/chi-giao-dien/try.mjs', import.meta.url), 'utf8');
const CHANNEL = process.platform === 'win32' ? 'msedge' : 'chrome';
const FILES = {
  'package.json': { name: 'app-giao-dien', version: '1.0.0', type: 'module' },
  '.gitignore': 'node_modules\nbang-chung/ket-qua/\n',
  'index.html': '<!doctype html><html lang="vi"><meta charset="utf-8"><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>\n',
  'main.js': `const box = document.querySelector('#app');
const show = () => { box.textContent = 'Số lần: ' + (localStorage.getItem('n') ?? 0); };
document.body.addEventListener('click', () => { localStorage.setItem('n', Number(localStorage.getItem('n') ?? 0) + 1); show(); });
show();
`,
  'bang-chung/try.mjs': TRY,
  'bang-chung/dem/vi-du.md': '# Việc đếm\n\n## K1. Bấm một lần\n- Phải thấy: "Số lần: 1"\n\n## K2. Mở lại từ đầu\n- Phải thấy: "Số lần: 0"\n',
  'bang-chung/dem/vi-du.spec.ts': `import { test } from '@playwright/test';
import { evidence } from '../../harness/evidence/index.mjs';
const { step } = evidence(test);
test('K1 Bấm một lần', async ({ page }) => {
  await step(page, 'Lan', 'mở trang', async () => { await page.goto('/'); });
  await step(page, 'Lan', 'bấm', async () => { await page.locator('#app').click(); });
});
test('K2 Mở lại từ đầu', async ({ page }) => {
  await step(page, 'Lan', 'mở trang', async () => { await page.goto('/'); });
});
`,
  'playwright.config.ts': `import { defineConfig } from '@playwright/test';
const port = process.env.HARNESS_EVIDENCE_PORT;
export default defineConfig({
  testDir: 'bang-chung', outputDir: 'bang-chung/ket-qua/tam', workers: 1, retries: 0,
  reporter: [['line'], [process.env.HARNESS_EVIDENCE_REPORTER ?? 'list']],
  use: { baseURL: 'http://127.0.0.1:' + port, channel: '${CHANNEL}' },
  projects: [{ name: 'may-tinh', use: { viewport: { width: 1000, height: 700 } } }],
  webServer: { command: 'node bang-chung/try.mjs', url: 'http://127.0.0.1:' + port + '/' },
});
`,
};

function uiRepo() {
  const root = makeRepo(FILES, { evidence: { command: 'node node_modules/@playwright/test/cli.js test', screens: ['may-tinh'] } });
  fs.cpSync(fileURLToPath(new URL('../core/', import.meta.url)), path.join(root, 'harness'), { recursive: true, filter: () => true });
  // node_modules là thư mục thật, chỉ mượn từng gói: Vite ghi đồ tạm vào đây, không được ghi sang app mẫu.
  fs.mkdirSync(path.join(root, 'node_modules'));
  for (const name of ['vite', '@playwright']) fs.symlinkSync(path.join(EXAMPLE, 'node_modules', name), path.join(root, 'node_modules', name), 'junction');
  return root;
}

function run(root, args, { env = {}, until } = {}) {
  return new Promise((resolve) => {
    const { CI: _ci, GITHUB_ACTIONS: _gh, NODE_ENV: _env, ...own } = process.env;
    const child = spawn(process.execPath, args, { cwd: root, env: { ...own, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    for (const s of [child.stdout, child.stderr]) {
      s.setEncoding('utf8');
      s.on('data', (text) => { out += text; if (until?.test(out)) resolve({ out, child }); });
    }
    // Hỏng thì phải đỏ chứ không treo cả bộ test.
    const timer = setTimeout(() => { child.kill(); out += '\n(quá giờ)'; }, 90_000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, child }); });
  });
}
const originOf = (opened) => {
  const origin = /(http:\/\/127\.0\.0\.1:\d+)/.exec(opened.out)?.[1];
  assert.ok(origin, opened.out);
  return origin;
};
const START = { until: /Ctrl\+C/ };
const script = async (origin) => {
  const html = await (await fetch(`${origin}/`)).text();
  return (await fetch(origin + /src="([^"]+\.js)"/.exec(html)[1])).text();
};

test('check --evidence trên app chỉ có giao diện: đạt, bản chạy thử trả đúng mã lần chạy, không ghi vào dist', async () => {
  const root = uiRepo();
  const { code, out } = await run(root, ['harness/check.mjs', '--evidence']);
  assert.equal(code, 0, out);
  const result = JSON.parse(fs.readFileSync(path.join(root, 'bang-chung/ket-qua/ket-qua.json'), 'utf8'));
  assert.deepEqual(result.items.map((i) => [i.id, i.status, i.server === result.run]), [['K1', 'passed', true], ['K2', 'passed', true]]);
  assert.ok(!fs.existsSync(path.join(root, 'dist')));
});

test('chạy tay: có địa chỉ, chỉ nhận POST để làm lại; NODE_ENV=production thì từ chối', async () => {
  const root = uiRepo();
  const refused = await run(root, ['bang-chung/try.mjs'], { env: { NODE_ENV: 'production' } });
  assert.notEqual(refused.code, 0);
  assert.match(refused.out, /NODE_ENV=production/);
  fs.mkdirSync(path.join(root, 'public/anh'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public/anh/a.svg'), '<svg/>');
  const opened = await run(root, ['bang-chung/try.mjs'], START);
  try {
    const origin = originOf(opened);
    const reset = (method) => fetch(`${origin}/__thu/lam-lai`, { method });
    assert.deepEqual(await (await reset('POST')).json(), { ok: true, run: null });
    assert.equal((await reset('GET')).status, 405);
    const get = async (url, accept = '*/*') => { const r = await fetch(origin + url, { headers: { accept } }); return [r.status, r.headers.get('content-type')]; };
    assert.deepEqual(await get('/anh/a.svg'), [200, 'image/svg+xml'], 'tệp trong public');
    for (const url of ['/gio-hang/3', '/nguoi/nguyen.van.a']) assert.deepEqual(await get(url, 'text/html,*/*'), [200, 'text/html; charset=utf-8'], 'đường của app');
    assert.equal((await get('/khong-co.js'))[0], 404);
    assert.equal((await get('/%2e%2e/package.json'))[0], 404);

    const port = new URL(origin).port;
    const busy = await run(root, ['bang-chung/try.mjs'], { ...START, env: { HARNESS_EVIDENCE_PORT: port } });
    assert.notEqual(busy.code ?? 0, 0, 'bộ khung đưa cổng bận thì hỏng, không tự đổi cổng');
    assert.match(busy.out, /EADDRINUSE/);
  } finally { opened.child.kill(); }
});

test('không chạm API thật: không lấy địa chỉ trong .env của app, không theo proxy, trình duyệt bị chặn gọi ra ngoài', async () => {
  const root = uiRepo();
  let hits = 0;
  const real = http.createServer((_req, res) => { hits += 1; res.end('thật'); });
  await new Promise((resolve) => { real.listen(0, '127.0.0.1', resolve); });
  const address = `http://127.0.0.1:${real.address().port}`;
  write(root, {
    '.env': 'VITE_API=http://that-1.invalid\n', '.env.production': 'VITE_API=http://that-2.invalid\n', 'bang-chung/.env.thu': 'VITE_TEN=gia-lap\n',
    'vite.config.js': `export default { server: { proxy: { '/api': '${address}' } }, preview: { proxy: { '/api': '${address}' } } };\n`,
    'main.js': "document.title = String(import.meta.env.VITE_API) + import.meta.env.VITE_TEN;\n",
  });
  const opened = await run(root, ['bang-chung/try.mjs'], START);
  try {
    const origin = originOf(opened);
    const js = await script(origin);
    assert.match(js, /gia-lap/);
    assert.doesNotMatch(js, /\.invalid/);
    assert.equal((await fetch(`${origin}/api/x`, { method: 'POST' })).status, 404);
    assert.equal(hits, 0);
  } finally { opened.child.kill(); real.close(); }
});

test('base riêng, base là CDN, nhiều output, trang con, API giả viết async: đều chạy', async () => {
  const start = async (files) => {
    const root = uiRepo();
    write(root, files);
    const opened = await run(root, ['bang-chung/try.mjs'], START);
    return { opened, origin: originOf(opened) };
  };
  const apps = await Promise.all([
    start({ 'vite.config.js': "export default { base: '/app/' };\n", 'public/logo.svg': '<svg/>', 'public/gioi-thieu/index.html': 'trang con' }),
    start({ 'vite.config.js': "export default { base: 'https://cdn.invalid/x/', build: { rollupOptions: { output: [{ format: 'es' }, { format: 'es', entryFileNames: 'hai/[name].js' }] } } };\n" }),
    start({ 'bang-chung/try.mjs': TRY.replace('_res) { return false; }', "_res) { if (_url !== '/api/x') return false; let s = ''; for await (const c of _req) s += c; _res.end(s); return true; }") }),
  ]);
  try {
    const [own, cdn, fake] = apps.map((a) => a.origin);
    const text = async (url, options) => { const r = await fetch(url, options); return [r.status, await r.text()]; };
    assert.match((await text(`${own}/`))[1], /src="\/app\//, 'vào "/" thì được đưa tới base');
    assert.equal((await text(`${own}/app/logo.svg`))[0], 200);
    assert.equal((await text(`${own}/logo.svg`))[0], 404, 'thiếu base là liên kết hỏng, phải lộ ra');
    assert.deepEqual(await text(`${own}/app/gioi-thieu/`), [200, 'trang con']);
    assert.doesNotMatch((await text(`${cdn}/`))[1], /cdn\.invalid/);
    assert.match(await script(cdn), /Số lần/);
    assert.deepEqual(await text(`${fake}/api/x`, { method: 'POST', body: 'gửi' }), [200, 'gửi']);
    assert.match(await script(fake), /Số lần/);
  } finally { for (const a of apps) a.opened.child.kill(); }
});

test('trình duyệt thật: gọi, tải ảnh, script từ địa chỉ thật đều không tới nơi; data: và worker của app vẫn chạy', async () => {
  const root = uiRepo();
  let hits = 0;
  const real = http.createServer((_req, res) => { hits += 1; res.setHeader('access-control-allow-origin', '*'); res.end('thật'); });
  await new Promise((resolve) => { real.listen(0, '127.0.0.1', resolve); });
  write(root, {
    'main.js': `const that = 'http://127.0.0.1:${real.address().port}/x';
const tag = (name) => new Promise((ok) => { const el = document.createElement(name); el.onload = () => ok('tới nơi'); el.onerror = () => ok('chặn'); el.src = that; document.body.append(el); });
const worker = new Promise((ok) => { new Worker('/tho.mjs', { type: 'module' }).onmessage = (e) => ok(e.data); });
const all = await Promise.all([
  fetch(that, { method: 'POST' }).then(() => 'tới nơi', () => 'chặn'), tag('img'), tag('script'),
  fetch('data:text/plain,nhung').then((r) => r.text()), worker,
]);
document.querySelector('#app').textContent = 'Kết quả: ' + all.join(' ');
`,
    'public/tho.mjs': "postMessage('tho');\n",
    'bang-chung/dem/vi-du.md': '# Việc đếm\n\n## K1. Mở trang\n- Phải thấy: "Kết quả: chặn chặn chặn nhung tho"\n',
    'bang-chung/dem/vi-du.spec.ts': FILES['bang-chung/dem/vi-du.spec.ts'].replace(/test\('K1[^]*$/, "test('K1 Mở trang', async ({ page }) => {\n  await step(page, 'Lan', 'mở trang', async () => { await page.goto('/'); });\n});\n"),
  });
  try {
    const { code, out } = await run(root, ['harness/check.mjs', '--evidence']);
    assert.equal(code, 0, out);
    assert.equal(hits, 0);
  } finally { real.close(); }
});

test('hai bản mở cùng lúc, code đổi ở giữa: bản nào vẫn trả đúng code của bản đó', async () => {
  const root = uiRepo();
  const first = await run(root, ['bang-chung/try.mjs'], START);
  write(root, { 'main.js': "document.title = 'ban-hai';\n" });
  const second = await run(root, ['bang-chung/try.mjs'], START);
  try {
    assert.match(await script(originOf(second)), /ban-hai/);
    assert.match(await script(originOf(first)), /Số lần/);
  } finally { first.child.kill(); second.child.kill(); }
});
