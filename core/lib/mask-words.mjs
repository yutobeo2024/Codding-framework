// Tên nào cho biết giá trị của nó là mật khẩu, và giá trị nào không cần che.
export const MASK = '<masked>';

const WORDS = new Set(['pass', 'pw', 'psw', 'mk', 'cred', 'creds', 'authorization', 'pwd']);
const PARTS = /password|passwd|passphrase|passcode|secret|token|credential|matkhau|apikey|privatekey|accesskey|authkey|signingkey|encryptionkey|secretkey/;
const NOT_PASS = /^(?:by|com|sur|over|under|tres|encom)pass$/;

const seen = new Map();
const wordsOf = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd')
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

export function isSecretName(name) {
  if (!seen.has(name)) {
    const words = wordsOf(name);
    seen.set(name, words.some((w) => WORDS.has(w) || (/(?:pass|pwd)$/.test(w) && !NOT_PASS.test(w))) || PARTS.test(words.join('')));
  }
  return seen.get(name);
}

/** Tên kết bằng đúng chữ mật khẩu, không phải passwordMinLength hay tokenTtl: số đứng sau nó mới là giá trị. */
export const endsAsSecret = (name) => /(?:pass|password|passwd|passcode|pwd|secret|token|matkhau|mat khau|api key|apikey)$/.test(wordsOf(name).join(' '));

// Giá trị cấu hình thường gặp: che đi thì mất đúng điều cần soát, ví dụ "id-token: write".
const PLAIN = /^(?:true|false|null|nil|none|undefined|yes|no|on|off|read|write|string|str|number|int|integer|boolean|bool|object|array|required|optional|text|varchar|inherit|bearer|basic|jwt)$/i;
const REFERENCE = /^(?:\$\{\{[^"'`]*\}\}|\$\{[\w.\s()[\]?!]*\}|\$\([^"'`]*\)|\{\{[^"'`]*\}\}|<%[^"'`]*%>|\$[A-Z_][A-Z0-9_]*|\$env:\w+|%[A-Z_][A-Z0-9_]*%|%[sdv]|\{[\w.]*\}|\$[1-9@*])+$/;

/** single: chuỗi nháy đơn. dollar: ngôn ngữ này coi $tên là biến. */
export function keepValue(value, { name = '', dollar = false, single = false } = {}) {
  const v = value.trim();
  if (!/[\p{L}\p{N}]/u.test(v) || v === MASK || PLAIN.test(v) || REFERENCE.test(v)) return true;
  if (dollar && !single && /^\$[A-Za-z_]\w*$/.test(v)) return true;
  return wordsOf(v).join('') === wordsOf(name).join('');
}
