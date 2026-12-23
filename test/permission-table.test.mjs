// Bảng "ai thấy gì": đọc bảng, so hai bản, và chấm lời đáp thô. Phần gọi app thật ở rules-permissions.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cellNotes, judgeCells, middlewareNotes, routeProblems } from '../core/lib/permission-judge.mjs';
import { compareTables, controlOf, GUEST, OTHER, OWNER, parseTable } from '../core/lib/permission-table.mjs';

const HEAD = '| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác |\n|---|---|---|---|---|\n';
const LIST = '| Xem lượt mượn | GET /api/loans | không | chỉ của mình | chỉ của mình |\n';
const GIVE = '| Trả thiết bị | POST /api/loans/:id/return | không | được | không |\n';
const errorsOf = (text) => parseTable(text).errors.map((e) => `${e.line ?? ''} ${e.message}`).join('\n');

test('đọc bảng: có lời dẫn, CRLF, dấu ` quanh đường, chữ hoa, thêm vai', () => {
  const text = `# Ai thấy gì\n\nLời dẫn.\n\n${HEAD}${LIST}| Trả | \`POST /api/loans/:id/return\` | Không | Được | không |\n`.replaceAll('\n', '\r\n');
  const { rows, errors, roles } = parseTable(text);
  assert.deepEqual(errors, []);
  assert.deepEqual(roles, [GUEST, OWNER, OTHER]);
  assert.deepEqual(rows.map((r) => r.route), ['GET /api/loans', 'POST /api/loans/:id/return']);
  assert.deepEqual(rows[1].cells, { [GUEST]: 'không', [OWNER]: 'được', [OTHER]: 'không' });
  assert.equal(rows[0].line, 7);
  const four = parseTable('| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu | Người dùng khác | Kế toán |\n|---|---|---|---|---|---|\n| Xem | GET /a | không | được | không | được, gồm dữ liệu của người khác |\n');
  assert.deepEqual([four.errors, four.rows[0].cells['Kế toán']], [[], 'được, gồm dữ liệu của người khác']);
});

test('bảng sai: nói đúng dòng, không đoán', () => {
  const cases = [
    ['chữ thường\n', /không thấy bảng quyền/], [`\`\`\`\n${HEAD}${LIST}\`\`\`\n`, /không thấy bảng quyền/],
    [`${HEAD}${LIST}\nhai\n\n${HEAD}${GIVE}`, /hai bảng/], [HEAD, /chưa có dòng nào/],
    ['| Việc | Đường | Chưa đăng nhập | Chủ của dữ liệu |\n|---|---|---|---|\n', /thiếu cột "Người dùng khác"/],
    [`${HEAD}| Xem | /api/loans | không | được | được |\n`, /^3 đường "\/api\/loans" sai dạng/],
    [`${HEAD}${LIST}${LIST}`, /^4 .*hai dòng/], [`${HEAD}| Xem | GET /a | không | được |\n`, /^3 có 2 ô/],
    [`${HEAD}| Xem | GET /a | không | được |  |\n`, /^3 ô "Người dùng khác" ghi ""/], [`${HEAD}| Xem | GET /a | không | có | không |\n`, /^3 ô "Chủ của dữ liệu" ghi "có"/],
  ];
  for (const [text, pattern] of cases) assert.match(errorsOf(text), pattern, text);
});

test('người đối chứng: chủ trước, không thì vai được phép đầu tiên, không ai thì null', () => {
  const of = (guest, owner, other) => controlOf({ cells: { [GUEST]: guest, [OWNER]: owner, [OTHER]: other } }, [GUEST, OWNER, OTHER]);
  assert.equal(of('được', 'được', 'không'), OWNER);
  assert.equal(of('không', 'không', 'được'), OTHER);
  assert.equal(of('không', 'không', 'không'), null);
});

test('so hai bảng: nới quyền đứng đầu, kèm giá trị cũ và mới', () => {
  const before = parseTable(`${HEAD}${LIST}${GIVE}`);
  const after = parseTable(`${HEAD}| Xem lượt mượn | GET /api/loans | không | chỉ của mình | không |\n| Trả thiết bị | POST /api/loans/:id/return | không | được | được |\n`);
  const diff = compareTables(before, after);
  assert.match(diff[0].message, /NỚI QUYỀN.*Trả thiết bị.*Người dùng khác.*"không".*"được"/);
  assert.match(diff[1].message, /đổi quyền.*Xem lượt mượn/);
  assert.deepEqual(compareTables(before, before), []);
  assert.match(compareTables(before, parseTable(`${HEAD}${LIST}`))[0].message, /bỏ đường.*return/);
  assert.equal(compareTables(parseTable(`${HEAD}${LIST}`), before)[0].wider, true, 'đường mới mở cho ai đó là nới quyền');
});

