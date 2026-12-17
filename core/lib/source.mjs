// Đọc mã nguồn ở mức chữ, không cần trình biên dịch: tách mã, chú thích và nội dung chuỗi.
// Đủ để đếm và tìm, không phải bộ phân tích cú pháp đầy đủ. Chỗ mơ hồ (chữ trong JSX) thì
// chỉ lệch trong phạm vi một dòng.
const JS_FILE = /\.[cm]?[jt]sx?$/;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|php|rb|vue|svelte|css|scss|sql)$/;
const MARKUP_FILE = /\.(?:vue|svelte|astro)$/;

export const isJs = (path) => JS_FILE.test(path);
export const isSource = (path) => SOURCE_FILE.test(path);
export const isMarkup = (path) => MARKUP_FILE.test(path);

// Dấu "/" đứng sau những thứ này là mở regex, không phải phép chia. Sau "<" là thẻ đóng của JSX.
const BEFORE_REGEX = /^[(,=:[!&|?{;+\-*%~^>]?$/;
const WORD_BEFORE_REGEX = /(?:^|[^\w$.])(?:return|typeof|case|in|of|do|else|void|delete|throw|new|await|yield|instanceof)$/;

// x! của TypeScript, x++ và x-- là hết một giá trị, "/" theo sau là phép chia.
const ENDS_VALUE = /(?:[\w$)\]]!|\+\+|--)$/;

function startsRegex(text, last) {
  if (ENDS_VALUE.test(text.slice(Math.max(0, last - 1), last + 1))) return false;
  return BEFORE_REGEX.test(text[last] ?? '') || WORD_BEFORE_REGEX.test(text.slice(Math.max(0, last - 11), last + 1));
}

/** Vị trí ngay sau dấu nháy đóng; -1 nếu không đóng trong cùng dòng. */
function quoteEnd(text, start) {
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i += text[i + 1] === '\r' && text[i + 2] === '\n' ? 2 : 1; continue; }
    if (c === '\n' || c === '\r') return -1;
    if (c === text[start]) return i + 1;
  }
  return -1;
}

function regexEnd(text, start) {
  let inClass = false;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || c === '\r') return -1;
    if (c === '\\') i++;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i + 1;
  }
  return -1;
}

/** Đi hết một đoạn chữ của template, dừng ở dấu đóng hoặc ở "${". */
function templatePart(text, start) {
  for (let i = start; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '`') return { end: i, opens: false };
    else if (text[i] === '$' && text[i + 1] === '{') return { end: i, opens: true };
  }
  return null;
}

function scan(text, markup) {
  const strings = [];
  const comments = [];
  const outer = []; // độ sâu ngoặc nhọn bên ngoài của từng "${" đang mở
  let depth = 0;
  let last = -1; // vị trí ký tự mã gần nhất, để đoán regex hay phép chia
  let i = 0;
  const template = (from) => {
    const part = templatePart(text, from);
    if (!part) return false;
    strings.push([from, part.end]);
    if (part.opens) { outer.push(depth); depth = 0; }
    i = part.end + (part.opens ? 2 : 1);
    last = i - 1;
    return true;
  };
  const comment = (close) => {
    const at = text.indexOf(close, i + 2);
    const end = at < 0 ? text.length : at + close.length;
    comments.push([i, end]);
    i = end;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      let end = i;
      while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
      comments.push([i, end]);
      i = end;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') { comment('*/'); continue; }
    if (markup && text.startsWith('<!--', i)) { comment('-->'); continue; }
    if (c === '"' || c === "'" || c === '/') {
      const end = c !== '/' ? quoteEnd(text, i) : startsRegex(text, last) ? regexEnd(text, i) : -1;
      if (end > 0) { strings.push([i + 1, end - 1]); last = end - 1; i = end; continue; }
    }
    if (c === '`' && template(i + 1)) continue;
    if (c === '{') depth++;
    else if (c === '}') {
      if (depth === 0 && outer.length) {
        depth = outer.pop();
        if (template(i + 1)) continue;
      } else if (depth > 0) depth--;
    }
    if (!/\s/.test(c)) last = i;
    i++;
  }
  return { strings, comments };
}

const blank = (s) => s.replace(/[^\r\n]/g, ' ');

/**
 * Trả { code, comments, ranges }, hai chuỗi đầu dài đúng bằng text nên vị trí giữ nguyên.
 * code: bỏ trắng chú thích và nội dung chuỗi (giữ dấu nháy). comments: bỏ trắng mọi thứ khác.
 * ranges: [đầu, cuối) của từng chú thích.
 */
export function splitSource(text, { markup = false } = {}) {
  const { strings, comments } = scan(text, markup);
  let code = '';
  let only = '';
  let at = 0;
  for (const [start, end, isComment] of [...strings, ...comments.map((r) => [...r, true])].sort((a, b) => a[0] - b[0])) {
    code += text.slice(at, start) + blank(text.slice(start, end));
    only += blank(text.slice(at, start)) + (isComment ? text.slice(start, end) : blank(text.slice(start, end)));
    at = end;
  }
  return { code: code + text.slice(at), comments: only + blank(text.slice(at)), ranges: comments };
}

/** Số dòng (từ 1) của một vị trí. */
export function lineAt(text, index) {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < index; i = text.indexOf('\n', i + 1)) line++;
  return line;
}
