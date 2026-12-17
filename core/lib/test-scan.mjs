// Đọc tĩnh tệp test JS/TS: có những test nào, test nào bị bỏ qua, so sánh những gì.
// Hiểu cách gọi của Vitest, Jest, Playwright và node:test.
import { lineAt, splitSource } from './source.mjs';

const MODIFIERS = 'only|skip|todo|fixme|skipIf|runIf|concurrent|sequential|serial|fails|each|for';
const HEAD = new RegExp(`(?<![\\w$.])(it|test|xit|xtest|fit|describe|suite|xdescribe|fdescribe|t\\s*\\.\\s*test)((?:\\s*\\.\\s*(?:${MODIFIERS})\\b)*)\\s*(?=[(\`<])`, 'g');
const MORE_MODIFIERS = new RegExp(`\\s*((?:\\.\\s*(?:${MODIFIERS})\\b\\s*)+)(?=[(\`<])`, 'y');
const OPTIONS = /\s*,\s*\{([^{}]*)\}/y;
const OPTION_SKIP = /(?:^|,)\s*(skip|only|todo)\s*(?=$|,|:\s*(?!false\b|undefined\b|\s))/g;
const SKIP_IN_BODY = /(?<![\w$.])(?:t|ctx|context|this)\s*\.\s*(skip|todo)\s*\(/g;
const ASSERTION = /(?<![\w$.])(?:(?:expect|assert|t\s*\.\s*assert)(?:\s*\.\s*\w+)*|expectTypeOf|assertType)\s*(?:<[^()]*>\s*)?\(/g;
const CHAIN = /\s*\.\s*\w+\s*/y;
const SKIPPING = new Set(['skip', 'only', 'todo', 'fixme', 'skipIf', 'runIf']);

const squash = (s) => s.replace(/\s+/g, ' ').replace(/\s*\.\s*(?=\w)/g, '.').trim();

function stickyMatch(re, text, at) {
  re.lastIndex = at;
  return re.exec(text);
}

/** Vị trí ngay sau dấu đóng ứng với dấu mở ở at; không thấy thì hết tệp. */
function closeOf(code, at) {
  const [open, close] = { '(': '()', '[': '[]', '{': '{}' }[code[at]];
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close && --depth === 0) return i + 1;
  }
  return code.length;
}

const skipSpace = (code, at) => { let i = at; while (/\s/.test(code[i] ?? '')) i++; return i; };

/** Từ sau tên hàm, đi qua .each(bảng), .skipIf(điều kiện) tới lời gọi cuối. Không phải lời gọi test thì null. */
function readCall(code, text, at, first) {
  const modifiers = first.match(/\w+/g) ?? [];
  let table = null;
  let i = at;
  for (;;) {
    const isTable = ['each', 'for'].includes(modifiers.at(-1));
    if (code[i] === '<') {
      if (!isTable) return null;
      i = code.indexOf('(', i);
      if (i < 0) return null;
    }
    const start = i;
    const end = code[i] === '`' ? code.indexOf('`', i + 1) + 1 : closeOf(code, i);
    if (!end) return null;
    const more = stickyMatch(MORE_MODIFIERS, code, end);
    const next = skipSpace(code, end);
    const takesArgument = isTable || ['skipIf', 'runIf'].includes(modifiers.at(-1));
    if (!takesArgument || (!more && code[next] !== '(')) return { modifiers, table, start, end };
    if (isTable) table = [start, end];
    if (more) modifiers.push(...more[1].match(/\w+/g));
    i = more ? end + more[0].length : next;
    if (text[i] === undefined) return null;
  }
}

/** Nội dung bảng .each. Bảng để trong biến thì lấy giá trị khai trong cùng tệp. */
function tableText(code, text, [start, end]) {
  const raw = text.slice(start, end);
  const name = raw.match(/^\(\s*([\w$]+)\s*\)$/)?.[1];
  const declared = name && new RegExp(`\\b(?:const|let|var)\\s+${name.replaceAll('$', '\\$')}\\b[^=;]*=\\s*(?=[[{(])`).exec(code);
  if (!declared) return squash(raw);
  const from = declared.index + declared[0].length;
  return squash(text.slice(from, closeOf(code, from)));
}

function readTitle(code, text, callStart) {
  const from = skipSpace(code, callStart + 1);
  const quoted = /["'`]/.test(code[from] ?? '');
  const end = quoted ? code.indexOf(code[from], from + 1) : code.slice(from).search(/[,)]/) + from;
  return { title: squash(text.slice(quoted ? from + 1 : from, end)), end: quoted ? end + 1 : end };
}

function readAssertions(code, text, start, end) {
  const found = [];
  ASSERTION.lastIndex = start;
  for (let m = ASSERTION.exec(code); m && m.index < end; m = ASSERTION.exec(code)) {
    let at = closeOf(code, ASSERTION.lastIndex - 1);
    for (let c = stickyMatch(CHAIN, code, at); c; c = stickyMatch(CHAIN, code, at)) {
      at += c[0].length;
      if (code[at] === '(') at = closeOf(code, at);
    }
    found.push(squash(text.slice(m.index, at)));
    ASSERTION.lastIndex = at;
  }
  return found;
}

/**
 * Trả { tests, groups, skips }.
 * tests, groups (describe): { title, line, table, assertions }; table là null nếu không dùng .each.
 * skips: { line, kind, title }, gồm cả describe.
 */
export function readTests(text) {
  const { code } = splitSource(text);
  const tests = [];
  const groups = [];
  const skips = [];
  for (const m of code.matchAll(HEAD)) {
    if (/\bfunction\s*\*?\s*$/.test(code.slice(Math.max(0, m.index - 20), m.index))) continue;
    const call = readCall(code, text, m.index + m[0].length, m[2]);
    if (!call) continue;
    const line = lineAt(text, m.index);
    const { title, end } = readTitle(code, text, call.start);
    const isGroup = /describe|suite/.test(m[1]);
    (isGroup ? groups : tests).push({
      title, line,
      table: call.table && tableText(code, text, call.table),
      assertions: isGroup ? [] : readAssertions(code, text, call.start, call.end),
    });
    const kinds = call.modifiers.filter((k) => SKIPPING.has(k));
    if (m[1][0] === 'x') kinds.push('skip');
    if (m[1][0] === 'f') kinds.push('only');
    const options = stickyMatch(OPTIONS, code, end);
    if (options) kinds.push(...[...options[1].matchAll(OPTION_SKIP)].map((o) => o[1]));
    skips.push(...kinds.map((kind) => ({ line, kind, title })));
  }
  for (const m of code.matchAll(SKIP_IN_BODY)) {
    const line = lineAt(text, m.index);
    skips.push({ line, kind: m[1], title: text.split('\n')[line - 1].trim() });
  }
  return { tests, groups, skips };
}
