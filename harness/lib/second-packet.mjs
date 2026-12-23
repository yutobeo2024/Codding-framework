// Gói chữ gửi cho người soát thứ hai: phương pháp, các lớp tấn công, rồi từng tệp đã đổi. Nó không đọc được gì ngoài gói này,
// nên tệp nào không vào được gói thì phải nêu tên, không cắt im lặng.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { git } from './git.mjs';
import { countMasks, maskKnown, maskText } from './second-mask.mjs';
import { sendProblems } from './second-scope.mjs';

export const TEXTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'second-review');
export const LIMIT = 160_000;
const KIND = { A: 'added', M: 'modified', D: 'deleted', R: 'moved' };

const toLines = (text) => text.replace(/\n$/, '').split(/\r?\n/);
const numbered = (rows) => rows.map(([n, text]) => `${n}| ${text}`);
const all = (text) => toLines(text).map((line, i) => [i + 1, line]);

/**
 * Phần đổi giữa hai nội dung đã che, và các dòng mất kèm số dòng ở mốc. So đúng cặp nội dung này trong thư mục riêng, không hỏi git
 * theo đường dẫn: ở mốc, tên đó có thể là một thư mục, và khi ấy git đưa cả các tệp khác trong đó vào.
 */
function readDiff(dir, old, now) {
  const own = fs.mkdtempSync(path.join(dir, 'so-'));
  fs.writeFileSync(path.join(own, 'cu'), old);
  fs.writeFileSync(path.join(own, 'moi'), now);
  const r = git(own, ['diff', '--no-index', '-U3', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-cr-at-eol', '--', 'cu', 'moi']);
  if (![0, 1].includes(r.code)) throw new Error('git diff bị lỗi');
  const lines = r.stdout.trimEnd().split('\n');
  const first = lines.findIndex((l) => l.startsWith('@@ '));
  if (first < 0) return { diff: '(no visible text difference: only masked values, line endings, or the name)', removed: [] };
  const removed = [];
  let at = 0;
  for (const line of lines.slice(first)) {
    const hunk = /^@@ -(\d+)/.exec(line);
    if (hunk) at = Number(hunk[1]);
    else if (line[0] === '-') removed.push([at++, line.slice(1)]);
    else if (line[0] === ' ') at++;
  }
  return { diff: lines.slice(first).join('\n'), removed };
}

/** Số các dòng mà che xong thì giống hệt một dòng cũ, nhưng bản thật thì khác: thay đổi này không hiện trong phần diff. */
function hiddenChanges(raw, safe, oldRaw, oldSafe) {
  const [a, b, c, d] = [raw, safe, oldRaw, oldSafe].map(toLines);
  const [rawBefore, safeBefore] = [new Set(c), new Set(d)];
  return b.flatMap((line, i) => (line !== a[i] && safeBefore.has(line) && !rawBefore.has(a[i]) ? [i + 1] : []));
}

/** Một tệp trong gói. Trả { lines, count, masked }; count là số dòng để kiểm chỗ Codex chỉ ra có thật không; masked là số chỗ đã che. */
function section({ status, path: file, oldPath }, { now, old, hidden }, dir, mark, sensitive) {
  const head = `=== FILE ${JSON.stringify(file)} (${KIND[status] ?? 'modified'}${oldPath ? ` from ${JSON.stringify(oldPath)}` : ''}${sensitive ? ', SENSITIVE' : ''}) ${mark} ===`;
  if (now === null) return { lines: [head, `--- DELETED CONTENT (line numbers before the change) ${mark} ---`, ...numbered(all(old))], count: toLines(old).length, masked: countMasks(old) };
  const content = [`--- CONTENT AFTER THE CHANGE (line numbers added) ${mark} ---`, ...numbered(all(now))];
  const count = toLines(now).length;
  if (old === null) return { lines: [head, ...content], count, masked: countMasks(now) };
  const { diff, removed } = readDiff(dir, old, now);
  return {
    lines: [head, `--- REMOVED LINES (line numbers before the change) ${mark} ---`, ...numbered(removed), `--- DIFF ${mark} ---`, diff,
      ...(hidden?.length ? [`--- MASKED VALUE CHANGED on these lines after the change; the diff cannot show it ${mark} ---`, hidden.join(', ')] : []), ...content],
    count,
    masked: countMasks(now) + removed.reduce((n, [, line]) => n + countMasks(line), 0),
  };
}

/** Đọc một thay đổi rồi che mật khẩu. Trả { now, old, values } hoặc { problem }. */
function readMasked(ctx, { status, path: file, oldPath }, limit) {
  const now = status === 'D' ? null : ctx.read(file);
  const old = status === 'A' ? null : ctx.readBase(oldPath ?? file);
  if ([now, old].some((t) => t?.includes('\0')) || (now ?? old) === null) return { problem: 'không phải tệp chữ' };
  if (Buffer.byteLength(now ?? '') > limit || Buffer.byteLength(old ?? '') > limit * 2) return { problem: tooBig(limit) };
  if ([file, oldPath ?? ''].some((name) => maskText(name, name).text !== name)) return { problem: 'tên tệp có chỗ giống mật khẩu' };
  const [a, b] = [[now, file], [old, oldPath ?? file]].map(([text, name]) => (text === null ? { text, values: [], unsure: false } : maskText(text, name)));
  if (a.unsure || b.unsure) return { problem: 'có chỗ giống mật khẩu mà máy không che chắc được' };
  return { now: a.text, old: b.text, hidden: now === null || old === null ? [] : hiddenChanges(now, a.text, old, b.text), values: [...a.values, ...b.values] };
}

const tooBig = (limit) => `không vừa gói ${limit} byte; chia nhỏ thay đổi để Codex đọc được`;

/** dir: thư mục tạm riêng. Trả { text, sent: Map(tệp → số dòng), masked: [{ file, count }], unsent: [{ file, reason }], fileAt(dòng) }. */
export function buildPacket(ctx, scope, dir, limit = LIMIT) {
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
  const masked = [];
  const starts = [];
  const parts = [...scope.changes].sort((a, b) => rank(a) - rank(b) || (a.path < b.path ? -1 : 1)).map((change) => {
    const problem = problemOf(change);
    return { change, ...(problem ? { problem } : readMasked(ctx, change, limit)) };
  });
  // Mật khẩu thấy ở một tệp thì che ở mọi tệp: chỗ khác có thể dùng nó mà không có tên nào đứng cạnh.
  const values = new Set(parts.flatMap((p) => p.values ?? []));
  for (const { change, problem, now, old, hidden } of parts) {
    const skip = (reason) => unsent.push({ file: change.path, reason });
    if (problem) { skip(problem); continue; }
    const [nowSafe, oldSafe] = [now, old].map((t) => (t === null ? null : maskKnown(t, values)));
    const part = section(change, { now: nowSafe, old: oldSafe, hidden }, dir, mark, isHeavy(change));
    const rows = part.lines.join('\n').split('\n');
    const more = sizeOf(rows);
    if (size + more > limit) { skip(tooBig(limit)); continue; }
    starts.push({ line: lines.length + 1, file: change.path });
    lines.push(...rows);
    size += more;
    sent.set(change.path, part.count);
    if (part.masked) masked.push({ file: change.path, count: part.masked });
  }
  return { text: [...lines, end].join('\n'), sent, masked, unsent, fileAt: (line) => starts.findLast((s) => s.line <= line)?.file ?? null };
}
