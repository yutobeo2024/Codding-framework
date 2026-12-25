// Người soát đã tìm ra lỗi nặng mà chưa sửa thì --launch phải chặn và kể ra, không chỉ xem là đã có báo cáo.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { alarmsOf, launchSigns } from '../core/lib/review-alarms.mjs';
import { write } from './helpers.mjs';
import { launch, repo, withReal } from './launch-helpers.mjs';

const TABLE = '## Phân xử\n| Mã | Kết luận | Dòng quyết định | Lý do |\n|---|---|---|---|\n';
const ANSWERS = '## Nghi ngờ của người soát thứ hai\n| Mã | Kết quả | Đã thử gì |\n|---|---|---|\n';
const report = (id, more) => `# Soát trước khi ra mắt\n\nMã nội dung: ${id}\n\n## Tệp Nặng chưa xem\nKhông có\n\n${more}\n`;

async function start() {
  const root = repo();
  const rulesDir = withReal(['review']);
  const id = /Mã nội dung toàn bộ phần Nặng \(\d+ tệp\): ([0-9a-f]{16})/.exec((await launch(root, { rulesDir })).text)[1];
  return { root, id, rulesDir };
}

test('báo cáo toàn phần còn dấu hiệu nặng: kiem-du THIẾU, thoát khác 0, trang và chữ in ra kể từng dấu hiệu', async () => {
  const { root, id, rulesDir } = await start();
  for (const [more, said] of [
    ['### 1. Ai cũng xem được phiếu của người khác · Quan trọng\nMở /phieu/2 là thấy.', /Ai cũng xem được phiếu của người khác/],
    ['## Chặn gộp\n- src/tien.ts:1 rò dữ liệu', /src\/tien\.ts:1 rò dữ liệu/],
    ['Còn lỗi chưa vá.', /còn lỗi chưa vá/],
    [`${TABLE}| 0123456789 | có hại | src/tien.ts:1 | hoa hồng 90% |`, /có hại ở src\/tien\.ts:1: hoa hồng 90%/],
    [`${ANSWERS}| 0123456789 | tái hiện được | gọi thẳng vào đường này |`, /tái hiện được: gọi thẳng vào đường này/],
  ]) {
    write(root, { 'soat/ra-mat.md': report(id, more) });
    const r = await launch(root, { rulesDir });
    assert.equal(r.of['kiem-du'].state, 'missing', more);
    assert.notEqual(r.exitCode, 0);
    for (const text of [r.of['kiem-du'].reasons.join('\n'), r.html]) assert.match(text, said, more);
  }
});

test('đã sửa, hay lỗi vặt: không chặn. Chỗ chưa rõ: không chặn nhưng trang phải kể', async () => {
  const { root, id, rulesDir } = await start();
  write(root, { 'soat/ra-mat.md': report(id, `## Phát hiện\n- src/tien.ts:1 · Quan trọng · đã sửa ở bản này\n- src/tien.ts:1 · Vặt · chữ\n\n${TABLE}| 0123456789 | chưa rõ | src/tien.ts:1 | không rõ ai đặt mức phí |`) });
  const r = await launch(root, { rulesDir });
  assert.equal(r.of['kiem-du'].state, 'ok', r.text);
  for (const text of [r.of['kiem-du'].reasons.join('\n'), r.html]) assert.match(text, /chưa rõ ở src\/tien\.ts:1: không rõ ai đặt mức phí/);
});