test('đủ đường: thiếu, thừa, ALL chưa khai đều đỏ; lớp giữa đã khai thì thôi', () => {
  const { rows } = parseTable(`${HEAD}${LIST}`);
  const check = (routes, middleware = []) => routeProblems(rows, { routes: routes.map((r) => { const [method, path] = r.split(' '); return { method, path }; }), middleware }).map((p) => p.message).join('\n');
  assert.equal(check(['GET /api/loans', 'GET /api/loans', 'ALL /*'], ['ALL /*']), '');
  assert.match(check(['GET /api/loans', 'GET /api/bao-cao']), /GET \/api\/bao-cao có trong app/);
  assert.match(check(['GET /api/loans', 'ALL /api/xuat']), /ALL \/api\/xuat có trong app/);
  assert.match(check([]), /GET \/api\/loans nhưng app không có/);
  assert.match(check(['GET /api/loans', 'GET /api/x'], ['GET /api/x']), /GET \/api\/x có trong app/, 'chỉ mục ALL mới được khai là lớp giữa');
});

test('mục ALL có đường cụ thể mà khai là lớp giữa: kể tên cho người xem; mục có dấu * và mục app không có thì thôi', () => {
  const routes = [{ method: 'ALL', path: '/api/export-khach' }, { method: 'ALL', path: '/api/export-khach' }, { method: 'ALL', path: '/api/*' }];
  const middleware = ['ALL /api/export-khach', 'ALL /api/*', 'ALL /cu'];
  const notes = middlewareNotes({ routes, middleware });
  assert.equal(notes.length, 1);
  assert.match(notes[0].message, /^Cần anh xem: .*ALL \/api\/export-khach.*không được thử/);
});

const MARKS = { [OWNER]: ['MAY-CUA-AN'], [OTHER]: ['MAY-CUA-BINH'] };
const reply = (status, text = '') => ({ status, text });
const call = (route, role, r, more = {}) => ({ route, role, method: route.split(' ')[0], reply: r, before: [], after: [], marks: MARKS, shared: [], ...more });
const judged = (rows, calls) => judgeCells(parseTable(`${HEAD}${rows}`), calls).map((f) => f.message).join('\n');

const READ = 'GET /api/loans';
const goodRead = [call(READ, GUEST, reply(401)), call(READ, OWNER, reply(200, '["MAY-CUA-AN"]')), call(READ, OTHER, reply(200, '["MAY-CUA-BINH"]'))];
const swap = (calls, role, changes) => calls.map((c) => (c.role === role ? { ...c, ...changes } : c));

test('đường đọc: đúng thì xanh; lộ, thiếu dấu hiệu, mã sai đều đỏ', () => {
  assert.equal(judged(LIST, goodRead), '');
  assert.match(judged(LIST, swap(goodRead, OTHER, { reply: reply(200, 'MAY-CUA-BINH MAY-CUA-AN') })), /Người dùng khác: LỘ.*MAY-CUA-AN/);
  assert.match(judged(LIST, swap(goodRead, OTHER, { reply: reply(200, '[]') })), /không thấy dấu hiệu nào của chính họ/);
  assert.match(judged(LIST, swap(goodRead, GUEST, { reply: reply(200, '[]') })), /Chưa đăng nhập: bảng ghi "không" nhưng app trả mã 200/);
  assert.match(judged(LIST, swap(goodRead, GUEST, { reply: reply(401, 'MAY-CUA-AN') })), /vẫn LỘ/);
  assert.match(judged(LIST, swap(goodRead, GUEST, { reply: reply(500) })), /mã 500/);
  assert.match(judged(LIST, swap(goodRead, GUEST, { error: 'hỏng' })), /không thử được: hỏng/);
  assert.match(judged(LIST, goodRead.slice(1)), /Chưa đăng nhập: chưa được thử/);
});

test('ô "được" mà trả thừa dữ liệu người khác: đỏ; "được, gồm dữ liệu của người khác" thì không', () => {
  const row = (other) => `| Máy rảnh | GET /api/free | không | được | ${other} |\n`;
  const calls = (text) => [
    call('GET /api/free', GUEST, reply(401), { shared: ['MAY-RANH'] }), call('GET /api/free', OWNER, reply(200, 'MAY-RANH'), { shared: ['MAY-RANH'] }),
    call('GET /api/free', OTHER, reply(200, text), { shared: ['MAY-RANH'] }),
  ];
  assert.equal(judged(row('được'), calls('MAY-RANH')), '');
  assert.match(judged(row('được'), calls('MAY-RANH, đang giữ: MAY-CUA-AN')), /LỘ/);
  assert.equal(judged(row('được, gồm dữ liệu của người khác'), calls('MAY-CUA-AN')), '');
  assert.match(judged(row('được'), calls('MAY-RANH').map((c) => ({ ...c, shared: [] }))), /không chứng minh được gì/);
});

