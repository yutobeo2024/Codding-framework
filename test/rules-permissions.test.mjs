// Luật permissions chạy thật bộ ghi trên một app giả nhỏ viết bằng JavaScript thuần.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import rule from '../core/rules/permissions.mjs';
import { commitAll, write } from './helpers.mjs';
import { branchRepo, messages, runRule } from './run-rule.mjs';

const TABLE = `| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác |
|---|---|---|---|---|
| Xem phiếu | GET /notes | không | chỉ của mình | chỉ của mình |
| Xóa phiếu | DELETE /notes/:id | không | được | không |
`;
// App giả: hai chỗ kiểm "của người này" là thứ các ca dưới đây phá.
const APP = `export function createApp() {
  const notes = [{ id: 1, by: 'an', text: 'PHIEU-CUA-AN' }, { id: 2, by: 'binh', text: 'PHIEU-CUA-BINH' }];
  const call = (who) => async (method, path) => {
    if (!who) return { status: 401, body: { error: 'x' } };
    if (method === 'GET' && path === '/notes') return { status: 200, body: notes.filter((n) => n.by === who) };
    const i = notes.findIndex((n) => method === 'DELETE' && path === '/notes/' + n.id && n.by === who);
    if (i < 0) return { status: 404, body: {} };
    notes.splice(i, 1);
    return { status: 200, body: { ok: true } };
  };
  return { call, routes: [{ method: 'ALL', path: '/*' }, { method: 'GET', path: '/notes' }, { method: 'DELETE', path: '/notes/:id' }] };
}
`;
const SETUP = `import { createApp } from '../src/app.mjs';
export default {
  middleware: ['ALL /*'],
  async open() {
    const app = createApp();
    return {
      routes: app.routes,
      as: { 'Chưa đăng nhập': app.call(null), 'Chủ của dữ liệu': app.call('an'), 'Người dùng khác': app.call('binh') },
      marks: { 'Chủ của dữ liệu': ['PHIEU-CUA-AN'], 'Người dùng khác': ['PHIEU-CUA-BINH'] },
      data: { id: 1 },
    };
  },
  requests: {
    'GET /notes': () => ({}),
    'DELETE /notes/:id': (data) => ({ params: { id: data.id }, readBack: ['/notes'] }),
  },
};
`;
// Xóa hết phiếu của An thì đường đọc lại không còn dấu hiệu nào, nên An có thêm một phiếu.
const FILES = {
  'src/app.mjs': APP.replace("{ id: 2,", "{ id: 3, by: 'an', text: 'PHIEU-CUA-AN-2' }, { id: 2,"),
  'quyen/dung.mjs': SETUP,
  'quyen/bang.md': TABLE,
};
const PERMISSIONS = { table: 'quyen/bang.md', setup: 'quyen/dung.mjs', command: 'node' };
const CONFIG = { heavy: { paths: ['src/**'], permissions: PERMISSIONS } };

async function check(changes = {}, { config = CONFIG, mode } = {}) {
  const root = branchRepo(FILES, config);
  write(root, Object.fromEntries(Object.entries(changes).map(([p, edit]) => {
    const text = edit(FILES[p]);
    assert.notEqual(text, FILES[p], `ca thử không đổi được ${p}`);
    return [p, text];
  })));
  commitAll(root);
  const r = await runRule(rule, root, { mode });
  return { ...r, text: messages(r.findings), noteText: messages(r.notes) };
}
const swap = (a, b) => (s) => s.replace(a, b);

test('không khai thì chưa áp dụng; mẫu đúng thì xanh; --fast để dành', async () => {
  assert.equal((await check({}, { config: {} })).status, 'not-applicable');
  const r = await check();
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.reason, /6 ô/);
  assert.deepEqual(r.notes, []);
  const hidden = await check({
    'src/app.mjs': swap("routes: [", "routes: [{ method: 'ALL', path: '/xuat-khach' }, "), 'quyen/dung.mjs': swap("['ALL /*']", "['ALL /*', 'ALL /xuat-khach']"),
  });
  assert.equal(hidden.status, 'ok', hidden.text);
  assert.match(hidden.noteText, /ALL \/xuat-khach/, 'đường thật giấu trong middleware phải được kể tên');
  assert.equal((await check({}, { mode: 'fast' })).status, 'deferred');
  assert.match((await check({ 'quyen/bang.md': swap('| được |', '| có |') }, { mode: 'fast' })).text, /bang\.md:4 .*"có"/);
});

