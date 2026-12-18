// Đọc tĩnh kịch bản: mã khớp ví dụ, dấu giả lập (đỏ), bước làm hộ (ghi chú trên trang).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readScripts } from '../core/lib/evidence-scripts.mjs';

const HEAD = "import { test } from '@playwright/test';\n";
const DIR = 'bang-chung/muon';
/** files: đường dẫn tính từ gốc repo. Trả kết quả đọc việc "muon" có ví dụ ids. */
function read(files, ids = ['V1', 'K1']) {
  const all = Object.fromEntries(Object.entries(files).map(([p, c]) => [p.includes('/') ? p : `${DIR}/${p}`, c]));
  const { findings, notes } = readScripts({
    dir: DIR, files: Object.keys(all), read: (p) => all[p] ?? null, examples: ids.map((id, i) => ({ id, line: i + 3 })),
  });
  return { red: findings.map((f) => `${f.file}:${f.line ?? ''} ${f.message}`).join('\n'), notes };
}
const both = (v1 = '', k1 = '') => `${HEAD}test('V1 Mượn', async ({ page }) => { ${v1} });\ntest("K1 Không được", async ({ page }) => { ${k1} });\n`;

test('mỗi mã đúng một test có tên viết thẳng: không lỗi, không ghi chú', () => {
  assert.deepEqual(read({ 'a.spec.ts': both() }), { red: '', notes: {} });
  assert.equal(read({ 'a.spec.ts': `${HEAD}test(\`V1 Mượn\`, async () => {});`, 'b.spec.ts': `${HEAD}test('K1 Không', async () => {});` }).red, '');
});

test('mã không có test, test không có mã, mã lạ, hai test cùng mã: đỏ, chỉ đúng chỗ', () => {
  assert.match(read({ 'a.spec.ts': both() }, ['V1', 'K1', 'V2']).red, /vi-du\.md:5 V2 chưa có test/);
  assert.match(read({}, ['V1']).red, /vi-du\.md:3 V1 chưa có test/);
  assert.match(read({ 'a.spec.ts': `${both()}test('mở trang', async () => {});` }).red, /a\.spec\.ts:4 .*không bắt đầu bằng mã/);
  assert.match(read({ 'a.spec.ts': both().replace('V1 Mượn', 'V1Mượn') }).red, /a\.spec\.ts:2 .*không bắt đầu bằng mã/);
  assert.match(read({ 'a.spec.ts': `${both()}test('V9 Lạ', async () => {});` }).red, /a\.spec\.ts:4 .*V9.*không có trong vi-du\.md/);
  assert.match(read({ 'a.spec.ts': `${both()}test('V1 Lại', async () => {});` }).red, /a\.spec\.ts:4 .*V1.*a\.spec\.ts:2/);
});

test('tên test không đọc tĩnh được: đỏ', () => {
  for (const name of ["'V1 ' + ten", '`V1 ${ten}`', 'ten', "'V1'.concat(' Mượn')", "['V1 Mượn'][0]"]) {
    assert.match(read({ 'a.spec.ts': both().replace("'V1 Mượn'", name) }).red, /a\.spec\.ts:2 .*chuỗi viết thẳng/, name);
  }
});

test('test bị bỏ qua hay chạy riêng: đỏ ngay ở bản nhanh', () => {
  for (const name of ['test.skip', 'test.only', 'test.fixme', 'test.fail']) {
    assert.match(read({ 'a.spec.ts': both().replace("test('V1", `${name}('V1`) }).red, /a\.spec\.ts:2 /, name);
  }
  assert.match(read({ 'a.spec.ts': both('test.skip();') }).red, /a\.spec\.ts:2 /);
  assert.match(read({ 'a.spec.ts': both('test.skip(true, "bận");') }).red, /a\.spec\.ts:2 /);
});

test('giả lập mạng hoặc tự dựng trang: đỏ, kể cả ở tệp phụ; chữ trong chú thích hay chuỗi thì không', () => {
  const fakes = [
    "await page.route('**/api/**', (r) => r.fulfill({}));", "await page.context().routeFromHAR('a.har');", "await page.setContent('<p>x</p>');",
    'await page.addInitScript(() => {});', "await page['route']('x', f);", "await page.routeWebSocket('x', f);", "await page.goto('data:text/html,<p>x</p>');",
    'const gia = page.setContent; await gia.call(page, x);',
    "const { route: chan } = page; await chan.call(page, 'x', f);", 'const { goto, route } = page;', "await page./* a */route/* b */('x', f);", "await page./* a\u00A0*/ route('x', f);",
    "await page.addScriptTag({ content: 'x' });", "await page.addStyleTag({ content: 'li { display: none }' });", "await page.exposeFunction('fetch', f);",
  ];
  for (const code of fakes) assert.match(read({ 'a.spec.ts': both(code) }).red, /a\.spec\.ts:2 .*(giả lập|tự dựng)/, code);
  assert.match(read({ 'a.spec.ts': both(), 'phu.ts': "export const gia = (page) => page.route('x', f);" }).red, /phu\.ts:1 .*giả lập/);
  const shared = { 'a.spec.ts': HEAD + "import { gia } from '../chung/gia.ts';\n" + both(), 'bang-chung/chung/gia.ts': "export { gia } from './that.ts';", 'bang-chung/chung/that.ts': "\nexport const gia = (page) => page.setContent('x');" };
  assert.match(read(shared).red, /bang-chung\/chung\/that\.ts:2 /, 'tệp phụ import qua tệp khác');
  const outside = { 'a.spec.ts': HEAD + "import { gia } from '../../src/thu.ts';\n" + both(), 'src/thu.ts': "import type { Page } from '@playwright/test';\nexport const gia = (page: Page) => page.route('x', f);" };
  assert.match(read(outside).red, /src\/thu\.ts:2 /, 'tệp phụ nằm ngoài thư mục bằng chứng');
  assert.equal(read({ 'a.spec.ts': both("// page.route( không dùng\n await step('gọi page.setContent(');") }).red, '');
  assert.equal(read({ 'a.spec.ts': HEAD + "import { app } from '../../src/app.ts';\n" + both(), 'src/app.ts': "app.route('/api', x);" }).red, '', 'route của máy chủ không phải giả lập');
});