const WRITE = 'POST /api/loans/:id/return';
const open = [reply(200, 'MAY-CUA-AN đang mượn')];
const closed = [reply(200, 'MAY-CUA-AN đã trả')];
const goodWrite = [
  call(WRITE, GUEST, reply(401), { before: open, after: open }), call(WRITE, OWNER, reply(200, '{"ok":true}'), { before: open, after: closed }),
  call(WRITE, OTHER, reply(404), { before: open, after: open }),
];

test('đường ghi chỉ đáp ok: chấm được qua đường đọc lại; đáp 404 mà dữ liệu đã đổi là đỏ', () => {
  assert.equal(judged(GIVE, goodWrite), '');
  assert.match(judged(GIVE, swap(goodWrite, OTHER, { after: closed })), /Người dùng khác: .*DỮ LIỆU ĐÃ ĐỔI/);
  assert.match(judged(GIVE, swap(goodWrite, OTHER, { reply: reply(200), after: closed })), /Người dùng khác/);
});

test('thiếu đối chứng thì ô "không" không được tính là đạt', () => {
  assert.match(judged(GIVE, swap(goodWrite, OWNER, { reply: reply(404), after: open })), /Chủ của dữ liệu: .*mã 404.*đối chứng/, 'mã sai làm mọi người đều 404');
  assert.match(judged(GIVE, swap(goodWrite, OWNER, { after: open })), /đọc lại không đổi/);
  assert.match(judged(GIVE, swap(goodWrite, OWNER, { before: [], after: [] })), /readBack|dấu hiệu/);
  assert.match(judged('| Xóa | DELETE /api/x | không | không | không |\n', []), /không ai được phép/);
});

const OWN_WRITE = '| Sửa hồ sơ | PATCH /profiles/:id | không | chỉ của mình | chỉ của mình |\n';
const EDIT = 'PATCH /profiles/:id';
const kept = { before: [reply(200, 'MAY-CUA-AN, số 0')], after: [reply(200, 'MAY-CUA-AN, số 0')] };
const lost = { ...kept, after: [reply(200, 'MAY-CUA-AN, số 999')] };
const mine = [reply(200, 'MAY-CUA-BINH')];
const ownWrite = (r, owner, more = {}) => [
  call(EDIT, GUEST, reply(401), { before: kept.before, after: kept.before }), call(EDIT, OWNER, reply(200, 'ok'), lost),
  call(EDIT, OTHER, r, { before: mine, after: mine, owner, ...more }),
];

test('đường ghi, ô "chỉ của mình": dữ liệu của chủ đổi là đỏ; bị từ chối, hay báo xong mà dữ liệu của chủ y nguyên, là đạt', () => {
  for (const code of [401, 403, 404, 200]) {
    assert.equal(judged(OWN_WRITE, ownWrite(reply(code, '{}'), kept)), '', `mã ${code}`);
    assert.match(judged(OWN_WRITE, ownWrite(reply(code, '{}'), lost)), /Người dùng khác: .*DỮ LIỆU CỦA CHỦ ĐÃ ĐỔI/, `mã ${code}`);
  }
  assert.match(judged(OWN_WRITE, ownWrite(reply(500), kept)), /Người dùng khác: .*mã 500/);
  assert.match(judged(OWN_WRITE, ownWrite(reply(404, 'MAY-CUA-AN'), kept)), /LỘ/);
  assert.match(judged(OWN_WRITE, ownWrite(reply(200), { before: [], after: [] })), /không đọc lại được dữ liệu của chủ/);
  assert.match(judged(OWN_WRITE, ownWrite(reply(200), null)), /không đọc lại được dữ liệu của chủ/);
  const free = { before: [...kept.before, reply(200, 'MAY-RANH')], after: [...kept.after, reply(200, '[]')] };
  assert.equal(judged(OWN_WRITE, ownWrite(reply(200), free, { shared: ['MAY-RANH'] })), '', 'danh sách dùng chung không phải dữ liệu của chủ');
  assert.match(judged(OWN_WRITE, ownWrite(reply(200), free)), /DỮ LIỆU CỦA CHỦ ĐÃ ĐỔI/, 'chưa khai là dùng chung thì phải đỏ');
});

