// Đọc vi-du.md và so chữ trên màn hình với ví dụ. Ngữ pháp và các ca sai: docs/v1-contract.md của kho bộ khung.
// Dòng trông giống mà sai dạng là lỗi: lặng lẽ bỏ qua thì ví dụ đó không ai kiểm mà trang vẫn đẹp.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const TITLE = /^# +(\S.*)$/;
const EXAMPLE = /^## +([VK][1-9]\d*)\. +(\S.*)$/;
const QUOTE = '"“”„‟';
const EXPECT = new RegExp(`^- (phải thấy|không được thấy): *[${QUOTE}]([^${QUOTE}]*)[${QUOTE}]$`, 'i');
const ZERO_WIDTH = /[\u00AD\u200B-\u200F\u2060-\u2064\uFEFF]/g;

// Dấu hiệu "định viết một dòng có nghĩa với máy", xét trên chữ đã bỏ dấu và bỏ phần trang trí ở đầu dòng.
const DECORATION = /^[\s>*+_#`\-–—•]+/;
const LOOKS_LIKE_EXPECT = /^(?:phai|khong duoc) thay\b/;
const LOOKS_LIKE_EXAMPLE = /^[vk]\s*\d+\s*[.:)]/;
const QUOTED_AFTER_COLON = new RegExp(`^\\s*[-*+•–] [^:${QUOTE}]*: *[${QUOTE}]`);

const EXPECT_FORM = 'Viết đúng một trong hai dạng, từ đầu dòng: - Phải thấy: "chuỗi" hoặc - Không được thấy: "chuỗi", mỗi dòng một chuỗi, trong chuỗi không có ngoặc kép.';
const EXAMPLE_FORM = 'Tiêu đề ví dụ viết đúng dạng "## V1. Tên ví dụ", điều không được xảy ra là "## K1. Tên ví dụ". Ghi chú thì viết thành chữ thường, không dùng "##".';

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

