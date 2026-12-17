// Tìm chỗ MỚI thêm so với mốc, đếm theo từng tệp để dời dòng không bị tính là thêm.
import { changedText } from './changed-text.mjs';

/** Bớt từng phần tử một: những mục của a không có trong b, so theo key. */
export function minus(a, b) {
  const left = new Map();
  for (const x of b) left.set(x.key, (left.get(x.key) ?? 0) + 1);
  return a.filter((x) => {
    const n = left.get(x.key) ?? 0;
    if (n) left.set(x.key, n - 1);
    return !n;
  });
}

const once = (make) => {
  let value;
  return () => (value ??= make());
};

/** Hai bên của mọi tệp đổi: before() và after() trả kết quả parse(text, path), tệp không có thì []. */
export function bothSides(ctx, accepts, parse) {
  const { read, readBase } = changedText(ctx);
  const side = (path, get) => (accepts(path) ? parse(get(path) ?? '', path) : []);
  return ctx.changes.map((c) => ({
    path: c.path,
    after: once(() => (c.status === 'D' ? [] : side(c.path, read))),
    before: once(() => (c.status === 'A' ? [] : side(c.oldPath ?? c.path, readBase))),
  }));
}

/**
 * sides lấy từ bothSides, mỗi chỗ là { line, kind, key }. Một tệp có nhiều chỗ cùng kind hơn ở mốc thì
 * phần dư là mới, trừ chỗ có key y hệt vừa biến mất ở tệp khác (tách tệp, dời code).
 */
export function addedOccurrences(sides) {
  const extra = [];
  for (const s of sides) {
    if (!s.after().length) continue;
    const fresh = Map.groupBy(minus(s.after(), s.before()), (o) => o.kind);
    for (const [kind, items] of fresh) {
      const count = (list) => list.filter((o) => o.kind === kind).length;
      const n = count(s.after()) - count(s.before());
      if (n > 0) extra.push({ path: s.path, n, items });
    }
  }
  if (!extra.length) return [];
  let gone = sides.flatMap((s) => minus(s.before(), s.after()));
  const added = extra.flatMap(({ path, n, items }) => {
    const left = minus(items, gone);
    const moved = items.length - left.length;
    gone = minus(gone, items);
    return left.slice(0, Math.max(0, n - moved)).map((o) => ({ ...o, file: path }));
  });
  return [...Map.groupBy(added, (o) => o.file).values()].flatMap((list) => list.sort((a, b) => a.line - b.line));
}
