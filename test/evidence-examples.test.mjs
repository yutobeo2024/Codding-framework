// Ngữ pháp vi-du.md và cách so chữ: docs/v1-contract.md, mục "Bằng chứng".
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareExamples, missingOnScreen, normalizeText, parseExamples } from '../core/lib/examples.mjs';

const GOOD = `# Mượn thiết bị

Lời mở đầu.

## V1. Mượn một thiết bị đang rảnh
Khi Lan bấm Mượn ở Máy chiếu thì thấy nó trong mục "Tôi đang mượn".
- Phải thấy: "Máy chiếu, hạn 15/03/2026, đang mượn"

## K1. Không được: người này thấy lượt mượn của người kia
- Phải thấy: "Chưa mượn gì."
- Không được thấy: "Máy chiếu"
`;
const errorsOf = (text) => parseExamples(text).errors.map((e) => `${e.line}: ${e.message}`).join('\n');

test('đúng ngữ pháp: đọc được tên việc, ví dụ, dòng so và lời nguyên văn', () => {
  const { title, examples, errors } = parseExamples(GOOD);
  assert.deepEqual(errors, []);
  assert.equal(title, 'Mượn thiết bị');
  assert.deepEqual(examples.map(({ id, title: name, line, must, mustNot }) => ({ id, name, line, must, mustNot })), [
    { id: 'V1', name: 'Mượn một thiết bị đang rảnh', line: 5, must: ['Máy chiếu, hạn 15/03/2026, đang mượn'], mustNot: [] },
    { id: 'K1', name: 'Không được: người này thấy lượt mượn của người kia', line: 9, must: ['Chưa mượn gì.'], mustNot: ['Máy chiếu'] },
  ]);
  assert.equal(examples[0].body, 'Khi Lan bấm Mượn ở Máy chiếu thì thấy nó trong mục "Tôi đang mượn".\n- Phải thấy: "Máy chiếu, hạn 15/03/2026, đang mượn"');
});

test('ngoặc cong và thẳng, gõ kiểu NFD, CRLF, BOM: đều nhận', () => {
  const variants = [
    GOOD.replace('"Chưa mượn gì."', '“Chưa mượn gì.”'), GOOD.normalize('NFD'), GOOD.replaceAll('\n', '\r\n'), `\uFEFF${GOOD}`,
    GOOD.replace('Phải thấy: "Chưa', 'phải thấy:   "Chưa'),
  ];
  for (const text of variants) {
    const { examples, errors } = parseExamples(text);
    assert.deepEqual(errors, [], JSON.stringify(text.slice(0, 40)));
    assert.deepEqual(examples[1].must, ['Chưa mượn gì.']);
  }
});

test('dòng trông giống mà sai ngữ pháp: đỏ, chỉ đúng dòng', () => {
  const inK = (line) => GOOD.replace('- Không được thấy: "Máy chiếu"', line);
  const bad = [
    '- Không được thấy "Máy chiếu"', '- Không được thấy: Máy chiếu', '- Không được thấy: "Máy chiếu" và "Micro"', '- Khong duoc thay: "Máy chiếu"',
    '  - Không được thấy: "Máy chiếu"', '* Không được thấy: "Máy chiếu"', 'Không được thấy: "Máy chiếu"', '- **Không được thấy**: "Máy chiếu"',
    '- Không được thấy: ""', '- Không được thấy: "\u200B "', '- Không thấy: "Máy chiếu"', '- Phải hiện: “Máy chiếu”', '- Không được thấy: \'Máy chiếu\'',
    '- Không được thấy: "Máy chiếu', '- Không được thấy: "Máy chiếu".', '> - Không được thấy: "Máy chiếu"',
    '1. Không được thấy: "Máy chiếu"', '2) Không được thấy "Máy chiếu"', '- [ ] Không được thấy: "Máy chiếu"', '| Không được thấy: "Máy chiếu" |',
    '| 1 | Không được thấy: "Máy chiếu" |', 'Minh mở trang, không được thấy: "Máy chiếu"',
  ];
  for (const line of bad) assert.match(errorsOf(inK(line)), /^11: /, line);
  for (const line of ['1. Lan mở trang.', '| Thiết bị | Hạn trả |', 'Lan không được thấy gì ở đây.','- Lưu ý: màn "Tôi đang mượn" để trống', '- Phần "Máy chiếu" nằm trên']) assert.equal(errorsOf(inK(line)), '', line);
});

test('so với mốc: tên việc hay lời mở đầu bị đổi thì cũng báo, vì nó đổi được nghĩa của mọi ví dụ', () => {
  for (const [from, to] of [['Lời mở đầu.', 'Lời mở đầu. Riêng thủ kho thấy lượt mượn của mọi người.'], ['# Mượn thiết bị', '# Mượn thiết bị của kho']]) {
    const [change, ...rest] = compareExamples(GOOD, GOOD.replace(from, to));
    assert.deepEqual(rest, []);
    assert.deepEqual([change.id, change.kind, change.line], ['Lời mở đầu', 'changed', 1]);
    assert.ok(change.before.includes(from.replace('# ', '')) && change.after.includes(to.replace('# ', '')));
  }
  assert.deepEqual(compareExamples(GOOD, GOOD.replace('Lời mở đầu.', 'Lời  mở\nđầu.')), [], 'chỉ xuống dòng khác đi thì không báo');
});

