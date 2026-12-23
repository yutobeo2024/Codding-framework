// Đầu trang bằng chứng không được làm người đọc tưởng bản này đã có người soát, hay đã ổn, khi báo cáo soát không nói vậy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { contentId } from '../core/lib/heavy.mjs';
import rule from '../core/rules/evidence.mjs';
import { check, EVIDENCE, evidenceRepo, page } from './evidence-helpers.mjs';
import { commitAll, gitIn, write } from './helpers.mjs';

const SOAT = 'bang-chung/muon/soat.md';
const CODE = 'src/tien.ts';
const OLD = /Chưa có người soát bản này[\s\S]*soat\.md<\/a>: là soát bản cũ/;
const top = async (root) => { await check(root); return page(root).split('Chạy lúc')[0]; };
/** Đặt giờ sửa cho chắc: hai lần ghi liền nhau có thể trùng giờ. */
const touch = (root, file, seconds) => { const at = new Date(Date.now() + seconds * 1000); fs.utimesSync(path.join(root, file), at, at); };

test('việc thường: báo cáo có sẵn ở mốc, hay code đổi sau báo cáo, thì là soát bản cũ', async () => {
  const before = evidenceRepo({ before: { [SOAT]: 'Không thấy lỗi.\n' } });
  write(before, { [CODE]: 'export const FEE = 5;\n' });
  assert.match(await top(before), OLD, 'có sẵn ở mốc');

  const root = evidenceRepo();
  write(root, { [CODE]: 'export const FEE = 5;\n' });
  commitAll(root);
  write(root, { [SOAT]: 'Không thấy lỗi.\n' });
  touch(root, CODE, -60);
  assert.match(await top(root), /Có báo cáo của người soát/, 'báo cáo chưa commit, viết sau code');
  touch(root, CODE, 60);
  assert.match(await top(root), OLD, 'báo cáo chưa commit, code sửa sau');
  touch(root, CODE, -60);
  commitAll(root);
  assert.match(await top(root), /Có báo cáo của người soát/, 'đã commit cả hai');
  write(root, { [CODE]: 'export const FEE = 6;\n' });
  assert.match(await top(root), OLD, 'code đang sửa dở');
  commitAll(root);
  assert.match(await top(root), OLD, 'code commit sau báo cáo');
});

test('việc thường: chỉ thêm test hay tài liệu sau báo cáo, hay ghép nhánh chính vào, thì báo cáo vẫn là của bản này', async () => {
  const root = evidenceRepo();
  write(root, { [CODE]: 'export const FEE = 5;\n' });
  commitAll(root);
  write(root, { [SOAT]: 'Không thấy lỗi.\n' });
  commitAll(root);
  write(root, { 'src/tien.test.ts': 'x\n', 'docs/a.md': 'x\n' });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'main');
  write(root, { 'src/khac.ts': 'export const A = 1;\n' });
  commitAll(root);
  gitIn(root, 'switch', '-q', 'feat/x');
  gitIn(root, 'merge', '-q', '--no-edit', 'main');
  assert.match(await top(root), /Có báo cáo của người soát/);
});

test('báo cáo còn điều chưa ổn: ô kết luận và trang mục lục nói ngay, nhưng ví dụ vẫn đạt', async () => {
  const cases = [
    ['1. `src/tien.ts:1` · Quan trọng · tính sai phí\n', /1 phát hiện quan trọng/],
    ['Còn lỗi chưa vá, đã báo riêng cho chủ dự án.\n', /còn lỗi chưa vá/],
  ];
  for (const [text, expected] of cases) {
    const root = evidenceRepo();
    write(root, { [CODE]: 'export const FEE = 5;\n' });
    touch(root, CODE, -60);
    write(root, { [SOAT]: text });
    const html = await top(root);
    const [verdict] = /<div class="verdict [\s\S]*?<\/div>/.exec(html);
    assert.match(verdict, /ĐẠT: 2 trên 2 ví dụ đạt/);
    assert.match(verdict, expected);
    assert.doesNotMatch(verdict, /class="verdict pass"/, 'không để màu xanh');
    assert.match(fs.readFileSync(path.join(root, 'bang-chung/ket-qua/index.html'), 'utf8'), expected);
  }
  const fine = evidenceRepo();
  write(fine, { [SOAT]: 'Không còn lỗi chưa vá. Có hai mục · Vặt.\n' });
  assert.match(await top(fine), /class="verdict pass">ĐẠT: 2 trên 2 ví dụ đạt<\/div>/);
});

test('việc Nặng: có hại, chưa rõ, tái hiện được, tệp chưa xem đều hiện ở ô kết luận; báo cáo của bản cũ thì bỏ qua', async () => {
  const settings = { version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'], evidence: EVIDENCE, heavy: { paths: ['src/**'] } };
  const root = evidenceRepo({ before: { 'harness.json': settings } });
  write(root, { [CODE]: 'export const FEE = 5;\n' });
  commitAll(root);
  const contextOf = (dir) => {
    const { config } = parseConfig(fs.readFileSync(path.join(dir, 'harness.json'), 'utf8'));
    return buildContext({ root: dir, mode: 'full', ci: false, config, base: resolveBase(dir, { mode: 'full', mainBranches: ['main'] }) });
  };
  const id = contentId(contextOf(root));
  const report = (code) => `Mã nội dung: ${code}

## Tệp Nặng chưa xem
- src/tien.ts: hết giờ

## Phân xử
| Mã | Kết luận | Dòng quyết định | Lý do |
|---|---|---|---|
| aaaaaaaaaa | có hại | - | xem được phí của người khác |
| bbbbbbbbbb | chưa rõ | - | chưa thử |
| cccccccccc | vô hại | src/tien.ts:1 | hằng số |

## Nghi ngờ của người soát thứ hai
| Mã | Kết quả | Đã thử gì |
|---|---|---|
| dddddddddd | tái hiện được | gọi thử |
`;
  write(root, { 'soat/viec.md': report(id) });
  assert.match(await top(root), /class="verdict missing">[\s\S]*1 chỗ có hại[\s\S]*1 nghi ngờ tái hiện được[\s\S]*1 chỗ chưa rõ[\s\S]*1 tệp Nặng chưa xem[\s\S]*<\/div>/);
  write(root, { 'soat/viec.md': report('0'.repeat(16)) });
  assert.match(await top(root), /class="verdict pass">[^<]*<\/div>/);
  // Ra mắt thì đã gộp cũng không được miễn: trang phải nói khớp với luật review.
  fs.unlinkSync(path.join(root, 'soat/viec.md'));
  gitIn(root, 'switch', '-q', 'main');
  gitIn(root, 'merge', '-q', '--ff-only', 'feat/x');
  await rule.run({ ...contextOf(root), launch: true });
  assert.match(page(root), /phải có báo cáo soát/);
});
