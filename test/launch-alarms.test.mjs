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

test('trang bằng chứng của --full không đổi cách kể', () => {
  assert.deepEqual(alarmsOf(`${TABLE}| 0123456789 | có hại | src/a.ts:1 | đã sửa ở bản này |\n`), ['1 chỗ có hại']);
});
