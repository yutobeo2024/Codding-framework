// StrykerJS thật trên app mẫu thật: luật phải chỉ đúng chỗ mà test không giữ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/mutation.mjs';
import { exampleRepo, runRule } from './feature-repo.mjs';
import { gitIn } from './helpers.mjs';
import { messages } from './run-rule.mjs';

const ROUTES = 'src/features/loans/api/routes.ts';
const TESTS = 'src/features/loans/api/loans.test.ts';

function edit(root, file, from, to) {
  const at = path.join(root, file);
  const text = fs.readFileSync(at, 'utf8');
  assert.ok(text.includes(from), `${file} không có "${from}"`);
  fs.writeFileSync(at, text.replace(from, to));
}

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