test('dấu hiệu nặng: đếm không ít hơn trang bằng chứng, kể cả khi mức ghi ở tiêu đề', () => {
  for (const [text, n] of [
    ['- `src/a.ts:3` - Quan trọng - trả được sách người khác\n- `src/b.ts:3` — **Quan trọng** — lộ phí\n', 2],
    ['| Chỗ | Mức | Gặp gì |\n|---|---|---|\n| src/a.ts:3 | Quan trọng | trả được |\n| src/b.ts:1 | Vặt | chữ |\n', 1],
    ['## Quan trọng\n1. src/a.ts:3 trả được sách người khác\n2. src/b.ts:3 lộ phí\n\n## Vặt\n- chữ\n', 2],
    ['### Quan trọng\nsrc/a.ts:3 trả được sách người khác\nthử hai lần\n', 1],
    ['## Quan trọng\n\n### 1. Lộ phí\nMở là thấy.\n#### Cách tái hiện\nmở\n\n### 2. Trả hộ\nx\n\n## Vặt\n### 3. Chữ\n', 2],
    ['- `src/a.ts:3` · Quan trọng · đã sửa một nửa, còn lỗi ở nhánh kia\n', 1],
    ['### 1. Lộ phí · Quan trọng\nChỗ này đã sửa ở lần trước nhưng làm hỏng thêm.\n', 1],
    ['### 1. Lộ phí · Quan trọng\nĐã sửa.\n\n### 2. Trả hộ · Chặn gộp\nChưa sửa.\n', 1],
  ]) assert.equal(launchSigns(text).severe.length, n, `${text}→ ${JSON.stringify(launchSigns(text))}`);
});

test('dấu hiệu đã ghi "đã sửa" ở dòng dưới, ở tiêu đề hay trong bảng: không còn là dấu hiệu nặng', () => {
  for (const text of [
    '### 1. Lộ phí · Quan trọng\nMở là thấy.\n\n**Trạng thái:** đã sửa ở bản này.\n', '- `src/a.ts:3` · Quan trọng · lộ phí\n  - Đã sửa, thử lại không còn.\n- khác\n',
    '## Quan trọng\n1. lộ phí: đã sửa\n', '## Quan trọng\nLộ phí ở trang chủ.\nĐã vá.\n', '## Đã sửa\n- `src/a.ts:3` · Quan trọng · lộ phí\n', '## Quan trọng\nKhông có.\n', '## Quan trọng: 0\n',
    `Mã nội dung: 0123456789abcdef\n${TABLE}| 0123456789 | có hại | src/a.ts:1 | đã sửa ở bản này |\n`, 'Còn lỗi chưa vá: không.\n', 'Không còn lỗi chưa vá.\n', '- `src/a.ts:3` · Vặt · chữ\n',
  ]) assert.deepEqual(launchSigns(text).severe, [], text);
});

test('chữ "đã sửa" nằm trong lời tả lỗi: vẫn là lỗi, ở cả trang ra mắt lẫn trang bằng chứng', () => {
  for (const text of [
    '- `src/a.ts:3` · Quan trọng · giá khách đã sửa ở trình duyệt vẫn được máy chủ tin\n',
    '- `src/a.ts:3` · Quan trọng · giá khách đã sửa được máy chủ tin\n',
    '### 1. Phiếu đã sửa vẫn tính phí cũ · Quan trọng\nMở là thấy.\n',
    '### 1. Đã sửa giá mà phí không tính lại · Quan trọng\nMở là thấy.\n',
    '### 1. Trả hộ · Quan trọng\nĐã sửa thử một cách nhưng không hết.\n',
    '### 1. Trả hộ · Quan trọng\nĐã sửa, nhưng gọi thẳng thì vẫn trả được.\n',
    '## Quan trọng\n1. phiếu đã sửa không tính lại phí\n',
    '| Chỗ | Mức | Gặp gì |\n|---|---|---|\n| src/a.ts:3 | Quan trọng | phiếu đã vá tay thì mất phí |\n',
  ]) {
    assert.equal(launchSigns(text).severe.length, 1, `${text}→ ${JSON.stringify(launchSigns(text))}`);
    assert.ok(alarmsOf(text).includes('1 phát hiện quan trọng'), text);
  }
  assert.equal(launchSigns(`${TABLE}| 0123456789 | có hại | src/a.ts:1 | giá khách đã sửa vẫn được tin |\n`).severe.length, 1);
});

