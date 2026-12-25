// Tách một tệp SQL của Postgres thành từng lệnh, mỗi lệnh là danh sách từ. Chữ trong chú thích, chuỗi và khối $$ không
// bao giờ bị đọc nhầm thành lệnh. Không phải bộ phân tích cú pháp đầy đủ: lệnh nào không hiểu thì bên gọi phải nói ra.

/** Kết thúc của chuỗi bắt đầu ở i; escapes: chuỗi E'…' có dấu \ thoát ký tự. */
function endOfQuoted(text, i, quote, escapes) {
  for (let j = i + 1; j < text.length; j++) {
    if (escapes && text[j] === '\\') j++;
    else if (text[j] === quote) { if (text[j + 1] !== quote) return j + 1; j++; }
  }
  return text.length;
}

function endOfBlockComment(text, i) {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text.startsWith('/*', j)) { depth++; j++; } else if (text.startsWith('*/', j)) { depth--; j++; if (!depth) return j + 1; }
  }
  return text.length;
}

/**
 * Trả [{ line, tokens: [{ kind, value }] }]. kind: 'word' (chữ thường, không có ngoặc kép), 'name' (tên trong ngoặc kép),
 * 'string', 'body' (khối $$…$$), 'other' (dấu và số).
 */
export function sqlStatements(text) {
  const statements = [];
  let tokens = [];
  let first = null;
  let line = 1;
  const push = (kind, value) => { first ??= line; tokens.push({ kind, value }); };
  const flush = () => { if (tokens.length) statements.push({ line: first, tokens }); tokens = []; first = null; };
  for (let i = 0; i < text.length;) {
    let end = i + 1;
    const rest = text.slice(i, i + 80);
    const dollar = /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u.exec(rest)?.[0];
    const word = /^[\p{L}_][\p{L}\p{N}_$]*/u.exec(text.slice(i, i + 200))?.[0];
    // Với Postgres, một dấu CR đứng riêng cũng hết dòng chú thích.
    if (rest.startsWith('--')) { end = i; while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++; } else if (rest.startsWith('/*')) end = endOfBlockComment(text, i);
    else if (/^e'/i.test(rest)) { end = endOfQuoted(text, i + 1, "'", true); push('string', ''); } else if (text[i] === "'") { end = endOfQuoted(text, i, "'", false); push('string', ''); } else if (text[i] === '"') {
      end = endOfQuoted(text, i, '"', false);
      push('name', text.slice(i + 1, end - 1).replaceAll('""', '"'));
    } else if (dollar) {
      const close = text.indexOf(dollar, i + dollar.length);
      end = close < 0 ? text.length : close + dollar.length;
      push('body', '');
    } else if (word) { end = i + word.length; push('word', word.toLowerCase()); } else if (text[i] === ';') flush();
    else if (!/[\s\uFEFF]/.test(text[i])) push('other', text[i]);
    for (let j = i; j < end; j++) if (text[j] === '\n') line++;
    i = end;
  }
  flush();
  return statements;
}

/** Con trỏ đọc lần lượt các từ của một lệnh. */
export function reader(tokens) {
  let at = 0;
  const isWord = (t, w) => t?.kind === 'word' && t.value === w;
  const self = {
    rest: () => tokens.slice(at),
    /** Các từ kế tiếp đúng là words thì đi qua và trả true. */
    take(words) {
      const list = words.split(' ');
      if (!list.every((w, i) => isWord(tokens[at + i], w))) return false;
      at += list.length;
      return true;
    },
    /** Tên bảng hay chỉ mục, có thể kèm schema. "public" được bỏ đi. Không phải tên thì trả null. */
    name() {
      const parts = [];
      while (['word', 'name'].includes(tokens[at]?.kind)) {
        parts.push(tokens[at++].value);
        if (tokens[at]?.kind === 'other' && tokens[at].value === '.') at++; else break;
      }
      if (parts.length > 1 && parts[0] === 'public') parts.shift();
      return parts.length ? parts.join('.') : null;
    },
    punct(value) {
      if (tokens[at]?.kind !== 'other' || tokens[at].value !== value) return false;
      at++;
      return true;
    },
  };
  return self;
}

/** Cắt danh sách từ ở dấu phẩy nằm ngoài mọi ngoặc. */
export function splitCommas(tokens) {
  const parts = [[]];
  let depth = 0;
  for (const t of tokens) {
    if (t.kind === 'other' && '(['.includes(t.value)) depth++;
    if (t.kind === 'other' && ')]'.includes(t.value)) depth--;
    if (!depth && t.kind === 'other' && t.value === ',') parts.push([]); else parts.at(-1).push(t);
  }
  return parts;
}

/** Có dãy từ này ở ngoài mọi ngoặc không. */
export function hasWords(tokens, words) {
  const list = words.split(' ');
  let depth = 0;
  return tokens.some((t, i) => {
    if (t.kind === 'other' && '(['.includes(t.value)) depth++;
    if (t.kind === 'other' && ')]'.includes(t.value)) depth--;
    return !depth && list.every((w, j) => tokens[i + j]?.kind === 'word' && tokens[i + j].value === w);
  });
}