test('ô "chỉ của mình" mà đường đọc lại chỉ có dữ liệu dùng chung: chưa thử được; có đổi mà bỏ qua vì shared thì nêu tên', () => {
  const table = parseTable(`${HEAD}${OWN_WRITE}`);
  const device = { before: [reply(200, 'KINH đang mượn')], after: [reply(200, 'KINH rảnh')] };
  const still = { ...device, after: device.before };
  const shared = { shared: ['KINH'] };
  for (const [owner, name] of [[device, 'máy đổi tình trạng'], [still, 'máy y nguyên']]) {
    for (const code of [200, 404]) assert.match(judged(OWN_WRITE, ownWrite(reply(code), owner, shared)), /Người dùng khác: .*chưa thử được.*dấu hiệu của chủ/, `${name}, mã ${code}`);
  }
  // Thêm đường có tên chủ nhưng không chứa thứ bị đổi: máy không kết luận được nên phải đưa cho người xem.
  const withMe = { before: [...device.before, ...kept.before], after: [...device.after, ...kept.after] };
  assert.equal(judged(OWN_WRITE, ownWrite(reply(200), withMe, shared)), '');
  const [note, ...rest] = cellNotes(table, ownWrite(reply(200), withMe, shared));
  assert.match(note.message, /^Cần anh xem: Sửa hồ sơ .*"Người dùng khác".*"KINH".*shared/);
  assert.deepEqual([note.line, rest], [3, []]);
  assert.deepEqual(cellNotes(table, ownWrite(reply(404), { before: withMe.before, after: withMe.before }, shared)), [], 'không đổi gì thì không nêu');
});

test('dữ liệu đọc lại đã đổi: cách sửa nhắc khả năng trường tự đổi mỗi lần đọc', () => {
  const fixOf = (rows, calls) => judgeCells(parseTable(`${HEAD}${rows}`), calls).map((f) => f.fix).join('\n');
  for (const text of [fixOf(OWN_WRITE, ownWrite(reply(404), lost)), fixOf(GIVE, swap(goodWrite, OTHER, { after: closed }))]) {
    assert.match(text, /tự đổi mỗi lần đọc/);
    assert.match(text, /readBack/);
  }
  assert.doesNotMatch(fixOf(LIST, swap(goodRead, GUEST, { reply: reply(401, 'MAY-CUA-AN') })), /tự đổi/);
});

test('ô "được" ở đường ghi mà dữ liệu của chủ đổi: không đỏ, nhưng nêu cho chủ dự án xem', () => {
  const table = parseTable(`${HEAD}${OWN_WRITE.replace('| chỉ của mình |\n', '| được |\n')}`);
  assert.deepEqual(judgeCells(table, ownWrite(reply(200), lost)), []);
  const [note, ...rest] = cellNotes(table, ownWrite(reply(200), lost));
  assert.match(note.message, /Cần anh xem: Sửa hồ sơ .*"Người dùng khác".*dữ liệu của chủ/);
  assert.deepEqual([note.line, rest], [3, []]);
  assert.deepEqual(cellNotes(table, ownWrite(reply(200), kept)), []);
  assert.deepEqual(cellNotes(parseTable(`${HEAD}${OWN_WRITE}`), ownWrite(reply(200), lost)), [], 'ô "chỉ của mình" đã đỏ rồi');
});

test('app chặt hơn bảng: "Cách sửa" không xui nới quyền trong code, và nêu khả năng bảng ghi sai', () => {
  const fixes = (rows, calls) => judgeCells(parseTable(`${HEAD}${rows}`), calls).map((f) => f.fix).join('\n');
  const strict = [
    fixes(GIVE.replace('| không |\n', '| được |\n'), goodWrite), // người khác bị 404 ở ô "được"
    fixes(LIST, swap(goodRead, OTHER, { reply: reply(403) })), fixes(LIST, swap(goodRead, OTHER, { reply: reply(200, '[]') })),
    fixes(GIVE, swap(goodWrite, OWNER, { reply: reply(404), after: open })), // chính lời gọi đối chứng bị từ chối
  ];
  for (const text of strict) {
    assert.match(text, /[Đđ]ừng nới quyền trong code/);
    assert.match(text, /bảng ghi sai/);
    assert.doesNotMatch(text, /Sửa code cho đúng bảng/);
  }
  assert.match(fixes(GIVE, swap(goodWrite, OTHER, { after: closed })), /Sửa code cho đúng bảng/, 'app lỏng hơn bảng thì vẫn sửa code');
  assert.match(fixes(OWN_WRITE, ownWrite(reply(200), lost)), /Sửa code cho đúng bảng/);
});

test('dấu hiệu thiếu, quá ngắn hay lồng nhau: đỏ', () => {
  const withMarks = (marks) => judged(LIST, goodRead.map((c) => ({ ...c, marks })));
  assert.match(withMarks({ [OWNER]: ['MAY-CUA-AN'] }), /chưa khai dấu hiệu cho "Người dùng khác"/);
  assert.match(withMarks({ [OWNER]: ['a'], [OTHER]: ['MAY-CUA-BINH'] }), /ngắn hơn 3/);
  assert.match(withMarks({ [OWNER]: ['MAY'], [OTHER]: ['MAY-CUA-BINH'] }), /trùng hoặc nằm trong/);
});
