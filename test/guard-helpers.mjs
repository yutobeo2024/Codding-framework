// Cài bộ khung vào repo giả như init sẽ cài, với luật giả để test lớp chặn không phụ thuộc luật thật.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyDir } from '../core/lib/copy-dir.mjs';
import { runFile } from '../core/lib/run.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

export const KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const readKit = (p) => fs.readFileSync(path.join(KIT, p), 'utf8').replace(/\r\n/g, '\n');

// Chỉ max-lines làm việc, theo đúng maxLines.limit của cấu hình đang có hiệu lực; luật khác luôn đạt.
const ruleStub = (id) => `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run(ctx) {
  const count = (p) => (ctx.read(p) ?? '').split('\\n').length - 1;
  const long = '${id}' !== 'max-lines' ? [] : ctx.changes.filter((c) => c.status !== 'D' && c.path.endsWith('.ts') && count(c.path) > ctx.config.maxLines.limit);
  return long.length ? { status: 'fail', findings: long.map((c) => ({ file: c.path, message: 'quá dài' })) } : { status: 'ok' };
} };
`;

export function installHarness(root) {
  copyDir(path.join(KIT, 'core'), path.join(root, 'harness'));
  for (const id of EXPECTED_RULES) write(root, { [`harness/rules/${id}.mjs`]: ruleStub(id) });
}

/** Repo có remote giả, đang đứng ở feat/x; main tại máy đi trước máy chủ một commit. */
export function makePushRepo() {
  const root = makeRepo();
  const remote = tmpDir('remote');
  gitIn(remote, 'init', '-q', '--bare', '-b', 'main');
  gitIn(root, 'remote', 'add', 'origin', remote);
  gitIn(root, 'push', '-q', 'origin', 'main');
  gitIn(root, 'fetch', '-q', 'origin');
  write(root, { 'a.txt': 'a' });
  commitAll(root);
  gitIn(root, 'tag', 'v9');
  gitIn(root, 'switch', '-q', '-c', 'feat/x');
  write(root, { 'b.txt': 'b' });
  commitAll(root);
  return root;
}

/** Trên Windows, "bash" trong PATH có thể là của WSL; lấy đúng bash đi kèm Git. */
export function gitBash() {
  if (process.platform !== 'win32') return 'bash';
  const execPath = runFile('git', ['--exec-path']).stdout.trim();
  return path.resolve(execPath, '..', '..', '..', 'bin', 'bash.exe');
}
