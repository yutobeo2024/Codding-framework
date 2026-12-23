// Tìm chỗ mở, chỗ đóng của chuỗi và ngoặc ở mức chữ, cho mọi ngôn ngữ. Không đóng được thì trả null hay -1 để người gọi không đoán.
const MAX_BLOCK = 20_000;
const MAX_PREFIX = 2000;

/** Chuỗi mở ở at: { from, to, end, kind }. Nhận """, ''', `…`, \"…\" trong chuỗi khác. null khi không đóng. */
export function literalAt(text, at) {
  if (text[at] === '\\') { // chuỗi nằm trong chuỗi: "{\"password\":\"…\"}"
    const mark = text.slice(at, at + 2);
    const end = text.indexOf(mark, at + 2);
    const line = text.indexOf('\n', at);
    return end < 0 || (line >= 0 && line < end) ? null : { from: at + 2, to: end, end: end + 2, kind: mark[1] };
  }
  const kind = text[at];
  if (kind !== '`' && text.startsWith(kind.repeat(3), at)) {
    const end = text.indexOf(kind.repeat(3), at + 3);
    return end < 0 ? null : { from: at + 3, to: end, end: end + 3, kind };
  }
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === kind) return { from: at + 1, to: i, end: i + 1, kind };
    if (text[i] === '\n' && kind !== '`') return null;
  }
  return null;
}

/** Vị trí ngoặc đóng của ngoặc mở ở at, bỏ qua chuỗi; -1 khi không thấy. */
export function bracketEnd(text, at) {
  let depth = 0;
  for (let i = at; i < Math.min(text.length, at + MAX_BLOCK); i++) {
    if (/["'`]/.test(text[i]) && !/\w'\w/.test(text.slice(i - 1, i + 2))) {
      const lit = literalAt(text, i);
      if (!lit) return -1;
      i = lit.end - 1;
    } else if (/[[{(]/.test(text[i])) depth++;
    else if (/[\]})]/.test(text[i]) && --depth === 0) return i;
  }
  return -1;
}

/** Đoạn đầu dòng trước vị trí at. Dòng dài kiểu mã đã nén thì chỉ lấy phần gần nhất, để không chậm theo bình phương. */
export function linePrefix(text, at) {
  const near = text.slice(Math.max(0, at - MAX_PREFIX), at);
  return near.slice(near.lastIndexOf('\n') + 1);
}

/** Dấu nháy còn mở ở cuối đoạn đầu dòng này, hoặc null. Dấu ' giữa hai chữ là dấu lược, không phải nháy. */
export function openQuote(prefix) {
  let open = null;
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i];
    if (c === '\\') i++;
    else if (open) { if (c === open) open = null; } else if (/["'`]/.test(c) && !(c === "'" && /\p{L}/u.test(prefix[i - 1] ?? '') && /\p{L}/u.test(prefix[i + 1] ?? ''))) open = c;
  }
  return open;
}