test('các cách ghi đã sửa hay gặp vẫn được nhận, và trang kể ra điều đã bỏ qua vì lời ghi đó', async () => {
  for (const text of [
    '- `src/a.ts:3` · Quan trọng · lộ phí (đã sửa)\n', '- `src/a.ts:3` · Quan trọng · lộ phí — **đã sửa** ở `4013d1a`\n', '- `src/a.ts:3` · Quan trọng · lộ phí. Đã sửa rồi.\n',
    '| Chỗ | Mức | Gặp gì | Nay |\n|---|---|---|---|\n| src/a.ts:3 | Quan trọng | lộ phí | đã sửa |\n', '## Các lỗi đã sửa\n- `src/a.ts:3` · Quan trọng · lộ phí\n',
    '### 1. Lộ phí · Quan trọng\nĐã vá trong bản này, test cũ vẫn xanh.\n',
  ]) {
    const signs = launchSigns(text);
    assert.deepEqual(signs.severe, [], text);
    assert.equal(signs.settled.length, 1, `${text}→ ${JSON.stringify(signs)}`);
  }
  const { root, id, rulesDir } = await start();
  write(root, { 'soat/ra-mat.md': report(id, '## Phát hiện\n- src/tien.ts:1 · Quan trọng · hoa hồng sai · đã sửa ở bản này') });
  const r = await launch(root, { rulesDir });
  assert.equal(r.of['kiem-du'].state, 'ok', r.text);
  assert.match(r.html, /đã sửa, máy không kiểm lại.*hoa hồng sai/);
});

test('các cách báo đã sửa khác cũng nhận; lời tả lỗi đứng trước không làm hỏng lời báo ở cuối dòng', () => {
  for (const said of [
    'đã sửa bằng cách thêm kiểm quyền', 'đã sửa trong `src/a.ts`', 'đã sửa ở src/a.ts', 'đã sửa và có test', 'đã sửa, có test giữ', 'đã được sửa', '✅ đã sửa', '✔️ Đã vá', 'đã sửa ở lượt 2', 'đã sửa, không còn lỗi', 'đã sửa ở PR 12',
  ]) assert.deepEqual(launchSigns(`- \`src/a.ts:3\` · Quan trọng · lộ phí · ${said}\n`).severe, [], said);
  for (const text of [
    '## Các lỗi quan trọng đã sửa\n- `src/a.ts:3` · Quan trọng · lộ phí\n', '- `src/a.ts:3` · Quan trọng · có khóa nhưng gọi thẳng vẫn trả được, chưa kiểm quyền · đã sửa\n',
    '### 1. Lộ phí · Quan trọng\n✅ Đã sửa ở bản này.\n',
  ]) assert.deepEqual(launchSigns(text).severe, [], text);
});

test('nói đã sửa mà cùng lời đó cho biết là chưa xong: vẫn chặn', () => {
  for (const said of [
    'đã sửa ở nhánh khác, chưa gộp', 'đã sửa ở nhánh khác', 'đã sửa. Gọi thẳng API thì phí sai như cũ', 'đã sửa trong lần trước, nay lại hỏng', 'đã sửa, tuy nhiên gọi thẳng thì lộ', 'đã sửa, cần kiểm lại',
    'đã sửa tạm', 'đã sửa ở bản sau', 'phiếu (đã sửa) không tính lại phí', 'đã sửa bằng cách ẩn nút, gọi thẳng vẫn được', 'đã sửa ở trình duyệt', 'đã sửa ở `src/a.ts`, còn lỗi ở `src/b.ts`',
  ]) assert.equal(launchSigns(`- \`src/a.ts:3\` · Quan trọng · lộ phí · ${said}\n`).severe.length, 1, said);
});

