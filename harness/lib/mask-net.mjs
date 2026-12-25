// Lưới thứ hai của lớp che: đi theo câu lệnh có tên nhạy cảm và che chuỗi trông như mật khẩu, hay chuỗi ở chỗ chắc chắn là giá trị
// (mặc định, vế so, cột của INSERT). Tách chữ thô, không phân tích cú pháp, nên vẫn có cách viết nó không thấy.
import { literalAt, literalSpans } from './mask-literal.mjs';
import { isAboutSecret, isSecretName, isWeakName, keepValue, looksPassword, wordsOf } from './mask-words.mjs';
import { isJs } from './source.mjs';

const MAX_TOKENS = 60;
const MAX_CHARS = 600;
const MAX_LINES = 8;

const HASH = /\.(?:py|rb|sh|bash|zsh|ya?ml|toml|ps1|conf|ini|php|tf)$|(?:^|\/)(?:Dockerfile[^/]*|Makefile)$/i;
const TEMPLATE = /\.(?:vue|svelte|astro)$/i;
const WORD = /[\p{L}_$][\p{L}\p{M}\p{N}_$-]*|\d[\w.]*/uy;
const OPERATOR = /=>|[=!]==?|\?\?=?|\|\|=?|&&|\?[:.]|[:+.]=|<<|::|->|[^\s]/uy;
const JOINS = new Set(['=', ':', ':=', '=>', '+', '+=', '.', '.=', '?', '?.', '?:', '??', '??=', '||', '||=', '|', '&&', '(', '[', '{', ',', ')', ']', '->', '==', '===', '!=', '!==']);

