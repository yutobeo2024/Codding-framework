// Mục kiem-du của trang ra mắt: nói rõ đã xét tới đâu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { commitAll, write } from './helpers.mjs';
import { launch, repo, rules, SETTINGS } from './launch-helpers.mjs';

/** Bộ luật giả, riêng các luật trong names là luật thật. */
export function withReal(names, overrides) {
  const dir = rules(overrides);
  for (const n of names) fs.writeFileSync(path.join(dir, `${n}.mjs`), `export { default } from '${new URL(`../core/rules/${n}.mjs`, import.meta.url).href}';\n`);
  return dir;
}
const heavy = (more) => ({ heavy: { ...SETTINGS.heavy, ...more } });
const reasonsOf = (r, id = 'kiem-du') => r.of[id].reasons.join('\n');

test('chưa ai soát toàn bộ phần Nặng: kiem-du THIẾU, trang và chữ in ra đều có mã cần ghi và cách làm', async () => {
  const root = repo();
  write(root, { 'ghi-chu.md': 'x' });
  commitAll(root);
  const r = await launch(root, { rulesDir: withReal(['review']) });
  assert.equal(r.of['kiem-du'].state, 'missing');
  const id = /Mã nội dung toàn bộ phần Nặng \(\d+ tệp\): ([0-9a-f]{16})/.exec(r.text)[1];
  for (const text of [reasonsOf(r), r.html]) assert.match(text, new RegExp(`toàn bộ phần Nặng[\\s\\S]*${id}[\\s\\S]*người soát mới`));
  write(root, { 'soat/ra-mat.md': `Mã nội dung: ${id}\n\n## Tệp Nặng chưa xem\nKhông có\n` });
  assert.equal((await launch(root, { rulesDir: withReal(['review']) })).of['kiem-du'].state, 'ok');
});

test('có đo độ mạnh của test: trang và chữ in ra nói thẳng là chỉ đo phần vừa đổi', async () => {
  const LIMIT = /Độ mạnh của test chỉ đo trên dòng Nặng vừa đổi so với mốc, không đo code Nặng có từ trước/;
  const on = await launch(repo({}, heavy({ mutation: { command: 'node x.mjs' } })));
  assert.equal(on.of['kiem-du'].state, 'ok');
  for (const text of [on.text, on.html]) assert.match(text, LIMIT);
  assert.doesNotMatch((await launch(repo())).text, LIMIT);
});
