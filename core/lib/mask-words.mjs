// Tên nào cho biết giá trị của nó là mật khẩu, và giá trị nào không cần che.
export const MASK = '<masked>';

const WORDS = new Set(['pass', 'pw', 'psw', 'mk', 'cred', 'creds', 'authorization', 'pwd']);
const PARTS = /password|passwd|passphrase|passcode|secret|token|credential|matkhau|apikey|privatekey|accesskey|authkey|signingkey|encryptionkey|secretkey|jwtkey|sessionkey|masterkey|hmackey|cookiekey/;
const NOT_PASS = /^(?:by|com|sur|over|under|tres|encom)pass$/;
/** "pass" là đạt, là cho qua: mustPass, passWithNoTests. testPass, allPass thì không: hay là mật khẩu của tài khoản thử. */
const PASS_VERB = /^(?:(?:must|should|can|did|does|has|will) pass(?:es)?|pass (?:with|if|when|through|rate|count)\b.*)$/;
/** Tên quá ngắn hay nhiều nghĩa: chỉ tính khi giá trị ngay sau nó trông như mật khẩu. */
const WEAK = /(?:^| )(?:pin|p|pepper|salt)$/;
/** tokenType, passwordError, resetPasswordUrl: nói VỀ mật khẩu chứ không giữ mật khẩu. */
const ABOUT = /(?: |^)(?:scope|scopes|storage|store|type|kind|name|field|column|policy|url|uri|path|route|label|placeholder|error|errors|message|msg|hint|help|title|status|state|algorithm|alg|header|prefix|length|rule|rules|mode|location|provider|env|format|ttl|expiry|expires|count|limit|size|strategy|issuer|audience)$/;
const ABOUT_FIRST = /^(?:wrong|invalid|missing|forgot|bad|sai|loi|thieu|quen) /;

const seen = new Map();
export const wordsOf = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function isSecretName(name) {
  if (!seen.has(name)) {
    const words = wordsOf(name);
    seen.set(name, !PASS_VERB.test(words.join(' ')) && words.some((w) => WORDS.has(w) || (/(?:pass|pwd)$/.test(w) && !NOT_PASS.test(w))) || PARTS.test(words.join('')));
  }
  return seen.get(name);
}

export const isWeakName = (name) => WEAK.test(wordsOf(name).join(' '));
export const isAboutSecret = (name) => { const words = wordsOf(name).join(' '); return ABOUT.test(words) || ABOUT_FIRST.test(words); };

/** Tên kết bằng đúng chữ mật khẩu, không phải passwordMinLength hay tokenTtl: số đứng sau nó mới là giá trị. */
export const endsAsSecret = (name) => /(?:pass|password|passwd|passcode|pwd|secret|token|matkhau|mat khau|api key|apikey)$/.test(wordsOf(name).join(' '));

// Giá trị cấu hình thường gặp: che đi thì mất đúng điều cần soát, ví dụ "id-token: write", credentials: "include".
const PLAIN = new RegExp(`^(?:${[
  'true|false|null|nil|none|undefined|yes|no|on|off|required|optional|inherit|function|fail|failed|skip',
  'read|write|read-all|write-all|string|str|number|int|integer|boolean|bool|object|array|text|varchar|uuid',
  'bearer|basic|jwt|jwe|oauth2?|same-origin|include|omit|localstorage|sessionstorage|cookies?|memory|headers?|body|query',
  'refresh|access|md5|sha-?\\d{1,3}(?:-\\d{3})?|(?:hs|rs|es|ps)(?:256|384|512)|eddsa|ed25519|bcrypt|scrypt|argon2(?:id?|d)?|pbkdf2|aes-\\d{3}-\\w{3}|hex|base64(?:url)?|utf-?8',
].join('|')})$`, 'i');
const REFERENCE = /^(?:\$\{\{[^"'`]*\}\}|\$\{[\w.\s()[\]?!]*\}|\$\([^"'`]*\)|\{\{[^"'`]*\}\}|<%[^"'`]*%>|\$[A-Z_][A-Z0-9_]*|\$env:\w+|%[A-Z_][A-Z0-9_]*%|%[sdv]|\{[\w.]*\}|\$[1-9@*])+$/;
/** PHP, Ruby, shell chèn biến ngay trong nháy kép: $_POST[pass], {$x['pass']}, $row->pass, #{x}. */
const INSERTED = /^(?:\$[A-Za-z_]\w*(?:\[['"]?\w*['"]?\]|->\w+)*|\{\$[^{}"`]*\}|#\{[^{}]*\})$/;
/** "&next=" trong phép nối địa chỉ: che nó thì không còn thấy lỗi chuyển hướng. */
const QUERY_PART = /^[?&][\w.-]{1,40}=$/;
const ENV_NAME =/^[A-Z][A-Z]*(?:_[A-Z]+)+$/;
const RANDOM_PART = /(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{16,}/i;
const isAddress = (v) => (/^\/(?!\/)[^\s]*$/.test(v) || /^\.{1,2}\/\S*$/.test(v) || /^https?:\/\/[^\s@?]+$/i.test(v)) && !RANDOM_PART.test(v);
const SQL = /^\s*(?:select|insert|update|delete|create|alter|drop|grant|with)\s/i;

/** Lời văn hay câu SQL: từ bốn từ trở lên. Cụm từ ghép kiểu "ngua xe pin ghim" (chữ thường, không dấu câu) vẫn tính là mật khẩu. */
export function isProse(value, name = '') {
  if (value.trim().split(/\s+/).length < 4 || /(?:phrase|mnemonic|seed)/i.test(name)) return false;
  return SQL.test(value) || isAboutSecret(name) || /[^\p{ASCII}]|[.,!?:;()=]/u.test(value) || value.split(/\s+/).some(isSecretName);
}

/** single: chuỗi nháy đơn. dollar: ngôn ngữ này coi $tên là biến. */
export function keepValue(value, { name = '', dollar = false, single = false } = {}) {
  const v = value.trim();
  if (!/[\p{L}\p{N}]/u.test(v) || v === MASK || PLAIN.test(v) || REFERENCE.test(v) || ENV_NAME.test(v) || isAddress(v) || QUERY_PART.test(v)) return true;
  if (dollar && !single && INSERTED.test(v)) return true;
  return wordsOf(v).join('') === wordsOf(name).join('') || (isAboutSecret(name) && !looksPassword(v));
}

const MAIL = /^[\w.+-]+@[\w-]+(?:\.[a-z]+)+$/i;
const PLAIN_ID = /^(?:[a-z]+(?:[-_.:/][a-z]+)*(?:[-_.:/]v?|v)\d{1,2}|\d{4}-\d\d-\d\d\S*|[a-z]+(?:[-_][a-z0-9]{1,3})+)$/;

/** Chuỗi trông như mật khẩu hay khóa: từ 8 ký tự, có cả chữ và số, không có khoảng trắng, không phải tên hay phiên bản quen thuộc. */
export function looksPassword(value) {
  const v = value.trim();
  return v.length >= 8 && v.length <= 4000 && !/\s/.test(v) && /\d/.test(v) && /\p{L}/u.test(v)
    && !PLAIN.test(v) && !REFERENCE.test(v) && !MAIL.test(v) && !PLAIN_ID.test(v) && !isAddress(v);
}