/** Tách thành { k: s (chuỗi) | n (chữ, số) | p (dấu) | l (xuống dòng), v, from, to, inside: ngoặc đang bao }. */
function lex(text, file) {
  const tokens = [];
  const open = []; // ngoặc đang mở; '${' là chỗ chèn trong chuỗi nháy ngược
  const templates = isJs(file) || TEMPLATE.test(file);
  let broken = false; // có dấu ` không đóng: từ đó coi nó là chữ thường
  let i = 0;
  const push = (k, from, to, more) => tokens.push({ k, v: text.slice(from, to), from, to, inside: open.at(-1) ?? '', ...more });
  /** Phần chữ của chuỗi nháy ngược, tới ` hoặc ${. */
  const chunk = (from) => {
    for (let j = from; j < text.length; j++) {
      if (text[j] === '\\') j++;
      else if (text[j] === '`' || text.startsWith('${', j)) {
        push('s', from, j, { kind: '`', part: text[j] !== '`' || text[from - 1] !== '`' });
        if (text[j] === '`') return j + 1;
        push('p', j, j + 2);
        open.push('${');
        return j + 2;
      }
    }
    broken = true;
    return from;
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') { push('l', i, i + 1); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (text.startsWith('/*', i)) { const end = text.indexOf('*/', i + 2); i = end < 0 ? i + 2 : end + 2; continue; }
    if ((text.startsWith('//', i) && !HASH.test(file)) || (c === '#' && HASH.test(file) && /\s|^$/.test(text[i - 1] ?? ''))) {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
      continue;
    }
    if (c === '`' && templates && !broken) { i = chunk(i + 1); continue; }
    if (/["'`]/.test(c) && !(c === '`' && broken) && !/\w'\w/.test(text.slice(i - 1, i + 2))) {
      const lit = literalAt(text, i);
      if (lit) { push('s', lit.from, lit.to, { kind: c }); i = lit.end; continue; }
      if (c === '`') broken = true;
    }
    WORD.lastIndex = i;
    const word = WORD.exec(text)?.[0];
    if (word) { push('n', i, i + word.length); i += word.length; continue; }
    OPERATOR.lastIndex = i;
    const op = OPERATOR.exec(text)?.[0] ?? c;
    if (/^[)\]}]$/.test(op)) {
      const was = open.pop();
      push('p', i, i + 1);
      i += 1;
      if (was === '${' && op === '}') i = chunk(i);
      continue;
    }
    push('p', i, i + op.length);
    if (/^[([{]$/.test(op)) open.push(op);
    i += op.length;
  }
  return tokens;
}

const DEFAULT_CALL = /^(?:default|defaultTo|defaultValue|withDefault|unwrap_or|or_else|orElse|getOrElse|byte|SecretStr)$/;
const DEFAULT_KEY = /^(?:default|defaultValue|initialValue|fallback)$/;
const VALUE_KEY = /^(?:value|default|defaultValue|initialValue|content)$/i;
const NAMING_KEY = /^(?:name|type|id|key|label|field|autocomplete)$/i;
/** Hàm nối máy chủ quen thuộc: vị trí tham số là mật khẩu, tính từ 0. */
const ARGUMENT = { PDO: 2, mysqli: 2, mysqli_connect: 2, ftp_login: 2, imap_open: 2, getConnection: 2, NetworkCredential: 1, createHmac: 1,HTTPBasicAuth: 1, UsernamePasswordCredentials: 1 };
const COMPARE = /^[=!]==?$/;
const isP = (t, ...values) => t?.k === 'p' && values.includes(t.v);
/** "token" trong bộ tách chữ là một chữ của ngôn ngữ, nên so nó với "if" không phải so mật khẩu. */
const isTokenName = (name) => /^tokens?$/.test(wordsOf(name).at(-1) ?? '');
const isLabel = (v) => v.length <= 40 && v.trim().split(/\s+/).length <= 3 && !looksPassword(v) && isSecretName(v);

/** Các đoạn cần che trong tệp. late(): đã quá giờ chưa. */
export function netSpans(text, file, options, late) {
  const tokens = lex(text, file);
  const spans = [];
  const real = (at, step) => { let i = at + step; while (tokens[i]?.k === 'l') i += step; return i; };
  const next = (at) => tokens[real(at, 1)];
  const prev = (at) => tokens[real(at, -1)];
  const isKey = (at) => isP(next(at), ':', '=>') && isP(prev(at), '{', ',');
  const hide = (t, name) => { if (t?.k === 's' && !t.part) spans.push(...literalSpans(text, t, name, options)); };
  const hideLikely = (t, name) => {
    if (t.k === 's' && looksPassword(t.v) && !keepValue(t.v, { ...options, name })) spans.push({ from: t.from, to: t.to });
  };

  /** Chỗ này chắc chắn là giá trị của tên, không cần nhìn hình dạng chuỗi. */
  const isSure = (at, depth, state) => {
    const i = real(at, -1);
    const [before, earlier] = [tokens[i], prev(i)];
    if (!before) return false;
    if (state.block !== null && depth > state.block) return !(isP(before, ':', '=>') && isAboutSecret(earlier?.v ?? ''));
    if (depth <= 0 && !state.passed) {
      if (isP(before, '=', ':=')) return state.equals === 1;
      if (isP(before, '??', '||', '?:', '??=', '||=') || (before.k === 'n' && before.v === 'or')) return true;
      if (state.choice && isP(before, '?', ':')) return true;
    }
    if (depth <= 1 && isP(before, '(') && DEFAULT_CALL.test(earlier?.v ?? '')) return true;
    if (depth <= 2 && isP(before, ':', '=') && DEFAULT_KEY.test(earlier?.v ?? '')) return true;
    if (isP(before, '{') && isP(earlier, ')')) return true;
    return before.k === 'n' && /^ConvertTo-SecureString$/i.test(before.v);
  };
  const opensValue = (at) => {
    const before = prev(at);
    if (isP(before, ')')) return next(at)?.k === 's' && isP(tokens[real(real(at, 1), 1)], '}');
    return before?.k === 'p' ? before.v !== '=>' && before.v !== '}' : /^(?:return|do)$/.test(before?.v ?? '') || /^[A-Z]/.test(before?.v ?? '');
  };

  const follow = (start, name) => {
    // passed: đã qua một dấu phẩy, tức sang tham số khác. equals: số dấu gán; chuỗi đứng trước như type="password" thì dấu gán sau là của thứ khác.
    const state = { block: null, choice: false, passed: false, equals: tokens[start].k === 'n' ? 0 : 9 };
    const about = isAboutSecret(name);
    let depth = 0;
    let assigned = false;
    let generic = 0;
    let lines = 0;
    for (let i = start + 1; i < tokens.length && i - start <= MAX_TOKENS && tokens[i].from - tokens[start].to <= MAX_CHARS; i++) {
      const t = tokens[i];
      if (t.k === 'l') {
        if (++lines > MAX_LINES || (depth <= 0 && !JOINS.has(prev(i)?.v) && !(next(i)?.k === 'p' && /^[?:.|&+=)\]]/.test(next(i).v)))) return;
      } else if (t.k === 's') {
        if (isKey(i)) continue;
        if (!about && isSure(i, depth, state)) hide(t, name); else hideLikely(t, name);
      } else if (isP(t, '(', '[', '{', '${')) {
        if (t.v === '{' && !opensValue(i)) return;
        if (state.block === null && depth <= 0 && isP(prev(i), '=') && assigned && t.v !== '(') state.block = depth;
        depth++;
      } else if (isP(t, ')', ']', '}')) {
        depth--;
        if (depth < 0 && t.v === '}') return;
        if (state.block !== null && depth <= state.block) state.block = null;
      } else if (depth <= 0) {
        if (isP(t, '<', '>')) generic += t.v === '<' ? 1 : -1; // Record<string, string>: dấu phẩy trong này chưa hết câu
        if (isP(t, ';') || (isP(t, ',') && generic <= 0 && (/^(?:\{|\$\{|)$/.test(t.inside) || assigned))) return;
        if (isP(t, '?')) state.choice = assigned; // password ? "a" : "b": tên là điều kiện, không phải nơi nhận
        if (isP(t, ',') && generic <= 0) state.passed = true;
        if (isP(t, '=', ':=')) state.equals++;
        if (isP(t, '=', ':', ':=')) assigned = true;
      }
    }
  };

  /** { value: "…", name: "password" } hay <input value="…" name="password">: giá trị đứng ở phía nào của tên cũng được. */
  const besides = (start, name) => {
    const key = real(start, -1);
    if (!isP(tokens[key], ':', '=') || !NAMING_KEY.test(prev(key)?.v ?? '')) return;
    for (const step of [-1, 1]) {
      for (let i = start + step, n = 0, depth = 0; tokens[i] && n < 40; i += step, n++) {
        const t = tokens[i];
        if (isP(t, '{', '}', '(', ')')) { depth += isP(t, ...(step > 0 ? ['{', '('] : ['}', ')'])) ? 1 : -1; if (depth < 0) break; }
        if (isP(t, '<', '>', ';')) break;
        if (depth === 0 && t.k === 's' && isP(prev(i), ':', '=') && VALUE_KEY.test(prev(real(i, -1))?.v ?? '')) hide(t, name);
      }
    }
  };

  /** switch (password) { case "…": } */
  const cases = (start, name) => {
    if (!isP(next(start), ')') || !isP(tokens[real(real(start, 1), 1)], '{')) return;
    if (!tokens.slice(Math.max(0, start - 8), start).some((t) => t.v === 'switch')) return;
    for (let i = start, depth = 0, n = 0; tokens[i] && n < 200; i++, n++) {
      if (isP(tokens[i], '{')) depth++;
      if (isP(tokens[i], '}') && --depth === 0) return;
      if (tokens[i].k === 's' && prev(i)?.v === 'case') (isTokenName(name) || isAboutSecret(name) ? hideLikely : hide)(tokens[i], name);
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    if (i % 200 === 0 && late()) return { spans, unsure: true };
    const t = tokens[i];
    if (t.k === 's') {
      if (COMPARE.test(next(i)?.v ?? '')) { // "…" === user.password
        let j = real(real(i, 1), 1);
        while (tokens[j]?.k === 'n' && isP(tokens[j + 1], '.', '?.')) j += 2;
        const name = tokens[j]?.k === 'n' ? tokens[j].v : '';
        if (isSecretName(name)) (isTokenName(name) || isAboutSecret(name) ? hideLikely : hide)(t, name);
      }
      if (/^-p\S{4,}$/.test(t.v) && tokens.slice(Math.max(0, i - 12), i).some((x) => x.k === 's' && /^(?:mysql|mariadb)/.test(x.v)) && !keepValue(t.v.slice(2), options)) spans.push({ from: t.from + 2, to: t.to });
      if (isLabel(t.v)) { follow(i, t.v); besides(i, t.v); }
    } else if (t.k === 'n') {
      if (isSecretName(t.v)) { follow(i, t.v); cases(i, t.v); }
      else if (isWeakName(t.v) && isP(next(i), ':', '=', ':=')) {
        const value = tokens[real(real(i, 1), 1)];
        if (value?.k === 's' && /^\d{4,}$/.test(value.v)) spans.push({ from: value.from, to: value.to });
        else if (value) hideLikely(value, t.v);
      }
      if (Object.hasOwn(ARGUMENT, t.v) && isP(next(i), '(')) {
        for (let j = real(i, 1) + 1, depth = 0, arg = 0; tokens[j] && j - i < MAX_TOKENS && depth >= 0; j++) {
          if (isP(tokens[j], '(', '[', '{')) depth++;
          else if (isP(tokens[j], ')', ']', '}')) depth--;
          else if (depth === 0 && isP(tokens[j], ',')) arg++;
          else if (depth === 0 && arg === ARGUMENT[t.v]) hide(tokens[j], '');
        }
      }
    }
  }
  return { spans: [...spans, ...insertSpans(text, options)], unsure: false };
}

/** INSERT INTO users (email, password) VALUES ('…', '…'): che đúng ô của cột mật khẩu, ở mọi dòng giá trị. */
function insertSpans(text, options) {
  const spans = [];
  for (const m of text.matchAll(/\bINSERT\s+(?:IGNORE\s+)?INTO\s+[^\s()]{1,200}\s*\(([^()]{1,2000})\)\s*VALUES\s*(?=\()/gi)) {
    const columns = m[1].split(',').map((c) => c.trim());
    if (!columns.some(isSecretName)) continue;
    let [depth, column] = [0, 0];
    for (let i = m.index + m[0].length; i < Math.min(text.length, m.index + 50_000); i++) {
      const c = text[i];
      if (c === "'") {
        let end = i + 1;
        while (end < text.length && (text[end] !== "'" || text[end + 1] === "'")) end += text[end] === "'" ? 2 : 1;
        const span = { from: i + 1, to: end, kind: "'" };
        const body = text.slice(span.from, end);
        // '" + bien + "': phần giữa là phép nối của ngôn ngữ ngoài, phải để Codex thấy.
        if (depth > 0 && isSecretName(columns[column] ?? '') && !/^["`]/.test(body)) spans.push(...literalSpans(text, span, columns[column], options));
        i = end;
      } else if (c === '(') { if (depth++ === 0) column = 0; } else if (c === ')') depth--;
      else if (c === ',' && depth === 1) column++;
      else if (depth === 0 && !/[\s,]/.test(c)) break;
      if (depth < 0) break;
    }
  }
  return spans;
}