test('bỏ điều kiện "của người này" ở đọc và ở ghi: đỏ, đúng vai', async () => {
  assert.match((await check({ 'src/app.mjs': swap('notes.filter((n) => n.by === who)', 'notes') })).text, /GET \/notes\), Người dùng khác: LỘ/);
  assert.match((await check({ 'src/app.mjs': swap(" && n.by === who);\n", ');\n') })).text, /DELETE \/notes\/:id\), Người dùng khác: .*ĐÃ ĐỔI/);
});

test('đáp 404 nhưng vẫn xóa: đỏ', async () => {
  const r = await check({ 'src/app.mjs': (s) => s.replace(" && n.by === who);\n", ');\n').replace("notes.splice(i, 1);", "const mine = notes[i].by === who; notes.splice(i, 1); if (!mine) return { status: 404, body: {} };") });
  assert.match(r.text, /Người dùng khác: .*404.*ĐÃ ĐỔI/);
});

test('đường ghi, ô "chỉ của mình": app đúng (404) thì xanh, app thủng thì đỏ; ô "được" thì nêu cho chủ dự án xem', async () => {
  const cell = (value) => ({ 'quyen/bang.md': swap('| không | được | không |', `| không | được | ${value} |`) });
  const open = { 'src/app.mjs': swap(' && n.by === who);\n', ');\n') };
  const good = await check(cell('chỉ của mình'));
  assert.equal(good.status, 'ok', good.text);
  assert.match((await check({ ...cell('chỉ của mình'), ...open })).text, /DELETE \/notes\/:id\), Người dùng khác: .*DỮ LIỆU CỦA CHỦ ĐÃ ĐỔI/);
  const allowed = await check({ ...cell('được'), ...open });
  assert.equal(allowed.status, 'ok', allowed.text);
  assert.match(allowed.noteText, /bang\.md:4 Cần anh xem: Xóa phiếu/);
});

test('mã sai nên ai cũng 404: đỏ vì thiếu đối chứng', async () => {
  assert.match((await check({ 'quyen/dung.mjs': swap('data: { id: 1 }', 'data: { id: 99 }') })).text, /Chủ của dữ liệu: .*404.*đối chứng/);
});

test('thêm đường, kể cả app.all, mà không khai: đỏ, nêu tên đường', async () => {
  const add = (route) => ({ 'src/app.mjs': swap("routes: [", `routes: [${route}, `) });
  assert.match((await check(add("{ method: 'GET', path: '/export' }"))).text, /GET \/export có trong app/);
  assert.match((await check(add("{ method: 'ALL', path: '/export' }"))).text, /ALL \/export có trong app/);
});

test('tệp dựng dữ liệu hỏng, thiếu requests, lệnh không chạy được: đỏ, không xanh giả', async () => {
  assert.match((await check({ 'quyen/dung.mjs': () => 'throw new Error("hỏng rồi");\n' })).text, /dung\.mjs .*hỏng rồi/);
  assert.match((await check({ 'quyen/dung.mjs': swap("'GET /notes':", "'GET /note':") })).text, /chưa khai requests\['GET \/notes'\]/);
  const exits = { heavy: { ...CONFIG.heavy, permissions: { ...PERMISSIONS, command: 'node -e "process.exit(0)" --' } } };
  assert.match((await check({}, { config: exits })).text, /không có kết quả của lần chạy này/);
});

test('đổi bảng: ghi chú có ô cũ và ô mới; ô cho xem dữ liệu người khác luôn hiện ra', async () => {
  const r = await check({ 'quyen/bang.md': swap('| chỉ của mình | chỉ của mình |', '| chỉ của mình | được, gồm dữ liệu của người khác |') });
  assert.equal(r.status, 'ok', r.text);
  assert.match(r.noteText, /NỚI QUYỀN.*"chỉ của mình" thành "được, gồm/);
  assert.match(r.noteText, /"Người dùng khác" xem được dữ liệu của người khác/);
});
