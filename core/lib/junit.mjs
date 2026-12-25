// Đọc báo cáo JUnit do công cụ test của repo ghi, chỉ để biết một test có tên cho trước có thật và xanh hay không.
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null;
  if (code !== null) return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  return ENTITIES[name] ?? all;
});
const tidy = (s) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

/** Trả [{ name, status }], status là 'passed', 'failed' hoặc 'skipped'; null khi không phải báo cáo JUnit. */
export function parseJUnit(raw) {
  // Bỏ CDATA và chú thích trước: log của test nằm trong đó có thể chứa chữ giống thẻ.
  const xml = raw.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, '');
  if (!/<testsuites?\b/.test(xml)) return null;
  const tests = [];
  for (const m of xml.matchAll(/<testcase\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    const name = /\sname\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(m[1]);
    if (!name) continue;
    const start = m.index + m[0].length;
    const body = m[1].trimEnd().endsWith('/') ? '' : xml.slice(start, Math.max(xml.indexOf('</testcase', start), start));
    const status = /<(?:failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    tests.push({ name: tidy(decode(name[1] ?? name[2])), status });
  }
  return tests;
}

/** Vì sao test tên này chưa chứng minh được gì; null là có thật và xanh. Trùng tên thì mọi test cùng tên phải xanh. */
export function testProblem(tests, name) {
  const own = tests.filter((t) => t.name === tidy(name));
  if (!own.length) return `không thấy test nào tên "${name}"`;
  if (own.some((t) => t.status === 'failed')) return `test "${name}" đang đỏ`;
  return own.some((t) => t.status === 'skipped') ? `test "${name}" bị bỏ qua, chưa chạy` : null;
}
