// Đọc tĩnh tệp test JS/TS: có những test nào, test nào bị bỏ qua, so sánh những gì.
// Hiểu cách gọi của Vitest, Jest, Playwright và node:test.
import { lineAt, splitSource } from './source.mjs';

const MODIFIERS = 'only|skip|todo|fixme|skipIf|runIf|concurrent|sequential|serial|fails|failing|each|for';
const HEAD = new RegExp(`(?<![\\w$.])(it|test|xit|xtest|fit|describe|suite|xdescribe|fdescribe|t\\s*\\.\\s*test)((?:\\s*\\.\\s*(?:${MODIFIERS})\\b)*)\\s*(?=[(\`<])`, 'g');
const MORE_MODIFIERS = new RegExp(`\\s*((?:\\.\\s*(?:${MODIFIERS})\\b\\s*)+)(?=[(\`<])`, 'y');
const OPTIONS = /\s*,\s*\{([^{}]*)\}/y;
const OPTION_SKIP = /(?:^|,)\s*(skip|only|todo|fails)\s*(?=$|,|:\s*(?!false\b|undefined\b|\s))/g;
const CONTEXT_NAMES = ['t', 'ctx', 'context', 'this'];
// Tên tham số đầu của hàm test, ví dụ (c) => …, c => …, function (c) { … }.
const FIRST_PARAM = /\s*,\s*(?:async\s*)?(?:function\s*[\w$]*\s*)?\(?\s*([\w$]+)\s*(?:[:,][^()]*)?\)?\s*(?:=>|\{)/y;
// { skip } hay { skip: tênKhác } được tách ra ở tham số của hàm, hoặc từ một biến.
const DESTRUCTURED = [/\{([^{}]*)\}[^(){}]*\)\s*(?::[^=(){}]*)?(?:=>|\{)/g, /\b(?:const|let|var)\s*\{([^{}]*)\}\s*(?::[^=]*)?=/g];
const ASSERTION = /(?<![\w$.])(?:(?:expect|assert|t\s*\.\s*assert)(?:\s*\.\s*\w+)*|expectTypeOf|assertType)\s*(?:<[^()]*>\s*)?\(/g;
// Cả lời gọi chỉ có tên test, hoặc hàm cuối cùng có thân rỗng (có thể kèm thời hạn ở sau).
const EMPTY_CALL = /^\(\s*(["'`])\s*\1\s*,?\s*\)$|^\(\s*(["'`])\s*\2\s*,\s*(?:\{[^{}]*\}\s*,\s*)?(?:async\s*)?(?:function\s*[\w$]*\s*)?(?:\([^()]*\)|[\w$]+)\s*(?:=>\s*)?\{\s*\}\s*(?:,[^()]*)?\)$/;
const CHAIN = /\s*\.\s*\w+\s*/y;
const SKIPPING = new Set(['skip', 'only', 'todo', 'fixme', 'skipIf', 'runIf', 'fails', 'failing']);

// Lời gọi .skip( … trên bất cứ thứ gì (tên khác, namespace, test.extend(), (test), test?.): trong tệp test
// mà tham số đầu là tên test thì là bỏ qua. skipIf, runIf thì nhận điều kiện rồi gọi tiếp. skip(10) của luồng thì không.
const LOOSE_CALL = /(?<!\.)\??\.\s*(skip|only|todo|fixme|fails|failing|skipIf|runIf)\s*(?:\?\.\s*)?\(/g;
// { skip: true } viết thẳng ở đâu trong tệp test cũng tính: lồng trong tùy chọn hay để trong biến đều vậy.
const LOOSE_OPTION = /(?<![\w$.])(skip|only|todo)\s*:\s*true\b/g;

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
  // Chuỗi viết thẳng: không ghép, không chèn biến. "${" còn nguyên trong code vì nó không thuộc nội dung chuỗi.
  const literal = quoted && !code.slice(from, end).includes('${') && code[skipSpace(code, end + 1)] === ',';
  return { title: squash(text.slice(quoted ? from + 1 : from, end)), end: quoted ? end + 1 : end, literal };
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

const literal = (name) => name.replaceAll('$', '\\$');

/** Vị trí các lời gọi ctx.skip(), ctx.todo() trong một đoạn mã, với name là tên của ctx. */
function contextSkips(code, name, start = 0, end = code.length) {
  const re = new RegExp(`(?<![\\w$.])${literal(name)}\\s*\\.\\s*(skip|todo)\\s*\\(`, 'g');
  return [...code.slice(start, end).matchAll(re)].map((m) => [start + m.index, m[1]]);
}

/** Hết khối đang chứa vị trí at: gặp dấu đóng mà không có dấu mở tương ứng. */
function blockEnd(code, at) {
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    if ('([{'.includes(code[i])) depth++;
    else if (')]}'.includes(code[i]) && --depth < 0) return i;
  }
  return code.length;
}

/** Lời gọi skip() khi skip được tách ra từ tham số của test, chỉ tìm trong phạm vi của tên đó. */
function destructuredSkips(code) {
  const found = [];
  for (const m of DESTRUCTURED.flatMap((re) => [...code.matchAll(re)])) {
    for (const [, kind, alias] of m[1].matchAll(/(?:^|,)\s*(skip|todo)\s*(?::\s*([\w$]+)\s*)?(?=,|$)/g)) {
      const from = m.index + m[0].length;
      const scope = code.slice(from, blockEnd(code, from));
      const calls = scope.matchAll(new RegExp(`(?<![\\w$.])${literal(alias ?? kind)}\\s*\\(`, 'g'));
      found.push(...[...calls].map((c) => [from + c.index, kind]));
    }
  }
  return found;
}

const POSTGRES_URL = 'process.env.DATABASE_URL_TEST';
const ENV_CHOICE = /^process\.env\.\w+(?:\s*(?:\?\?|\|\|)\s*process\.env\.\w+)*$/;

/**
 * skipIf(!url) hoặc runIf(url), với url là DATABASE_URL_TEST hay một biến lấy từ nó. --full chạy test
 * Postgres khi đã đặt đúng biến này, nên test viết vậy chỉ chờ chứ không bị bỏ qua.
 */
export function waitsForPostgres(text, { kind, line }) {
  const condition = new RegExp(`\\.${kind}\\(\\s*${{ skipIf: '!', runIf: '' }[kind] ?? '(?!)'}\\s*([\\w.]+)\\s*\\)`).exec(text.split('\n')[line - 1])?.[1];
  if (!condition || condition === POSTGRES_URL) return Boolean(condition);
  const value = new RegExp(`^const ${condition.replaceAll('.', '\\.')}\\s*=\\s*([^;\\n]+);?\\s*$`, 'm').exec(text)?.[1].trim() ?? '';
  return ENV_CHOICE.test(value) && value.split(/\s*(?:\?\?|\|\|)\s*/).includes(POSTGRES_URL);
}

/** Viết test['skip'] thành test.skip, giữ nguyên độ dài để số dòng và vị trí không lệch. */
const plainMembers = (text) => text.replace(/(?<=\b(?:it|test|describe|suite)(?:\.\w+)*)\[(['"`])(\w+)\1\]/g, '.$2   ');

/** Có test, describe, hoặc ít nhất một expect (test gọi qua hàm bọc riêng như dbTest). */
export function hasTests(text) {
  const { tests, groups } = readTests(text);
  return tests.length + groups.length > 0 || /(?<![\w$.])expect\s*\(/.test(splitSource(text).code);
}

/**
 * Trả { tests, groups, skips }.
 * tests, groups (describe): { title, literal, line, lastLine, table, assertions, empty }; table là null nếu không
 * dùng .each, empty là không có thân hàm hoặc thân chỉ có chú thích, literal là tên là một chuỗi viết thẳng.
 * skips: { line, kind, title }, gồm cả describe.
 */
export function readTests(raw) {
  const text = plainMembers(raw);
  const { code } = splitSource(text);
  const tests = [];
  const groups = [];
  const skips = [];
  const inBody = new Map([...CONTEXT_NAMES.flatMap((name) => contextSkips(code, name)), ...destructuredSkips(code)]);
  for (const m of code.matchAll(HEAD)) {
    if (/\bfunction\s*\*?\s*$/.test(code.slice(Math.max(0, m.index - 20), m.index))) continue;
    const call = readCall(code, text, m.index + m[0].length, m[2]);
    if (!call) continue;
    const line = lineAt(text, m.index);
    const { title, end, literal: plain } = readTitle(code, text, call.start);
    const isGroup = /describe|suite/.test(m[1]);
    (isGroup ? groups : tests).push({
      title, line, literal: plain, lastLine: lineAt(text, call.end - 1),
      table: call.table && tableText(code, text, call.table),
      assertions: isGroup ? [] : readAssertions(code, text, call.start, call.end),
      empty: EMPTY_CALL.test(code.slice(call.start, call.end)),
    });
    const kinds = call.modifiers.filter((k) => SKIPPING.has(k));
    if (m[1][0] === 'x') kinds.push('skip');
    if (m[1][0] === 'f') kinds.push('only');
    const options = stickyMatch(OPTIONS, code, end);
    if (options) kinds.push(...[...options[1].matchAll(OPTION_SKIP)].map((o) => o[1]));
    skips.push(...kinds.map((kind) => ({ line, kind, title })));
    // Với .each thì tham số đầu là dữ liệu của bảng, không phải ngữ cảnh của test.
    const param = !isGroup && !call.table && stickyMatch(FIRST_PARAM, code, end + (options?.[0].length ?? 0));
    if (param) for (const [at, kind] of contextSkips(code, param[1], call.start, call.end)) inBody.set(at, kind);
  }
  for (const [at, kind] of inBody) {
    const line = lineAt(text, at);
    skips.push({ line, kind, title: text.split('\n')[line - 1].trim() });
  }
  const seen = new Set(skips.map((s) => `${s.line} ${s.kind}`));
  for (const s of looseSkips(code, text)) {
    if (!seen.has(`${s.line} ${s.kind}`)) skips.push(s);
    seen.add(`${s.line} ${s.kind}`);
  }
  return { tests, groups, skips };
}

/** Các dạng bỏ qua mà HEAD không nhận ra vì đứng sau tên lạ: xem LOOSE_CALL, LOOSE_OPTION. */
function looseSkips(code, text) {
  const found = [];
  const lineTitle = (at) => text.split('\n')[lineAt(text, at) - 1].trim();
  for (const m of code.matchAll(LOOSE_CALL)) {
    const open = m.index + m[0].length - 1;
    const kind = m[1];
    if (kind === 'skipIf' || kind === 'runIf') {
      if (!/[(.`]/.test(code[skipSpace(code, closeOf(code, open))] ?? '')) continue;
      found.push({ line: lineAt(text, m.index), kind, title: lineTitle(m.index) });
    } else if (/["'`]/.test(code[skipSpace(code, open + 1)] ?? '')) {
      found.push({ line: lineAt(text, m.index), kind, title: readTitle(code, text, open).title });
    }
  }
  for (const m of code.matchAll(LOOSE_OPTION)) found.push({ line: lineAt(text, m.index), kind: m[1], title: lineTitle(m.index) });
  return found;
}