test('tiêu đề sai: đỏ, chỉ đúng dòng', () => {
  const head = (line) => GOOD.replace('## V1. Mượn một thiết bị đang rảnh', line);
  for (const line of ['## v1. Mượn', '## V1 Mượn', '##V1. Mượn', '### V1. Mượn', '## V01. Mượn', '## V1.', '## Ghi chú', '**V1.** Mượn', 'V1. Mượn', '## Đ1. Mượn', '# V1. Mượn']) {
    assert.match(errorsOf(head(line)), /^5: /m, line);
  }
  assert.match(errorsOf(GOOD.replace('# Mượn thiết bị', 'Mượn thiết bị')), /thiếu tên việc/);
  assert.match(errorsOf(GOOD.replace('Lời mở đầu.', '# Tên thứ hai')), /^3: /);
});

test('trùng mã, thiếu K, K thiếu "Phải thấy", dòng so đứng ngoài ví dụ, không có ví dụ nào: đỏ', () => {
  assert.match(errorsOf(GOOD.replace('## K1.', '## V1.')), /^9: .*V1.*dòng 5/m);
  assert.match(errorsOf(GOOD.slice(0, GOOD.indexOf('## K1'))), /không có ví dụ K/);
  assert.match(errorsOf(GOOD.replace('- Phải thấy: "Chưa mượn gì."\n', '')), /^9: K1.*Phải thấy/);
  assert.match(errorsOf(GOOD.replace('Lời mở đầu.', '- Phải thấy: "x"')), /^3: /);
  assert.match(errorsOf('# Việc\n'), /chưa có ví dụ/);
  assert.match(errorsOf(''), /thiếu tên việc/);
});

test('dòng trong khối code thì bỏ qua; khối không đóng thì đỏ vì nó nuốt hết phần sau', () => {
  for (const fence of ['```', '~~~', '````']) {
    const { examples, errors } = parseExamples(`${GOOD}\n${fence}\n## V1. Mẫu\n- Phải thấy "sai"\n${fence}\n`);
    assert.deepEqual(errors, []);
    assert.equal(examples.length, 2);
  }
  assert.match(errorsOf(`${GOOD}\n\`\`\`\n## V2. Mất\n`), /^13: .*không đóng/);
});

test('điều cấm nằm trong điều phải thấy của cùng ví dụ: đỏ ngay, vì không cách nào đạt', () => {
  assert.match(errorsOf(GOOD.replace('"Chưa mượn gì."', '"MÁY  CHIẾU rảnh"')), /^11: .*không cách nào đạt/);
});

test('V không có dòng so: không đỏ, để trang ghi máy không so được', () => {
  const { examples, errors } = parseExamples(GOOD.replace('- Phải thấy: "Máy chiếu, hạn 15/03/2026, đang mượn"\n', ''));
  assert.deepEqual(errors, []);
  assert.deepEqual([examples[0].must, examples[0].mustNot], [[], []]);
});

test('so chữ: khác khoảng trắng, hoa thường, kiểu gõ dấu, ký tự rộng 0 thì vẫn khớp', () => {
  const screen = 'Thiết bị\n\tMÁY\u00A0 CHIẾU,\u200B hạn\n15/03'.normalize('NFD');
  const look = (must, mustNot = []) => missingOnScreen({ must, mustNot }, screen);
  assert.deepEqual(look(['Máy chiếu, hạn 15/03']), { missing: [], forbidden: [] });
  assert.deepEqual(look(['máy chiếu, hạn 16/03'], ['máy chiếu']), { missing: ['máy chiếu, hạn 16/03'], forbidden: ['máy chiếu'] });
  assert.deepEqual(look(['máy in'], ['micro']), { missing: ['máy in'], forbidden: [] });
  assert.equal(normalizeText(' A\r\n b\uFEFF '), 'a b');
});

test('so với mốc: ví dụ bị xóa, đổi dòng so, bớt dòng so, đổi lời, ví dụ mới', () => {
  const changes = (after, before = GOOD) => compareExamples(before, after).map(({ id, kind, what }) => [id, kind, what]);
  assert.deepEqual(changes(GOOD), []);
  assert.deepEqual(changes(GOOD.replaceAll('\n', '\r\n').normalize('NFD')), [], 'đổi kiểu xuống dòng hay kiểu gõ dấu không phải là đổi lời');
  assert.deepEqual(changes(GOOD.slice(0, GOOD.indexOf('## K1'))).map((c) => c.slice(0, 2)), [['K1', 'removed']]);
  const loose = changes(GOOD.replace('"Máy chiếu, hạn 15/03/2026, đang mượn"', '"Máy chiếu"'));
  assert.deepEqual(loose[0].slice(0, 2), ['V1', 'changed']);
  assert.match(loose[0][2], /bỏ.*Phải thấy: "Máy chiếu, hạn 15\/03\/2026, đang mượn".*thêm.*Phải thấy: "Máy chiếu"/s);
  assert.match(changes(GOOD.replace('- Không được thấy: "Máy chiếu"\n', ''))[0][2], /bỏ.*Không được thấy: "Máy chiếu"/);
  assert.match(changes(GOOD.replace('Khi Lan bấm', 'Khi Lan nhấn'))[0][2], /lời/);
  assert.deepEqual(changes(`${GOOD}\n## V2. Mới\n`).map((c) => c.slice(0, 2)), [['V2', 'added']]);
  const [{ before, after }] = compareExamples(GOOD, GOOD.replace('đang rảnh', 'còn rảnh'));
  assert.match(before, /^V1\. Mượn một thiết bị đang rảnh\nKhi Lan/);
  assert.match(after, /còn rảnh/);
});
