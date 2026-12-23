// Che mật khẩu viết thẳng trong code trước khi gói rời máy: chỉ thay giá trị bằng <masked>, phần còn lại giữ nguyên để vẫn soát được.
// Đọc ở mức chữ, dùng cho mọi ngôn ngữ, nên thà che thừa một nhãn còn hơn gửi đi một mật khẩu. Không lớp nào bắt hết: gitleaks vẫn quét sau.
import { bracketEnd, linePrefix, literalAt, openQuote } from './mask-literal.mjs';
import { isSecretName, keepValue, MASK } from './mask-words.mjs';
import { plainSpans } from './mask-plain.mjs';
import { isJs } from './source.mjs';

export { MASK };

const NAME = /m\p{L}\p{M}*t kh\p{L}\p{M}*u|[\p{L}_$][\p{L}\p{M}\p{N}_$-]*/giu;
const GAP = 160;
/** Gọi hay tra bằng tên: chữ trong ngoặc là tên cần tìm, không phải giá trị. */
const LOOKUP = /(?:^|[.\s])(?:get\w*|env|environ|header|headers|cookie|cookies|param|params|query|require|import|read\w*|find\w*|fetch|lookup|config|resolve|t)\s*$/i;
const VALUE_CALL = /^\??\.\s*(?:equals\w*|compare\w*|set\w*|put|concat|append|trim|toString|valueOf|value|default)\b/;
const WORD_OPERATOR = /^(?:or|and|else|then|is|eq|ne|by|as)\b/i;

/**
 * Từ cuối tên tới chỗ mở chuỗi giá trị. Trả { at, list, lookup, bare } hoặc { block: vị trí ngoặc mở } hoặc null.
 * bare: đứng sau dấu phẩy của một biến, nên chưa chắc là mật khẩu. unsure: có giá trị nhưng dạng này không che được.
 */
