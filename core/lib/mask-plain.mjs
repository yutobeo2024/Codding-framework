// Mật khẩu không nằm trong dấu nháy: tệp cấu hình, YAML, lệnh shell, chữ giữa hai thẻ, chuỗi kết nối, địa chỉ có mật khẩu.
import { linePrefix, literalAt, literalSpans, openQuote } from './mask-literal.mjs';
import { endsAsSecret, isSecretName, keepValue, looksPassword } from './mask-words.mjs';

const YAML = /\.ya?ml$/i;
const SHELL = /\.(?:sh|bash|zsh|ps[md]?1|bat|cmd)$|(?:^|\/)(?:Dockerfile[^/]*|Makefile|Procfile|\.husky\/[^/]+)$/i;
const TO_LINE_END = /\.(?:toml|ini|conf|cfg|properties|tf|md|mdx)$|(?:^|\/)(?:Caddyfile|\.[^/]*rc)$/i;
const MARKUP = /\.(?:html?|vue|svelte|astro|[jt]sx|mdx|ejs|hbs|njk|liquid|php|erb)$/i;
const COMMENT = /(?:\/\/|\/\*|<!--|--\s|^\s*\*|#)/;

const YAML_SETTING = /^[ \t]*(?:-[ \t]+)*(?:type|format|description|summary|title|in|required|minLength|maxLength|runs-on|uses|permissions)[ \t]*:/;
const NAME =/m\p{L}\p{M}*t kh\p{L}\p{M}*u|[\p{L}_$][\p{L}\p{M}\p{N}_$-]*/giu;
const indentOf = (line) => /^[ \t]*/.exec(line)[0].length;

// Mẫu tự đủ, không cần tên: nhóm 1 là giá trị.
const ALONE = [
  /\b[a-z][\w+.-]{0,40}:\/\/[^\s"'`<>/:@]*:([^\s"'`<>]+)@/dgi,
  /\b[a-z][\w+.-]{0,40}:\/\/((?=[^\s"'`<>/:@]*\d)[^\s"'`<>/:@]{16,})@/dgi,
  /\b[a-z][\w+.-]{0,40}:\/\/[^\s"'`<>/:@]+:["'`]\s*[+.]\s*["'`]([^"'`\n]+)["'`]/dgi,
  /\b(?:Bearer|Basic)\s+((?=[\w+/.=~-]*\d)[\w+/.=~-]{8,})/dg,
  /\bIDENTIFIED\s+(?:WITH\s+\w+\s+)?BY\s+['"]([^'"\n]+)['"]/dgi,
  /\bsshpass\s+-p\s*["']?([^\s"']+)/dg,
  /\bmysql(?:dump|admin)?\b[^\n|;]{0,400}?\s-p([^\s"'-][^\s"']*)/dg,
  /\bredis-cli\b[^\n|;]{0,400}?\s-a\s+["']?([^\s"']+)/dg,
  /\bcurl\b[^\n|;]{0,400}?\s(?:-u|--user)[\s=]+["']?[^\s"':]+:([^\s"']+)/dg,
  /\b(?:echo|printf)\s+(?:-n\s+)?["']?([^\s"'|]+)["']?\s*\|[^\n]{0,300}?--password-stdin/dg,
  /^[ \t]*(?:requirepass|masterauth)[ \t]+["']?([^\s"']+)/dgm,
];
/** Lời chú thích kiểu "mật khẩu admin là …": chỉ khi chữ đó trông như mật khẩu. */
const TOLD = /^[^\n"'`=;(){}]{0,40}?(?:\s(?:là|la|is|are)|:)\s+["'`]?([^\s"'`]{8,})/du;
/** Cặp tên và giá trị viết tách: { name: "DB_PASSWORD", value: … }, <add key="password" value="…"/>, variable "db_password" { default = … }. */
const PAIR_BEFORE = /(?:\b(?:name|key|id|variable)\b["']?\s*[:=]?\s*)["']?$/i;
const PAIR_AFTER = /^["'`]?(?:(?!\bname\b)[^;}()]){0,160}?\b(?:value|default|defaultValue|content)\b["']?\s*[:=]\s*/i;

/** Giá trị không nháy bắt đầu ở at, tới hết dòng hoặc tới dấu ngăn. */
function plainValue(text, at, toLineEnd) {
  const pattern = toLineEnd ? /[^\n]*?(?=[ \t]+[#;]|[ \t]*\r?(?:\n|$))/y : /[^\s;&|,"'`<>()\\]+/y;
  pattern.lastIndex = at;
  const found = pattern.exec(text)?.[0] ?? '';
  return found ? { from: at, to: at + found.length } : null;
}

/** YAML: giá trị của khóa mật khẩu là khối chữ hay cả một nhóm con thì che mọi giá trị trong đó. */
function yamlSpans(text, options) {
  const spans = [];
  let unsure = false;
  const secretKind = /^kind:[ \t]*["']?Secret\b/m.test(text);
  const lines = text.split('\n');
  const parents = [];
  let at = 0;
  const starts = lines.map((l) => { const start = at; at += l.length + 1; return start; });
  for (let i = 0; i < lines.length; i++) {
    const m = /^([ \t]*(?:-[ \t]+)*)(["']?)([^"'#:\n][^"':\n]*)\2[ \t]*:(?:[ \t]+(.*?))?[ \t]*\r?$/.exec(lines[i]);
    if (!m) continue;
    while (parents.length && parents.at(-1).depth >= m[1].length) parents.pop();
    const parent = parents.at(-1)?.key;
    parents.push({ depth: m[1].length, key: m[3].trim() });
    // "/reset-password:" là đường dẫn, "rotate-secrets:" ngay dưới jobs là tên việc: nội dung bên dưới không phải mật khẩu.
    if (m[3].startsWith('/') || parent === 'jobs') continue;
    if ( !(isSecretName(m[3].trim()) || (secretKind && /^(?:data|stringData)$/.test(m[3])))) continue;
    const value = (m[4] ?? '').replace(/^#.*/, '').trim();
    const block = /^(?:!\S+[ \t]*)?[|>][+-]?\d*[+-]?(?:[ \t]+#.*)?$/.test(value);
    if (/^[[{]/.test(value)) {
      if (!/[\]}][ \t]*(?:#.*)?$/.test(value)) unsure = true;
      else spans.push({ from: starts[i] + lines[i].lastIndexOf(value), to: starts[i] + lines[i].lastIndexOf(value) + value.length });
      continue;
    }
    if (value && !block) {
      const from = starts[i] + lines[i].indexOf(value, m[1].length + m[3].length);
      if (!/^["']/.test(value) && !keepValue(value.replace(/[ \t]+#.*$/, ''), { ...options, name: m[3] })) spans.push(plainValue(text, from, true));
      continue;
    }
    const depth = m[1].replace(/-/g, ' ').length;
    for (let k = i + 1; k < lines.length && (!lines[k].trim() || indentOf(lines[k]) > depth || (/^[ \t]*-[ \t]/.test(lines[k]) && indentOf(lines[k]) >= depth)); k++) {
      const inner = block ? /^([ \t]*)(.*?)\r?$/.exec(lines[k]) : /^([ \t]*(?:-[ \t]+)*(?:["']?[^"'#:\n]+["']?[ \t]*:(?:[ \t]+|\r?$))?)(.*?)\r?$/.exec(lines[k]);
      const body = inner[2].trim();
      if (!block && YAML_SETTING.test(lines[k]) && !looksPassword(body)) continue;
      if (body && !/^[#|>]/.test(body) && !keepValue(body.replace(/^(["'])(.*)\1$/, '$2'), options)) spans.push({ from: starts[k] + inner[1].length, to: starts[k] + inner[1].length + inner[2].length });
    }
  }
  return { spans, unsure };
}

/** Mục [passwords] của tệp ini, toml: mọi giá trị dưới nó. */
function sectionSpans(text, options) {
  return [...text.matchAll(/^[ \t]*\[+([^\]\n]+)\]+[^\n]*\n((?:(?![ \t]*\[)[^\n]*(?:\n|$))*)/gmd)].filter((m) => m[2] && isSecretName(m[1]))
    .flatMap((m) => [...m[2].matchAll(/^[^=\n]+=[ \t]*([^\r\n]+)/gmd)].filter((v) => !keepValue(v[1].replace(/^(["'])(.*)\1$/, '$2'), options))
      .map((v) => ({ from: m.indices[2][0] + v.indices[1][0], to: m.indices[2][0] + v.indices[1][1] })));
}

export function plainSpans(text, file, options, late) {
  const spans = [];
  let unsure = false;
  const add = (span, name) => { if (span && !keepValue(text.slice(span.from, span.to), { ...options, name })) spans.push(span); };
  for (const pattern of ALONE) for (const m of text.matchAll(pattern)) add({ from: m.indices[1][0], to: m.indices[1][1] }, '');
  for (const m of text.matchAll(/^[ \t]*(?:ENV|ARG|setx|SetEnv)[ \t]+([\w.-]+)[ \t]+([^\r\n]+)/gmdi)) if (isSecretName(m[1])) add({ from: m.indices[2][0], to: m.indices[2][1] }, m[1]);

  const [yaml, shell, toEnd, markup] = [YAML, SHELL, TO_LINE_END, MARKUP].map((p) => p.test(file));
  if (yaml) { const y = yamlSpans(text, options); spans.push(...y.spans.filter(Boolean)); unsure ||= y.unsure; }
  if (toEnd) spans.push(...sectionSpans(text, options));

  for (const m of text.matchAll(NAME)) {
    if (!isSecretName(m[0])) continue;
    if (late()) return { spans, unsure: true };
    const end = m.index + m[0].length;
    const prefix = linePrefix(text, m.index);
    const told = (COMMENT.test(prefix) || /\.mdx?$/.test(file)) && TOLD.exec(text.slice(end, end + 200));
    if (told && looksPassword(told[1].replace(/[.,;!?)]+$/, ''))) spans.push({ from: end + told.indices[1][0], to: end + told.indices[1][1] });
    const near = prefix.slice(-200);
    const after = /^[^\n]*/.exec(text.slice(end, end + 400))[0];
    const push = (skip, whole = false) => add(plainValue(text, end + skip.length, whole), m[0]);

    const number = /^["']?\]?\s*(?::\s*\w+\s*)?(?:[:!=]={0,2}|=>|:=)\s*(\d{4,})\b/d.exec(after);
    if (number && endsAsSecret(m[0])) spans.push({ from: end + number.indices[1][0], to: end + number.indices[1][1] });

    const pair = PAIR_BEFORE.test(near) &&PAIR_AFTER.exec(text.slice(end, end + 240));
    if (pair) {
      const at = end + pair[0].length;
      if (/["'`]/.test(text[at] ?? '')) { const lit = literalAt(text, at); if (lit) add(lit, m[0]); else unsure = true; } else if (yaml || toEnd) add(plainValue(text, at, true), m[0]);
    }

    // <password>…</password>, <string name="api_key">…</string>
    const tag = /<[^<>]*$/.test(near) && /^(?:[^<>]*[^/<>])?>([^<{]+)<\//d.exec(text.slice(end, end + 400));
    // <Label htmlFor="password">Mật khẩu</Label> là nhãn.
    if (tag && (looksPassword(tag[1]) || !isSecretName(tag[1]))) spans.push(...literalSpans(text, { from: end + tag.indices[1][0], to: end + tag.indices[1][1], kind: '"' }, m[0], options));
    const flag = /(?:^|[\s"'`])--?$/.test(near) &&/^[ \t]+(?=[^\s"'`-])/.exec(after);
    if (flag) push(flag[0]);

    const given = /^["']?[ \t]*(?::=|\?=|\+=|=|:)[ \t]*(?=[^\s"'`=>])/.exec(after);
    if (!given) continue;
    const compact = /^=(?=\S)/.test(given[0]) && given[0] === '=';
    const quote = openQuote(prefix);
    // "// token: chữ này là lời giải thích" không phải mật khẩu.
    if (COMMENT.test(prefix) && /^\p{Ll}{1,7}[ ,]+\p{L}/u.test(after.slice(given[0].length))) continue;
    if ((quote && after[0] !== quote) || COMMENT.test(prefix)) push(given[0]);
    else if (shell) push(given[0]);
    else if (yaml || toEnd) { if (given[0].includes('=')) push(given[0], toEnd); else if (toEnd) push(given[0], true); }
    else if (compact && /^\s*(?:export\s+)?$/.test(near) && /^=(?=\S*\d)[^\s;(]+\s*$/.test(after)) push(given[0]);
    else if (markup && /(?:^|>)[^<>{}=;()]*$/.test(near) &&/^[^<>{}]*</.test(after) && /^\S*\d/.test(after.slice(given[0].length))) push(given[0]);
  }
  return { spans, unsure };
}
