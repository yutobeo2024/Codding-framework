import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { buildContext } from '../core/check.mjs';
import { changedText } from '../core/lib/changed-text.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { CONFIG, gitIn, write } from './helpers.mjs';
import { branchRepo } from './run-rule.mjs';

test('đọc gộp giống hệt đọc từng tệp: có dấu, rỗng, CRLF, byte hỏng, đổi tên, xóa, sửa tiếp ngoài đĩa', () => {
  const long = Array.from({ length: 20 }, (_, i) => `dòng ${i}`).join('\n');
  const root = branchRepo({ 'thư mục/tên có dấu.ts': 'cũ "ô"\r\n', 'rong.ts': '', 'cu.ts': long, 'bo.ts': 'bỏ', 'a.txt': 'a' });
  gitIn(root, 'mv', 'cu.ts', 'mới tên.ts');
  gitIn(root, 'rm', '-q', 'bo.ts');
  write(root, { 'thư mục/tên có dấu.ts': 'mới ế\n\nabc blob 3\n', 'rong.ts': 'hết rỗng', 'a.txt': 'b', 'them.ts': '' });
  fs.writeFileSync(path.join(root, 'hong.ts'), Buffer.from([0x61, 0xff, 0xfe, 0x0a, 0x62]));
  gitIn(root, 'add', '-A');
  write(root, { 'rong.ts': 'ngoài đĩa' });

  const { config } = parseConfig(JSON.stringify(CONFIG));
  const base = { sha: gitIn(root, 'rev-parse', 'HEAD'), kind: 'head' };
  for (const [mode, staged] of [['fast', true], ['fast', false], ['full', false]]) {
    const ctx = buildContext({ root, mode, staged, ci: false, config, base });
    const batch = changedText(ctx);
    assert.equal(ctx.changes.length, 7);
    for (const c of ctx.changes) {
      assert.equal(batch.read(c.path), ctx.read(c.path), `${mode} ${c.path}`);
      assert.equal(batch.readBase(c.oldPath ?? c.path), ctx.readBase(c.oldPath ?? c.path), `${mode} mốc ${c.path}`);
    }
    assert.equal(batch.read('không-có.ts'), null);
  }
});