function valueStart(text, end, before) {
  let q = openQuote(before);
  let i = end;
  let last = null; // phép nối gần nhất, còn hiệu lực khi sau nó chỉ có khoảng trắng
  let direct = false;
  let assigned = false;
  let list = false;
  let quoted = false;
  let line = false;
  if (/["'`]/.test(text[i]) || (text[i] === '\\' && /["']/.test(text[i + 1]))) {
    quoted = true;
    if (text[i] === q) q = null;
    if (/\?\s*["'`]$/.test(before)) return null; // cond ? 'pass' : 'fail'
    i += text[i] === '\\' ? 2 : 1;
  }
  const from = i;
  // token.kind === "x" so một thuộc tính khác, không so chính mật khẩu.
  const property = () => !assigned && /(?:^|[\])])\??\.\s*[\p{L}_$]/u.test(text.slice(from, i)) && !VALUE_CALL.test(text.slice(from, i + 1));
  const set = (op, length = 1) => { last = op; direct = true; i += length; };
  while (i < Math.min(text.length, end + GAP)) {
    const c = text[i];
    const rest = text.slice(i, i + 12);
    const escaped = c === '\\' && /["']/.test(text[i + 1]);
    if (/["'`]/.test(c) || escaped) {
      if (c === q) { // hết chuỗi đang chứa tên: "token=" + "giá trị"
        const joined = /^.\s*[+.]\s*(?=["'`])/.exec(text.slice(i, i + 40));
        return direct && joined ? { at: i + joined[0].length, list: false, lookup: false, bare: false } : null;
      }
      const spaced = i > from && !text.slice(from, i).trim() && !quoted;
      if (!direct && !spaced) return null;
      const callee = text.slice(from, i).replace(/[[(]\s*$/, '');
      const lookup = (last === '(' || last === '[') && callee.trim() !== '' && !/[=:,(|?[+]\s*$/.test(callee) && (last === '[' || LOOKUP.test(callee));
      return { at: i, list, lookup, bare: last === ',' && !quoted };
    }
    if (/\s/.test(c)) {
      if (c === '\n') { if (!direct) return null; line = true; }
      i++;
      continue;
    }
    if (/^<<[~-]?[A-Z]{2}/.test(rest)) return direct ? { unsure: true } : null;
    if (line && !/^[rbfuNL@$]{1,2}["'`]/i.test(rest) && !/^[[{(+|?]/.test(rest)) return null;
    if (/^(?:===?|!==?|=~)/.test(rest)) { if (property()) return null; set('==', /^(?:={1,3}|!==?|=~)/.exec(rest)[0].length); continue; }
    if (rest.startsWith('=>')) { set('=>', 2); continue; }
    if (rest.startsWith('??') || rest.startsWith('||')) { set('||', 2); if (text[i] === '=') i++; continue; }
    if (rest.startsWith('&&') || rest.startsWith('//') || rest.startsWith('/*') || rest.startsWith('</')) return null;
    if (rest.startsWith('?.')) { i++; continue; }
    if (rest.startsWith('?:')) { assigned = true; set(':', 2); continue; }
    if (c === '=' || c === ':') { assigned = true; set(c); continue; }
    if (c === '?') { if (!assigned) return null; set('?'); continue; }
    if (c === '+' || c === '|') { set(c); continue; }
    if (c === '(') {
      if (property()) return null;
      list = true; set('('); continue;
    }
    if (c === '[') {
      if (last !== null && direct) { const at = bracketEnd(text, i); if (at < 0) return null; return { block: i, end: at }; }
      set('['); continue;
    }
    if (c === '{') return direct && (last === '=' || last === ':') ? { block: i, end: bracketEnd(text, i) } : null;
    if (c === ',') { if (last === ',') return null; list = true; set(','); continue; }
    if (c === ')') { if (!/^\)\s*(?:[!=]==?|\|\||\?\?|=[^>])/.test(rest)) return null; direct = false; i++; continue; }
    if (c === ';' || c === '}' || c === '#') return null;
    if (/^[rbfuNL@$]{1,2}["'`]/i.test(rest)) { i += /^[^"'`]+/.exec(rest)[0].length; continue; }
    const word = WORD_OPERATOR.exec(rest);
    if (word && /[\s)\]]/.test(text[i - 1])) { set('||', word[0].length); continue; }
    if (last === ',' || (quoted && last === null && /[\p{L}_]/u.test(c))) return null;
    direct = false;
    if (/[\p{L}_$]/u.test(c)) i += /^[\p{L}\p{M}\p{N}_$-]+/u.exec(text.slice(i, i + GAP))[0].length;
    else i++;
  }
  return null;
}

/** Phần chữ của một chuỗi cần che. Mẫu có ${…} thì giữ chỗ chèn, vì đó là tên biến. */
function literalSpans(text, { from, to, kind }, name, options) {
  const body = text.slice(from, to);
  if (keepValue(body, { ...options, name, single: kind === "'" })) return [];
  if (kind !== '`' || !body.includes('${') || /\$\{[^}]*["'`]/.test(body)) return [{ from, to }];
  const spans = [];
  let at = 0;
  for (const m of [...body.matchAll(/\$\{[^}]*\}/g), { 0: '', index: body.length }]) {
    if (!keepValue(body.slice(at, m.index))) spans.push({ from: from + at, to: from + m.index });
    at = m.index + m[0].length;
  }
  return spans;
}

/** Mọi chuỗi là giá trị trong một cặp ngoặc: { admin: "…" } hay ["…", "…"]. */
function blockSpans(text, start, end, name, options) {
  const spans = [];
  for (let i = start + 1; i < end; i++) {
    if (!/["'`]/.test(text[i])) continue;
    const lit = literalAt(text, i);
    if (!lit) return null;
    const isKey = text[start] === '{' && /^\s*(?::|=>|,?\s*\})/.test(text.slice(lit.end, lit.end + 20)) && !/[:>=]\s*$/.test(text.slice(Math.max(start, i - 20), i));
    if (!isKey) spans.push(...literalSpans(text, lit, name, options));
    i = lit.end - 1;
  }
  return spans;
}

/** Các đoạn phải che sau những cái tên cho biết là mật khẩu. unsure: có chỗ giống mật khẩu mà không biết nó hết ở đâu. */
function namedSpans(text, options) {
  const spans = [];
  let unsure = false;
  for (const m of text.matchAll(NAME)) {
    if (!isSecretName(m[0])) continue;
    const found = valueStart(text, m.index + m[0].length, linePrefix(text, m.index));
    if (!found) continue;
    if (found.unsure) { unsure = true; continue; }
    if (found.block !== undefined) {
      const inside = found.end < 0 ? null : blockSpans(text, found.block, found.end, m[0], options);
      if (inside) spans.push(...inside); else unsure = true;
      continue;
    }
    let { at, lookup } = found;
    for (let n = 0; n < 50; n++) {
      const lit = literalAt(text, at);
      if (!lit) { unsure = true; break; }
      // log(token, "một câu") không phải mật khẩu; verify(token, "khoa-viet-thang") thì phải.
      if (!lookup && !(found.bare && /\s/.test(text.slice(lit.from, lit.to)))) spans.push(...literalSpans(text, lit, m[0], options));
      const next = (found.list || lookup ? /^\s*(?:,|[+.|:?]{1,2}\s*(?:[\w.]+\s*\+\s*)*|or\b|else\b)\s*(?=["'`])/ : /^\s*(?:[+.|:?]{1,2}\s*(?:[\w.]+\s*\+\s*)*|or\b|else\b)\s*(?=["'`])/).exec(text.slice(lit.end, lit.end + 80));
      if (!next) break;
      lookup = false;
      at = lit.end + next[0].length;
    }
  }
  return { spans, unsure };
}

function replaceSpans(text, spans) {
  let out = '';
  let at = 0;
  let count = 0;
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (to <= at) continue;
    const start = Math.max(from, at);
    // Giữ số dòng, để mọi số dòng trong gói còn đúng.
    out += (start > at || from >= at ? text.slice(at, start) + MASK : '') + '\n'.repeat(text.slice(start, to).split('\n').length - 1);
    if (from >= at) count++;
    at = to;
  }
  return { text: out + text.slice(at), count };
}

/** Giá trị đủ riêng để tìm lại ở chỗ khác mà không đụng chữ thường: dài và có chữ số. */
const isDistinct = (v) => v.length >= 8 && /\d/.test(v) && !/\s/.test(v) && !/^\d+$/.test(v);

/** Trả { text, values, unsure } của một tệp. values: giá trị đã che, để che nốt ở tệp khác. */
export function maskText(text, file) {
  const options = { dollar: !isJs(file) && !/\.py$/.test(file) };
  const named = namedSpans(text, options);
  const plain = plainSpans(text, file, options);
  const spans = [...named.spans, ...plain.spans];
  const values = spans.map(({ from, to }) => text.slice(from, to)).filter(isDistinct);
  return { text: replaceSpans(text, spans).text, values: [...new Set(values)], unsure: named.unsure || plain.unsure };
}

/** Che những giá trị đã biết, kể cả dạng viết trong địa chỉ web. */
export function maskKnown(text, values) {
  let out = text;
  for (const v of [...values].sort((a, b) => b.length - a.length)) {
    let decoded = v;
    try { decoded = decodeURIComponent(v); } catch { /* có dấu % lẻ: chỉ có dạng gốc */ }
    for (const form of new Set([v, decoded, encodeURIComponent(v)])) if (isDistinct(form)) out = out.replaceAll(form, MASK);
  }
  return out;
}

export const countMasks = (text) => text.split(MASK).length - 1;
