// import.meta.glob của Vite: một dòng kéo cả loạt tệp vào gói, mà dependency-cruiser không thấy.
// Đọc mẫu ngay trong chữ của tệp rồi tự khớp với danh sách tệp, theo cách Vite hiểu mẫu.
//
// Giới hạn đã biết: không đọc import(`./x/${ten}.ts`), new URL('./x.ts', import.meta.url), require.context,
// mẫu ghép từ biến, và "root" đặt trong vite.config. Mẫu bí danh (@/...) chỉ thành ghi chú.
import fs from 'node:fs';
import path from 'node:path';
import { isJs, isMarkup, lineAt, splitSource } from './source.mjs';

const CALL = /\bimport\s*\.\s*meta\s*\.\s*glob(?:Eager)?\b/g;
const LITERAL = /(['"`])([ \r\n]*)\1/g; // nội dung chuỗi đã bị splitSource bỏ trắng, chỉ còn dấu nháy
const LIST = /^(?:S|\[(?:S,)*S?\])$/;
const VITE_CONFIG = /^vite\.config\.[cm]?[jt]s$/;
const MAGIC = /[*?[\]{}()!+@]/;

/** Vị trí ngay sau "<...>" của TypeScript; "=>" bên trong không phải dấu đóng. */
function skipTypeArguments(code, at) {
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    if (code[i] === '<') depth++;
    else if (code[i] === '>' && code[i - 1] !== '=' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Khoảng [đầu, cuối) của từng tham số, bắt đầu ngay sau dấu "("; null nếu không thấy dấu đóng. */
function argumentRanges(code, open) {
  const ranges = [];
  let depth = 0;
  let start = open;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (depth === 0 && (c === ',' || c === ')')) {
      ranges.push([start, i]);
      start = i + 1;
      if (c === ')') return ranges;
    } else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
  }
  return null;
}

/** Các chuỗi ghi thẳng trong tham số đầu, dạng [{ value, at }]; null nếu có phần không phải chuỗi ghi thẳng. */
function literals(text, code, [start, end]) {
  const found = [];
  const shape = code.slice(start, end)
    .replace(LITERAL, (all, quote, inner, at) => { found.push({ value: text.slice(start + at + 1, start + at + 1 + inner.length), at: start + at }); return 'S'; })
    .replace(/\s+(?:as|satisfies)\s[^]*$/, '').replace(/\s/g, '');
  return LIST.test(shape) && !found.some((l) => l.value.includes('\\')) ? found : null;
}

/** Tùy chọn base trong tham số thứ hai: chuỗi, undefined khi không có, null khi không đọc được. */
function baseOption(text, code, range) {
  if (!range) return undefined;
  const [start, end] = range;
  for (const m of text.slice(start, end).matchAll(/(?:\bbase|(['"])base\1)\s*:\s*/g)) {
    if (code[start + m.index] !== m[0][0]) continue; // nằm trong chuỗi hoặc chú thích
    const at = start + m.index + m[0].length;
    const value = /^(['"`])([ \r\n]*)\1/.exec(code.slice(at, end));
    return value ? text.slice(at + 1, at + 1 + value[2].length) : null;
  }
  return undefined;
}

/** Mọi lời gọi import.meta.glob trong tệp: [{ at, patterns, base }]; patterns null là không đọc được. */
function readCalls(text, markup) {
  const { code } = splitSource(text, { markup });
  return [...code.matchAll(CALL)].map((m) => {
    let open = m.index + m[0].length;
    while (/\s/.test(code[open] ?? '')) open++;
    if (code[open] === '<') open = skipTypeArguments(code, open);
    while (/\s/.test(code[open] ?? '')) open++;
    const ranges = open > 0 && code[open] === '(' ? argumentRanges(code, open + 1) : null;
    const base = ranges && baseOption(text, code, ranges[1]);
    return { at: m.index, base, patterns: ranges && base !== null ? literals(text, code, ranges[0]) : null };
  });
}

const join = path.posix.join;
/** Tên thư mục có ký tự đặc biệt như [id] phải được hiểu đúng từng chữ. */
const escape = (dir) => dir.replace(/[*?[(){}!+@]/g, '[$&]');

/** Đổi một mẫu thành mẫu tính từ gốc repo; null nếu là bí danh hay dạng khác. */
function absolutePattern(pattern, { dir, viteRoot }) {
  if (pattern.startsWith('/')) return join(escape(viteRoot), pattern.slice(1));
  if (/^\.\.?\//.test(pattern)) return join(dir, pattern);
  return pattern.startsWith('**') ? join(escape(viteRoot), pattern) : null;
}

/** Gốc của Vite: thư mục cha gần nhất có vite.config, không có thì có package.json, không có nữa thì gốc repo. */
function viteRootFinder(files) {
  const dirsOf = (ok) => new Set(files.filter((f) => ok(path.posix.basename(f))).map((f) => path.posix.dirname(f)));
  const levels = [dirsOf((n) => VITE_CONFIG.test(n)), dirsOf((n) => n === 'package.json')];
  return (file) => {
    for (const dirs of levels) {
      for (let d = path.posix.dirname(file); ; d = path.posix.dirname(d)) {
        if (dirs.has(d)) return d;
        if (d === '.') break;
      }
    }
    return '.';
  };
}

function matcher(pattern) {
  const magic = pattern.search(MAGIC);
  const fixed = (magic < 0 ? pattern : pattern.slice(0, magic)).toLowerCase();
  return (file) => file.toLowerCase().startsWith(fixed) && path.posix.matchesGlob(file, pattern);
}

const UNREAD = 'máy không đọc được mẫu của import.meta.glob này nên chưa biết nó kéo theo tệp nào. Viết mẫu thẳng bằng chuỗi bắt đầu bằng ./ hoặc ../ thì máy kiểm được';

/**
 * Trả { edges, notes }. edges: Map(tệp -> [{ module, resolved, line, glob: true }]), cùng dạng với cạnh import
 * của công cụ quét. notes: những chỗ không đọc được, để người xem.
 */
export function globEdges({ root, files }) {
  const edges = new Map();
  const notes = [];
  const viteRootOf = viteRootFinder(files);
  for (const file of files) {
    const abs = path.join(root, file);
    if (!(isJs(file) || isMarkup(file)) || !fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    if (!text.includes('glob')) continue;
    const found = new Map();
    for (const { at, patterns, base } of readCalls(text, isMarkup(file))) {
      const viteRoot = viteRootOf(file);
      const own = escape(path.posix.dirname(file));
      const dir = !base ? own : base.startsWith('/') ? join(escape(viteRoot), base) : join(own, base);
      const rules = patterns?.map(({ value, at: where }) => {
        const negative = value.startsWith('!');
        return { value, negative, line: lineAt(text, where), pattern: absolutePattern(negative ? value.slice(1) : value, { dir, viteRoot }) };
      });
      if (!rules || rules.some((r) => r.pattern === null)) notes.push({ file, line: lineAt(text, at), message: UNREAD });
      const readable = (rules ?? []).filter((r) => r.pattern !== null).map((r) => ({ ...r, matches: matcher(r.pattern) }));
      const excluded = readable.filter((r) => r.negative);
      for (const { value, line, matches } of readable.filter((r) => !r.negative)) {
        const hits = files.filter((f) => f !== file && matches(f));
        if (!hits.length && value.startsWith('/')) {
          notes.push({ file, line, message: `mẫu "${value}" của import.meta.glob không khớp tệp nào; nếu gốc của Vite không phải "${viteRoot}" thì máy chưa kiểm được mẫu này` });
        }
        for (const resolved of hits) {
          if (!found.has(resolved) && !excluded.some((r) => r.matches(resolved))) found.set(resolved, { module: value, resolved, line, glob: true });
        }
      }
    }
    if (found.size) edges.set(file, [...found.values()]);
  }
  return { edges, notes };
}
