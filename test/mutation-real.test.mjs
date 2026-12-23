// StrykerJS thật trên app mẫu thật: luật phải chỉ đúng chỗ mà test không giữ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/mutation.mjs';
import { exampleRepo, runRule } from './feature-repo.mjs';
import { gitIn, write } from './helpers.mjs';
import { messages } from './run-rule.mjs';

const ROUTES = 'src/features/loans/api/routes.ts';
const TESTS = 'src/features/loans/api/loans.test.ts';

function edit(root, file, from, to) {
  const at = path.join(root, file);
  const text = fs.readFileSync(at, 'utf8');
  assert.ok(text.includes(from), `${file} không có "${from}"`);
  fs.writeFileSync(at, text.replace(from, to));
}

test('thư mục kiểu [id], (nhom), {ma}, @(x): vẫn đo được, không làm hỏng lượt đo của tệp khác', async () => {
  const root = exampleRepo();
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  const dirs = ['src/features/loans/api', ...['[id]', '[[...duong]]', '(nhom)', '{ma}', '@(x)'].map((d) => `src/features/loans/api/${d}`)];
  for (const [i, dir] of dirs.entries()) {
    write(root, {
      [`${dir}/phi.ts`]: 'export function phi(tien: number): number {\n  return tien > 100 ? tien * 2 : tien + 1;\n}\n',
      [`${dir}/phi.test.ts`]: `import { expect, it } from 'vitest';\nimport { phi } from './phi.ts';\nit('phí ${i}', () => {\n  expect(phi(100)).toBe(101);\n  expect(phi(101)).toBe(202);\n});\n`,
    });
  }
  // Riêng một thư mục thì bỏ phép thử ở mốc 100: đúng chỗ đó phải lộ ra.
  edit(root, `${dirs[1]}/phi.test.ts`, '  expect(phi(100)).toBe(101);\n', '');
  const r = await runRule(rule, root);
  assert.equal(r.status, 'fail', r.reason);
  assert.deepEqual([...new Set(r.findings.map((f) => f.file))], [`${dirs[1]}/phi.ts`], messages(r.findings));
  assert.match(messages(r.findings), /mà test vẫn xanh/);
  // Nhánh "tien + 1" ở thư mục đó không còn test nào chạy qua; app mẫu có test Postgres nên chỗ này chờ người soát.
  const waiting = r.notes.filter((n) => n.line === 2);
  assert.deepEqual([...new Set(waiting.map((n) => n.file))], [`${dirs[1]}/phi.ts`], messages(r.notes));
  assert.ok(waiting.every((n) => /không test nhanh nào chạy qua/.test(n.message)), messages(waiting));
  assert.match(r.reason, /bắt được (?:[2-9]\d|1[5-9])/);
});

test('bỏ test quá hạn: chỉ đúng điều kiện đó; hằng số đổi thì nêu riêng; đủ test thì xanh', async () => {
  const root = exampleRepo();
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  // Cùng nghĩa như cũ, chỉ để dòng đó thành "vừa đổi".
  edit(root, ROUTES, 'if (input.dueOn < today || input.dueOn > addDays(today, MAX_LOAN_DAYS)) {', 'if (today > input.dueOn || input.dueOn > addDays(today, MAX_LOAN_DAYS)) {');
  const good = await runRule(rule, root);
  assert.equal(good.status, 'ok', messages(good.findings));
  assert.match(good.reason, /bắt được [1-9]/);

  edit(root, ROUTES, 'const MAX_LOAN_DAYS = 14;', 'const MAX_LOAN_DAYS = 14 as number;');
  edit(root, TESTS, "expect(await borrow('2026-03-25')).toBe(400);", '');
  const bad = await runRule(rule, root);
  assert.equal(bad.status, 'fail');
  assert.match(messages(bad.findings), /input\.dueOn > addDays\(today, MAX_LOAN_DAYS\).*mà test vẫn xanh/);
  assert.doesNotMatch(messages(bad.findings), /today > input\.dueOn" thành/, 'hẹn trả trong ngày và ngày đã qua đều có test giữ');
  assert.match(messages(bad.notes), /máy không có cách làm sai dòng này: "const MAX_LOAN_DAYS = 14 as number;"/);
});