test('hàm của chính kịch bản trùng tên route: không phải giả lập; page.route ở cùng tệp thì vẫn đỏ', () => {
  const own = `${HEAD}const duong = { route: (ten) => '/' + ten };\nconst khac = { route(ten) { return ten; } };\n`;
  const body = "await page.goto(duong.route('a')); await page.goto(khac.route('b'));";
  assert.equal(read({ 'a.spec.ts': own + both(body) }).red, '');
  assert.match(read({ 'a.spec.ts': `${own}${both(`${body} await page.route('x', f);`)}` }).red, /giả lập/);
  assert.match(read({ 'a.spec.ts': `${own}${both("await nguoi.duong.route('x', f);")}` }).red, /giả lập/, 'duong ở đây là thuộc tính của thứ khác');
});

test('bước làm hộ viết vòng: khóa force trong ngoặc, tùy chọn để ở biến, waitForFunction', () => {
  const kinds = (code) => read({ 'a.spec.ts': both(code) }).notes.V1?.map((n) => n.kind);
  for (const code of ["const o = { ['force']: true }; await nut.click(o);", "await nut.click({ 'force': true });", 'const force = true; await nut.click({ force });']) assert.deepEqual(kinds(code), ['force'], code);
  assert.deepEqual(kinds('await page.waitForFunction(() => { document.body.innerHTML = x; return true; });'), ['evaluate']);
});

test('tệp phụ có bước làm hộ: chỉ ghi cho ví dụ gọi tới nó, kể cả gọi qua hàm khác hay đổi tên khi import', () => {
  const files = {
    'a.spec.ts': `${HEAD}import { moTrang, muonNhanh as nhanh } from './phu.ts';\nconst chuanBi = (p) => nhanh(p);\ntest('V1 Mượn', async ({ page }) => { await chuanBi(page); });\ntest('K1 Không', async ({ page }) => { await moTrang(page); });`,
    'phu.ts': "export const moTrang = (p) => p.goto('/');\nasync function goi(p) { await p.evaluate(() => 1); }\nexport async function muonNhanh(p) { await goi(p); }\n",
  };
  assert.deepEqual(Object.keys(read(files).notes), ['V1']);
  const outside = { ...files, 'phu.ts': `${files['phu.ts']}page.evaluate(() => 1);\n` };
  assert.deepEqual(Object.keys(read(outside).notes).sort(), ['K1', 'V1'], 'nằm ngoài mọi hàm thì ghi cho mọi ví dụ');
});

test('bước làm hộ: ghi chú đúng ở ví dụ dùng nó', () => {
  const kinds = (code) => read({ 'a.spec.ts': both(code) }).notes.V1?.map((n) => [n.kind, n.action]);
  assert.deepEqual(kinds('await page.evaluate(() => 1);'), [['evaluate', true]]);
  assert.deepEqual(kinds("await page.request.post('/api/loans');"), [['api', true]]);
  assert.deepEqual(kinds("await fetch('/api/loans');"), [['api', true]]);
  assert.deepEqual(kinds("await nut.click({ force: true });"), [['force', true]]);
  assert.deepEqual(kinds("await nut.dispatchEvent('click');"), [['dispatchEvent', true]]);
  assert.deepEqual(kinds("await page.context().addCookies([]);"), [['login', false]]);
  assert.deepEqual(kinds("await page.goto('/__thu/vao/lan');"), [['login', false]]);
  assert.equal(kinds('await nut.click({ force: false });'), undefined);
  const { notes } = read({ 'a.spec.ts': both('await page.evaluate(() => 1);') });
  assert.deepEqual(Object.keys(notes), ['V1'], 'K1 không dùng thì không bị ghi');
  assert.equal(notes.V1[0].file, `${DIR}/a.spec.ts`);
  assert.equal(notes.V1[0].line, 2);
});

test('bước làm hộ nằm ngoài thân test hoặc trong tệp phụ: ghi cho mọi ví dụ của kịch bản đó', () => {
  const inSpec = read({ 'a.spec.ts': `${both()}\nasync function vao(page) { await page.evaluate(() => 1); }` });
  assert.deepEqual(Object.keys(inSpec.notes).sort(), ['K1', 'V1']);
  const helper = { 'a.spec.ts': `${HEAD}import { vao } from './phu.ts';\ntest('V1 Mượn', async () => {});`, 'b.spec.ts': `${HEAD}test('K1 Không', async () => {});`, 'phu.ts': 'export const vao = (p) => p.evaluate(() => 1);' };
  assert.deepEqual(Object.keys(read(helper).notes), ['V1'], 'kịch bản không import tệp phụ thì không bị ghi');
});
