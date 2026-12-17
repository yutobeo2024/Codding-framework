// Chọn tsconfig dùng được cho một package. Tệp gốc chỉ có "references" thì không có bí danh hay tùy chọn nào,
// đưa nó cho bộ quét ranh giới là quét sai mà không ai biết; phải tìm đúng tệp con.
import path from 'node:path';

const STRING = '("(?:\\\\.|[^"\\\\])*")';
const COMMENTS = new RegExp(`${STRING}|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, 'g');
const TRAILING_COMMAS = new RegExp(`${STRING}|,(?=\\s*[}\\]])`, 'g');

/** tsconfig cho phép chú thích và dấu phẩy thừa. Không đọc được thì trả null. */
function parse(text) {
  if (text === null) return null;
  const keepStrings = (_, s) => s ?? '';
  try { return JSON.parse(text.replace(/^\uFEFF/, '').replace(COMMENTS, keepStrings).replace(TRAILING_COMMAS, keepStrings)); } catch { return null; }
}

const isReal = (c) => Boolean(c && (c.extends || Object.keys(c.compilerOptions ?? {}).length));
const onlyPoints = (c) => Boolean(c.references?.length && (!isReal(c) || (Array.isArray(c.files) && !c.files.length && !c.include)));

function coversSource(file, c) {
  const listed = [...(c.include ?? []), ...(c.files ?? [])];
  if (!listed.length) return path.posix.dirname(file) === '.';
  return listed.some((p) => /^(?:\.$|\*\*|src(?:\/|$))/.test(path.posix.join(path.posix.dirname(file), p)));
}

/** read(p): nội dung tệp tính từ package, hoặc null. Trả { file, real, references, note }. */
export function chooseTsconfig(read) {
  const text = read('tsconfig.json');
  if (text === null) return { file: null, real: false, references: false, note: null };
  const root = parse(text);
  if (!root) return { file: 'tsconfig.json', real: false, references: false, note: 'không đọc được tsconfig.json, kiểm lại tệp này' };
  if (!onlyPoints(root)) return { file: 'tsconfig.json', real: isReal(root), references: Boolean(root.references?.length), note: null };

  const children = root.references.map((r) => path.posix.normalize(r.path.endsWith('.json') ? r.path : `${r.path}/tsconfig.json`)).filter((p) => !p.startsWith('..'));
  const fit = children.filter((p) => { const c = parse(read(p)); return isReal(c) && coversSource(p, c); });
  const file = fit.length === 1 ? fit[0] : fit.find((p) => p === 'tsconfig.app.json');
  if (file) return { file, real: true, references: true, note: null };
  return {
    file: null, real: false, references: true,
    note: `tsconfig.json chỉ trỏ sang tệp khác và chưa rõ tệp nào dành cho code chính (${(fit.length ? fit : children).join(', ') || 'không thấy tệp nào'}); tự điền tsconfig của package này trong harness.json`,
  };
}
