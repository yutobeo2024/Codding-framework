// Dòng nào của một tệp vừa đổi, dòng nào vừa mất. Dùng cho phép kiểm độ mạnh của test.
import { git } from './git.mjs';
import { isJs, isMarkup, isSource, splitSource } from './source.mjs';

const range = (start, count) => Array.from({ length: count }, (_, i) => start + i);
export const toLines = (text) => text.split(/\r?\n/);

/** Các đoạn đổi của một tệp: [{ before: [số dòng ở mốc], after: [số dòng hiện tại] }]. */
function hunks(ctx, { status, path, oldPath }) {
  if (status === 'A') return [{ before: [], after: range(1, toLines(ctx.read(path) ?? '').length) }];
  if (status === 'D') return [{ before: range(1, toLines(ctx.readBase(path) ?? '').length), after: [] }];
  const names = [...new Set([oldPath ?? path, path])];
  // --text: một ký tự NUL hay dòng "-diff" trong .gitattributes là git coi tệp là nhị phân và không in đoạn nào.
  const r = git(ctx.root, ['diff', '-U0', '-M', '-l5000', '--text', '--no-textconv', '--no-color', '--no-ext-diff', '--ignore-cr-at-eol', ctx.base.sha, '--', ...names]);
  if (r.code !== 0) throw new Error(`git diff lỗi: ${r.stderr.trim()}`);
  const found = [...r.stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)]
    .map(([, a, b, c, d]) => ({ before: range(Number(a), Number(b ?? 1)), after: range(Number(c), Number(d ?? 1)) }));
  if (found.length) return found;
  // Hai bên khác nhau mà không đọc được đoạn nào thì không biết dòng nào đổi: coi như đổi cả tệp, không im lặng.
  const [before, after] = [toLines(ctx.readBase(oldPath ?? path) ?? ''), toLines(ctx.read(path) ?? '')];
  return before.join('\n') === after.join('\n') ? [] : [{ before: range(1, before.length), after: range(1, after.length) }];
}

const words = (line) => line.match(/[\p{L}\p{N}_$]+/gu) ?? [];

/** Hai dòng có quá nửa số từ giống nhau thì coi là một dòng được sửa, không phải một dòng mất và một dòng mới. */
function similar(a, b) {
  const [left, right] = [words(a), words(b)];
  const rest = [...right];
  const same = left.filter((w) => { const i = rest.indexOf(w); if (i >= 0) rest.splice(i, 1); return i >= 0; }).length;
  return same * 2 > (left.length + right.length) / 2;
}

/**
 * Các dòng có điều gì để sai: bỏ dòng trống, chú thích, dòng chỉ có ngoặc, và khai báo kiểu một dòng (tsc giữ).
 * Tệp mới thì bỏ cả import: tên nào dùng sai thì kiểu hoặc chỗ dùng sẽ lộ. Tệp cũ thì giữ, vì đổi nguồn import
 * là đổi luôn phép kiểm mà chỗ gọi không đổi chữ nào.
 */
function meaningful(text, file, isNew) {
  let shown = text;
  if (isSource(file)) for (const [start, end] of splitSource(text, { markup: isMarkup(file) }).ranges) shown = shown.slice(0, start) + shown.slice(start, end).replace(/[^\r\n]/g, ' ') + shown.slice(end);
  if (isJs(file)) {
    const types = /^import\s+type\b[^;'"]*['"][^'"\n]*['"];?|^(?:export\s+)?type\s+[\w$]+[^=\n]*=[^\n]*;[ \t]*$/gm;
    const imports = /^import\b[^;'"]*['"][^'"\n]*['"];?/gm;
    for (const p of isNew ? [types, imports] : [types]) shown = shown.replace(p, (s) => s.replace(/[^\r\n]/g, ' '));
  }
  const lines = toLines(shown);
  return (n) => words(lines[n - 1] ?? '').some((w) => !['else', 'try', 'finally', 'do'].includes(w));
}

/**
 * Trả { after, removed }: after là dòng mới hoặc vừa sửa (số dòng hiện tại), removed là dòng mất hẳn (số dòng ở mốc).
 * Dòng dời chỗ trong tệp vẫn tính là mất ở chỗ cũ: dời một phép kiểm xuống sau lệnh ghi là một lỗi thật.
 */
export function changedLines(ctx, change) {
  const now = ctx.read(change.path) ?? '';
  const old = change.status === 'A' ? '' : ctx.readBase(change.oldPath ?? change.path) ?? '';
  const [nowLines, oldLines] = [toLines(now), toLines(old)];
  const keepNow = meaningful(now, change.path, change.status === 'A');
  const keepOld = meaningful(old, change.oldPath ?? change.path, change.status === 'D');
  const after = [];
  const removed = [];
  for (const h of hunks(ctx, change)) {
    after.push(...h.after.filter(keepNow));
    const free = h.after.map((n) => nowLines[n - 1]);
    for (const n of h.before.filter(keepOld)) {
      const i = free.findIndex((line) => similar(oldLines[n - 1], line));
      if (i < 0) removed.push(n); else free.splice(i, 1);
    }
  }
  return { after, removed };
}

/** [3, 4, 5, 9] thành [[3, 5], [9, 9]]. */
export function toRanges(lines) {
  const out = [];
  for (const n of lines) {
    if (out.at(-1)?.[1] === n - 1) out.at(-1)[1] = n;
    else out.push([n, n]);
  }
  return out;
}
