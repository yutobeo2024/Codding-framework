// Gói chữ gửi cho người soát thứ hai: phương pháp, các lớp tấn công, rồi từng tệp đã đổi. Nó không đọc được gì ngoài gói này,
// nên tệp nào không vào được gói thì phải nêu tên, không cắt im lặng.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { git } from './git.mjs';
import { sendProblems } from './second-scope.mjs';

export const TEXTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'second-review');
export const LIMIT = 160_000;
const KIND = { A: 'added', M: 'modified', D: 'deleted', R: 'moved' };

const toLines = (text) => text.replace(/\n$/, '').split(/\r?\n/);
const numbered = (rows) => rows.map(([n, text]) => `${n}| ${text}`);
const all = (text) => toLines(text).map((line, i) => [i + 1, line]);

/** Phần đổi của một tệp có ở cả hai bên, và các dòng mất kèm số dòng ở mốc. */
function readDiff(ctx, { path: file, oldPath }) {
  const names = [...new Set([oldPath ?? file, file])];
  const r = git(ctx.root, ['--literal-pathspecs', 'diff', '-U3', '-M', '-l5000', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-cr-at-eol', ctx.base.sha, '--', ...names]);
  if (r.code !== 0) throw new Error('git diff bị lỗi');
  const removed = [];
  let at = null;
  for (const line of r.stdout.split('\n')) {
    const hunk = /^@@ -(\d+)/.exec(line);
    if (line.startsWith('diff --git ')) at = null; // sang tệp khác: git không coi là đổi tên nên in thành hai
    else if (hunk) at = Number(hunk[1]);
    else if (at !== null && line[0] === '-') removed.push([at++, line.slice(1)]);
    else if (at !== null && line[0] === ' ') at++;
  }
  return { diff: r.stdout.trimEnd(), removed };
}

/** Một tệp trong gói. Trả { lines, count }; count là số dòng để kiểm chỗ Codex chỉ ra có thật không. null khi không phải chữ. */
function section(ctx, change, mark, sensitive) {
  const { status, path: file, oldPath } = change;
  const now = status === 'D' ? null : ctx.read(file);
  const old = status === 'A' ? null : ctx.readBase(oldPath ?? file);
  if ([now, old].some((t) => t?.includes('\0')) || (now ?? old) === null) return null;
  const head = `=== FILE ${JSON.stringify(file)} (${KIND[status] ?? 'modified'}${oldPath ? ` from ${JSON.stringify(oldPath)}` : ''}${sensitive ? ', SENSITIVE' : ''}) ${mark} ===`;
  if (status === 'D') return { lines: [head, `--- DELETED CONTENT (line numbers before the change) ${mark} ---`, ...numbered(all(old))], count: toLines(old).length };
  const content = [`--- CONTENT AFTER THE CHANGE (line numbers added) ${mark} ---`, ...numbered(all(now))];
  const count = toLines(now).length;
  if (status === 'A' || old === null) return { lines: [head, ...content], count };
  const { diff, removed } = readDiff(ctx, change);
  return {
    lines: [head, `--- REMOVED LINES (line numbers before the change) ${mark} ---`, ...numbered(removed), `--- DIFF ${mark} ---`, diff, ...content], count,
  };
}

/** Trả { text, sent: Map(tệp → số dòng), unsent: [{ file, reason }], fileAt(dòng) }. */
export function buildPacket(ctx, scope, limit = LIMIT) {
  const mark = randomUUID();
  const text = (name) => fs.readFileSync(path.join(TEXTS, name), 'utf8').replaceAll('\r\n', '\n').trimEnd();
  const end = `=== END OF CHANGE DATA ${mark} ===`;
  const lines = [text('method.md'), '', text('attack-classes.md'), '', `=== CHANGE DATA ${mark} ===`].join('\n').split('\n');
  const sizeOf = (rows) => Buffer.byteLength(rows.join('\n')) + 1;
  let size = sizeOf(lines) + sizeOf([end]);

  const heavy = new Set(ctx.level.files);
  const isHeavy = (c) => heavy.has(c.path) || heavy.has(c.oldPath);
  // Nặng trước; bộ khung cài kèm repo thì sau cùng, vì đã có luật canh gác riêng và thường rất dài.
  const rank = (c) => (isHeavy(c) ? 0 : c.path.startsWith('harness/') ? 2 : 1);
  const problemOf = sendProblems(ctx, scope);
  const sent = new Map();
  const unsent = [];
  const starts = [];
  for (const change of [...scope.changes].sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : 1))) {
    const skip = (reason) => unsent.push({ file: change.path, reason });
    const problem = problemOf(change);
    if (problem) { skip(problem); continue; }
    const part = section(ctx, change, mark, isHeavy(change));
    if (!part) { skip('không phải tệp chữ'); continue; }
    const rows = part.lines.join('\n').split('\n');
    const more = sizeOf(rows);
    if (size + more > limit) { skip(`không vừa gói ${limit} byte; chia nhỏ thay đổi để Codex đọc được`); continue; }
    starts.push({ line: lines.length + 1, file: change.path });
    lines.push(...rows);
    size += more;
    sent.set(change.path, part.count);
  }
  return { text: [...lines, end].join('\n'), sent, unsent, fileAt: (line) => starts.findLast((s) => s.line <= line)?.file ?? null };
}
