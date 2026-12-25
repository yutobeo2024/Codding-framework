// Trang bằng chứng đọc báo cáo do người soát viết tay: viết hơi khác mẫu vẫn phải kêu, còn lời nói là ổn thì không kêu oan.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { alarmsOf } from '../core/lib/review-alarms.mjs';

test('phát hiện quan trọng viết khác mẫu: vẫn kêu, đếm đúng', () => {
  for (const [text, n] of [
    ['1. **Phát hiện**\n- `src/a.ts:3` · Quan trọng · trả được sách người khác\n', 1],
    ['- `src/a.ts:3` - Quan trọng - trả được sách người khác\n- `src/b.ts:3` — **Quan trọng** — lộ phí\n', 2],
    ['| Chỗ | Mức | Gặp gì |\n|---|---|---|\n| src/a.ts:3 | Quan trọng | trả được |\n| src/b.ts:1 | Vặt | chữ |\n', 1],
    ['## Quan trọng\n1. src/a.ts:3 trả được sách người khác\n2. src/b.ts:3 lộ phí\n\n## Vặt\n- chữ\n', 2],
    ['### Quan trọng\nsrc/a.ts:3 trả được sách người khác\n', 1],
    ['1. **Quan trọng:** `src/a.ts:3` trả được sách người khác\n', 1],
    ['- [Quan trọng] src/a.ts:3 trả được sách người khác\n', 1],
    ['## Chặn gộp\n- src/a.ts:3 rò dữ liệu\n', 1],
    ['- `src/a.ts:3` · Quan trọng · đã sửa một nửa, còn lỗi ở nhánh kia\n', 1],
    ['- `src/a.ts:3` · Quan trọng · chưa sửa\n', 1],
  ]) assert.ok(alarmsOf(text).includes(`${n} phát hiện quan trọng`), `${text}→ ${JSON.stringify(alarmsOf(text))}`);
});

test('mức ghi ở tiêu đề, hay tiêu đề con dưới "Quan trọng": đếm đủ, không đếm hai lần; đã ghi sửa thì thôi', () => {
  for (const [text, n] of [
    ['### 1. Lộ phí · Quan trọng\nMở là thấy.\n\n### 2. Trả hộ · Chặn gộp\nx\n\n### 3. Chữ · Vặt\n', 2],
    ['### 1. Lộ phí · Quan trọng\n- **Mức:** Quan trọng\n- `src/a.ts:3`\n', 1],
    ['### 1. Lộ phí · Quan trọng\n#### Chỗ\n- `src/a.ts:3` · Quan trọng · lộ phí\n', 1],
    ['### Tiền · Quan trọng\n- `src/a.ts:3` · Quan trọng · lộ phí\n- `src/b.ts:3` · Quan trọng · trả hộ\n', 2],
    ['### Tiền · Quan trọng\n- `src/a.ts:3` · Quan trọng · lộ phí\n  - Đã sửa.\n- `src/b.ts:3` · Quan trọng · trả hộ\n', 1],
    ['## Quan trọng\n### 1. Lộ phí · Quan trọng\nx\n### 2. Trả hộ\nx\n', 2],
    ['### 1. Lộ phí · Quan trọng · đã sửa\n\n### 2. Trả hộ · Quan trọng\nĐã sửa.\n\n### 3. Quên hạn · Quan trọng\nChưa sửa.\n', 1],
  ]) assert.ok(alarmsOf(text).includes(`${n} phát hiện quan trọng`), `${text}→ ${JSON.stringify(alarmsOf(text))}`);
  assert.deepEqual(alarmsOf('### 1. Lộ phí · Quan trọng · đã sửa ở bản này\nThử lại không còn.\n'), []);
});

test('còn lỗi chưa vá: câu dặn của kho công khai cũng là kêu', () => {
  for (const text of ['Còn lỗi chưa vá, đã báo riêng.\n', 'Không push vì còn lỗi chưa vá.\n', 'Kho công khai mà còn `có hại` hoặc `tái hiện được` chưa vá thì KHÔNG push gì\n']) assert.ok(alarmsOf(text).includes('còn lỗi chưa vá'), text);
});

test('lời nói là ổn: không kêu', () => {
  for (const text of [
    '1. **Phát hiện**: không có\n', '- `src/a.ts:3` · Vặt · sai chính tả\n', 'Đã thử hết, không thấy chỗ nào còn lỗi chưa vá.\n', 'Không còn lỗi chưa vá.\n',
    '- `src/a.ts:3` · Quan trọng · đã sửa ở bản này, thử lại không còn\n', '## Quan trọng\nKhông có.\n\n## Vặt\n- chữ\n', '**Quan trọng:** không có\n', 'Quan trọng: 0\n',
    'Mỗi phát hiện ghi Quan trọng hay Vặt.\n', 'Điều quan trọng là phí tính đúng.\n', '| Mức | Số |\n|---|---|\n| Quan trọng | 0 |\n',
  ]) assert.deepEqual(alarmsOf(text), [], text);
});