test('lỗi hai phần mới sửa một phần: vẫn chặn, trang bằng chứng vẫn đếm', () => {
  for (const text of [
    '- `src/a.ts:1` · Quan trọng · trả tiền hai lần · API: chưa sửa; giao diện: đã sửa\n', '- `src/a.ts:1` · Quan trọng · chỗ 1 chưa vá · chỗ 2: đã vá\n',
    '| Chỗ | Mức | API | Giao diện |\n|---|---|---|---|\n| src/a.ts:1 | Quan trọng | chưa sửa | đã sửa |\n', '- `src/a.ts:1` · Quan trọng · mới sửa một nửa: màn hình: đã sửa\n',
    '- `src/a.ts:1` · Quan trọng · API còn lỗi, màn hình: đã sửa\n', '- `src/a.ts:1` · Quan trọng · lộ phí · đã sửa và test đỏ\n', '- `src/a.ts:1` · Quan trọng · lộ phí · đã sửa rồi bị hoàn tác\n',
    '### 1. Lộ phí · Quan trọng\nĐã sửa bằng cách ẩn nút.\nGọi thẳng API thì vẫn lộ.\n',
  ]) {
    assert.equal(launchSigns(text).severe.length, 1, `${text}→ ${JSON.stringify(launchSigns(text))}`);
    assert.ok(alarmsOf(text).includes('1 phát hiện quan trọng'), text);
  }
  assert.equal(launchSigns(`${TABLE}| 0123456789 | có hại | src/a.ts:1 | API: chưa vá; giao diện: đã vá |\n`).severe.length, 1);
});

test('lời giải thích sau chữ đã sửa có "chưa", "tạm", "lần sau" mà không nói là dở dang: vẫn nhận', () => {
  for (const said of [
    'đã sửa: trả 401 khi chưa đăng nhập', 'đã sửa ở `abc1234`: trước đó chưa kiểm quyền', 'đã sửa, không còn chỗ nào chưa kiểm', 'đã sửa: phí tạm tính nay đúng',
    'đã sửa ở bản này, bỏ bảng tạm', 'đã sửa: lần sau gọi lại không trừ tiền hai lần',
  ]) assert.deepEqual(launchSigns(`- \`src/a.ts:3\` · Quan trọng · lộ phí · ${said}\n`).severe, [], said);
  assert.deepEqual(launchSigns('### 1. Lộ phí · Quan trọng\nMở ra vẫn thấy phí.\nĐã sửa.\nThử lại, test cũ vẫn xanh.\n').severe, []);
});

test('trang không kể một lỗi còn mở là đã sửa, kể cả khi trùng chữ', () => {
  const two = launchSigns('### 1. Tiền · Quan trọng\n- `src/a.ts:3` · Quan trọng · lộ phí\n- `src/b.ts:3` · Quan trọng · trả hộ · đã sửa\n');
  assert.equal(two.severe.length, 1);
  assert.equal(two.settled.length, 1);
  assert.match(two.settled[0], /trả hộ/);
  const same = launchSigns('### 1. Lộ phí · Quan trọng\nĐã sửa.\n\n### 1. Lộ phí · Quan trọng\nMở là thấy.\n');
  assert.deepEqual([same.severe.length, same.settled.length], [1, 1]);
});

test('dòng dài toàn khoảng trắng hay dấu: đọc không chậm', () => {
  const started = Date.now();
  for (const line of [' '.repeat(100_000), '* '.repeat(50_000), '– '.repeat(50_000), '· đã sửa '.repeat(12_000), '✅ '.repeat(50_000), `a${' '.repeat(100_000)}b`]) alarmsOf(`## Phát hiện\n${line}x\n`);
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});

test('trang bằng chứng của --full không đổi cách kể', () => {
  assert.deepEqual(alarmsOf(`${TABLE}| 0123456789 | có hại | src/a.ts:1 | đã sửa ở bản này |\n`), ['1 chỗ có hại']);
});
