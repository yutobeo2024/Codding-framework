// Kho công khai: lời máy in ra và lời dặn cho người soát phải nói cùng một điều, vì agent không phải lúc nào cũng đi qua /sdlc:review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import rule from '../core/rules/second-review.mjs';
import { reviewNotes } from '../init/heavy.mjs';
import { answer, events, fakeCodex, repo, resultFile, runSecond } from './second-helpers.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const RULE = /^.*Kho công khai mà còn .*KHÔNG push gì.*$/m;
const sentence = (text) => /Kho công khai mà còn [^.]*KHÔNG push gì[^.]*\./.exec(text)?.[0];

test('review.md và reviewer.md dặn cùng một câu: còn lỗi chưa vá thì không push gì', () => {
  const [command, agent] = [read('commands/review.md'), read('agents/reviewer.md')];
  assert.match(command, RULE);
  assert.equal(sentence(command), sentence(agent));
  assert.match(sentence(command), /`có hại`.*`tái hiện được`.*báo riêng cho chủ dự án/);
  // Bản rút gọn vẫn mang mã chỗ, mà ai chạy check cũng đổi mã ngược ra dòng được.
  for (const text of [command, agent]) assert.doesNotMatch(text, /bản công khai/i);
});

test('màn hình, tệp kết quả và luật: kho riêng tư mới commit ngay, kho công khai thì chưa', async () => {
  const PLACE = /[Kk]ho riêng tư.*commit.*[Kk]ho công khai.*chưa commit.*\/sdlc:review/;
  const root = repo();
  const { config } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  const ctx = buildContext({ root, mode: 'full', ci: false, config, base: resolveBase(root, { mode: 'full', mainBranches: ['main'] }) });
  assert.match((await rule.run(ctx)).findings[0].fix, PLACE);
  assert.match((await runSecond(root, fakeCodex({ lines: events(answer()) }))).text, PLACE);
  assert.match(resultFile(root).text, PLACE);
  assert.match(reviewNotes({ heavy: null, secondReview: { tool: 'codex' } }).join('\n'), /[Kk]ho công khai.*không push gì/i);
});
