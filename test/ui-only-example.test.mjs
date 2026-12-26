// Bản chạy thử mẫu cho app Vite chỉ có giao diện: chạy trọn đường bằng chứng với trình duyệt thật.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXAMPLE } from './feature-repo.mjs';
import { makeRepo } from './helpers.mjs';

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
  // node_modules là thư mục thật, chỉ mượn từng gói: bản chạy thử ghi kết quả dựng vào đây, không được ghi sang app mẫu.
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
    child.on('close', (code) => resolve({ code, out, child }));
  });
}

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
  const opened = await run(root, ['bang-chung/try.mjs'], { until: /Ctrl\+C/ });
  try {
    const origin = /(http:\/\/127\.0\.0\.1:\d+)/.exec(opened.out)?.[1];
    assert.ok(origin, opened.out);
    const reset = (method) => fetch(`${origin}/__thu/lam-lai`, { method });
    assert.deepEqual(await (await reset('POST')).json(), { ok: true, run: null });
    assert.equal((await reset('GET')).status, 405);
  } finally { opened.child.kill(); }
});