/** Đưa chữ về một dạng để so: kiểu gõ dấu, khoảng trắng, ký tự rộng 0, hoa thường đều không tính là khác. */
export const normalizeText = (s) => s.replace(ZERO_WIDTH, '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Trả { title, examples, errors }.
 * examples: { id, title, line, body, must[], mustNot[] }; body là lời nguyên văn dưới tiêu đề.
 * errors: { line, message, fix }.
 */
export function parseExamples(raw) {
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').normalize('NFC').split('\n');
  const examples = [];
  const errors = [];
  const bad = (line, message, fix) => errors.push({ line, message, fix });
  let title = null;
  let fence = null;

  lines.forEach((text, i) => {
    const line = i + 1;
    const current = examples.at(-1);
    const keep = () => current?.lines.push(text);
    const mark = FENCE.exec(text)?.[1];
    if (fence) {
      if (mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && text.trim() === mark) fence = null;
      return keep();
    }
    if (mark) { fence = { mark, line }; return keep(); }

    const example = EXAMPLE.exec(text.trimEnd());
    if (example) {
      const same = examples.find((e) => e.id === example[1]);
      if (same) bad(line, `mã ${example[1]} đã dùng ở dòng ${same.line}`, 'Mỗi ví dụ một mã riêng trong tệp này.');
      examples.push({ id: example[1], title: example[2], line, lines: [], must: [], mustNot: [], expectLines: [] });
      return undefined;
    }
    const plain = fold(text).replace(DECORATION, '');
    if (LOOKS_LIKE_EXAMPLE.test(plain) || /^#{2}(?!#)/.test(text)) return bad(line, `tiêu đề ví dụ sai dạng: ${text.trim()}`, EXAMPLE_FORM);
    const name = TITLE.exec(text.trimEnd());
    if (name) {
      if (title === null && !current) title = name[1];
      else bad(line, 'tên việc (dòng bắt đầu bằng một dấu #) phải có đúng một, đứng trước mọi ví dụ', 'Bỏ dòng này hoặc viết thành chữ thường.');
      return undefined;
    }
    keep();
    const expect = EXPECT.exec(text.trimEnd());
    if (expect && normalizeText(expect[2])) {
      if (!current) return bad(line, 'dòng so đứng trước ví dụ đầu tiên nên không thuộc ví dụ nào', 'Đưa dòng này xuống dưới tiêu đề của ví dụ.');
      const kind = expect[1].toLowerCase() === 'phải thấy' ? 'must' : 'mustNot';
      current[kind].push(expect[2].trim());
      current.expectLines.push({ kind, text: expect[2].trim(), line });
    } else if (expect || LOOKS_LIKE_EXPECT.test(plain) || QUOTED_AFTER_COLON.test(text)) {
      bad(line, `dòng so sai dạng: ${text.trim()}`, EXPECT_FORM);
    }
    return undefined;
  });

  if (fence) bad(fence.line, 'khối code mở mà không đóng, mọi ví dụ phía sau bị bỏ qua', `Thêm một dòng ${fence.mark} ở cuối khối.`);
  if (title === null) bad(1, 'thiếu tên việc', 'Dòng đầu viết: # Tên việc bằng lời thường');
  if (!examples.length) bad(1, 'chưa có ví dụ nào', EXAMPLE_FORM);
  else if (!examples.some((e) => e.id[0] === 'K')) bad(1, 'không có ví dụ K nào: thiếu điều không được xảy ra', 'Thêm ít nhất một ví dụ "## K1. …" nói điều không được xảy ra.');
  for (const e of examples) {
    if (e.id[0] === 'K' && !e.must.length) {
      bad(e.line, `${e.id} không có dòng "Phải thấy" nên màn hình trắng cũng đạt`, 'Thêm một dòng - Phải thấy: "…" chứng minh đã tới đúng màn hình.');
    }
    for (const no of e.expectLines.filter((x) => x.kind === 'mustNot')) {
      const inside = e.must.find((m) => normalizeText(m).includes(normalizeText(no.text)));
      if (inside) bad(no.line, `"${no.text}" vừa bị cấm vừa nằm trong điều phải thấy "${inside}", không cách nào đạt`, 'Viết chuỗi cấm dài hơn, đủ để phân biệt với điều phải thấy.');
    }
  }
  return {
    title,
    examples: examples.map(({ lines: own, expectLines: _, ...e }) => ({ ...e, body: own.join('\n').trim() })),
    errors: errors.sort((a, b) => a.line - b.line),
  };
}

/** So chữ trên màn hình cuối với ví dụ. Trả { missing, forbidden }: điều phải thấy mà thiếu, điều cấm mà có. */
export function missingOnScreen({ must, mustNot }, screenText) {
  const screen = normalizeText(screenText);
  const seen = (s) => screen.includes(normalizeText(s));
  return { missing: must.filter((s) => !seen(s)), forbidden: mustNot.filter(seen) };
}

/** Điều phải thấy mà chỗ chứa nó bị cắt trên màn hình: máy đọc được nhưng người có thể không thấy. */
export function cutOff({ must }, final) {
  const cut = (final?.clipped ?? []).map(normalizeText);
  return must.filter((s) => cut.some((t) => t.includes(normalizeText(s))));
}

const expectations = (e) => [...e.must.map((s) => `Phải thấy: "${s}"`), ...e.mustNot.map((s) => `Không được thấy: "${s}"`)];
const wording = (e) => `${e.id}. ${e.title}\n${e.body}`.trim();
const without = (a, b) => a.filter((x) => !b.some((y) => normalizeText(x) === normalizeText(y)));

/**
 * So hai bản vi-du.md. Trả [{ id, kind: 'removed' | 'changed' | 'added', what, before, after, line }]:
 * what là một câu cho người xem; before, after là nguyên văn, null khi bản đó không có ví dụ này.
 */
export function compareExamples(oldText, newText) {
  const before = parseExamples(oldText).examples;
  const after = parseExamples(newText).examples;
  const out = [];
  for (const old of before) {
    const now = after.find((e) => e.id === old.id);
    if (!now) { out.push({ id: old.id, kind: 'removed', what: 'ví dụ bị xóa', before: wording(old), after: null, line: null }); continue; }
    const gone = without(expectations(old), expectations(now));
    const fresh = without(expectations(now), expectations(old));
    const parts = [gone.length && `bỏ ${gone.join('; ')}`, fresh.length && `thêm ${fresh.join('; ')}`].filter(Boolean);
    const squash = (e) => wording(e).replace(/\s+/g, ' ');
    if (parts.length) out.push({ id: old.id, kind: 'changed', what: `dòng so bị đổi: ${parts.join('; ')}`, before: wording(old), after: wording(now), line: now.line });
    else if (squash(old) !== squash(now)) out.push({ id: old.id, kind: 'changed', what: 'lời ví dụ bị đổi, dòng so giữ nguyên', before: wording(old), after: wording(now), line: now.line });
  }
  for (const e of after.filter((x) => !before.some((o) => o.id === x.id))) {
    out.push({ id: e.id, kind: 'added', what: 'ví dụ mới, không có bản trước để so', before: null, after: wording(e), line: e.line });
  }
  return out;
}
