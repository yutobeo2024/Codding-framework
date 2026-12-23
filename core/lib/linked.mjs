// Tệp mới mà code Nặng trong cùng thay đổi import tới: logic vừa dời ra khỏi heavy.paths thường nằm ở đó.
// Đọc ở mức chữ nên chạy được cả ở --fast. Giới hạn: không đọc tsconfig; tên không bắt đầu bằng "." thì so phần đuôi đường dẫn.
import path from 'node:path';

import { isJs, isMarkup, splitSource } from './source.mjs';

// Chạy trên chữ đã bỏ trắng nội dung chuỗi và chú thích, nên chữ trong chú thích hay chuỗi không khớp.
const SPECIFIER = /\b(?:from|import|require)\s*\(?\s*(['"`])( *)\1/g;
/** "import type { A } from" không kéo theo code chạy thật. "import type from" là import một tên gọi là type. */
const TYPE_ONLY = /\b(?:import|export)\s+type\s+[\w$*{][^;'"`=]*$/;
const EXTENSION = /\.[cm]?[jt]sx?$/;

/** Các tên được import trong tệp, bỏ import chỉ lấy kiểu. */
function specifiers(file, text) {
  const { code } = splitSource(text, { markup: isMarkup(file) });
  return [...code.matchAll(SPECIFIER)].filter((m) => !TYPE_ONLY.test(code.slice(0, m.index)))
    .map((m) => { const end = m.index + m[0].length - 1; return text.slice(end - m[2].length, end); });
}

/** Bỏ đuôi và "/index", để './a', './a.js' và './a/index.ts' cùng trỏ một chỗ. */
const bare = (p) => p.replace(EXTENSION, '').replace(/\/index$/, '');

/** specifier ghi trong file có trỏ tới target không. */
function pointsTo(file, specifier, target) {
  if (specifier.startsWith('.')) {
    const at = path.posix.join(path.posix.dirname(file), specifier);
    return at === target || bare(at) === bare(target);
  }
  // Bí danh như @/tien, ~/tien, #tien: bỏ phần đầu rồi so đuôi. Thừa thì chỉ thêm một tệp phải soát.
  const tail = /^(?:[@~]\/|#\/?)(.+)$/.exec(specifier)?.[1];
  return Boolean(tail) && `/${bare(target)}`.endsWith(`/${bare(tail)}`);
}

/** Các tệp trong candidates mà starts import tới, kể cả qua một tệp khác trong candidates. */
export function linkedFiles({ starts, candidates, read }) {
  const found = new Set();
  const queue = candidates.length ? [...starts] : [];
  while (queue.length) {
    const file = queue.pop();
    const text = isJs(file) || isMarkup(file) ? read(file) : null;
    if (text === null) continue;
    const names = specifiers(file, text);
    for (const c of candidates) {
      if (found.has(c) || !names.some((s) => pointsTo(file, s, c))) continue;
      found.add(c);
      queue.push(c);
    }
  }
  return [...found];
}
