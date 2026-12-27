// Trộn phần của bộ khung vào tệp của người dùng, và gỡ ra đúng phần đó.
import { isDeepStrictEqual } from 'node:util';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isEmpty = (v) => (Array.isArray(v) ? !v.length : isObj(v) && !Object.keys(v).length);

/**
 * Trộn JSON: danh sách thì thêm mục chưa có, đối tượng thì trộn từng trường, giá trị đơn thì giữ của người dùng.
 * Trả { value, added, conflicts }; added là đúng phần vừa thêm, để sau này gỡ ra không đụng mục người dùng tự có.
 */
export function mergeJson(user, kit, at = '') {
  if (user === undefined) return { value: kit, added: kit, conflicts: [] };
  if (Array.isArray(user) && Array.isArray(kit)) {
    const extra = kit.filter((k) => !user.some((u) => isDeepStrictEqual(u, k)));
    return { value: [...user, ...extra], added: extra.length ? extra : undefined, conflicts: [] };
  }
  if (isObj(user) && isObj(kit)) {
    const value = { ...user };
    const added = {};
    const conflicts = [];
    for (const [k, v] of Object.entries(kit)) {
      const r = mergeJson(user[k], v, at ? `${at}.${k}` : k);
      value[k] = r.value;
      if (r.added !== undefined) added[k] = r.added;
      conflicts.push(...r.conflicts);
    }
    return { value, added: Object.keys(added).length ? added : undefined, conflicts };
  }
  return { value: user, added: undefined, conflicts: isDeepStrictEqual(user, kit) ? [] : [at] };
}

/** Bỏ khỏi value mọi thứ có trong part. Chỗ rỗng đi vì bị bỏ thì mất luôn; rỗng hết thì trả undefined. */
export function subtractJson(value, part) {
  if (part === undefined || value === undefined) return value;
  if (Array.isArray(value) && Array.isArray(part)) {
    const rest = value.filter((v) => !part.some((p) => isDeepStrictEqual(p, v)));
    return rest.length ? rest : undefined;
  }
  if (isObj(value) && isObj(part)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const rest = k in part ? subtractJson(v, part[k]) : v;
      if (rest !== undefined) out[k] = rest;
    }
    return isEmpty(out) ? undefined : out;
  }
  return isDeepStrictEqual(value, part) ? undefined : value;
}

/** In JSON theo kiểu thụt dòng và xuống dòng của bản cũ. */
export function printJson(value, before) {
  const indent = /^([ \t]+)\S/m.exec(before ?? '')?.[1] ?? 2;
  const last = before && !before.endsWith('\n') ? '' : '\n';
  return withEol(JSON.stringify(value, null, indent) + last, before);
}

export const withEol = (text, like) => (like?.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);

const START = '<!-- sdlc-harness:bat-dau -->';
const END = '<!-- sdlc-harness:ket-thuc -->';

export function claudeBlock(exampleFeature, exampleTask = null) {
  return [
    START,
    '## Kiểm code',
    'Trước khi commit chạy `node harness/check.mjs --fast`, trước khi mở PR chạy `node harness/check.mjs --full`. Đỏ thì làm theo dòng "Cách sửa" nó in ra.',
    ...(exampleFeature ? [`Viết tính năng mới thì theo mẫu ở \`${exampleFeature}\`.`] : []),
    ...(exampleTask ? [`Việc người dùng nhìn thấy được thì viết ví dụ và kịch bản theo mẫu ở \`${exampleTask}\`, rồi chạy \`node harness/check.mjs --evidence <việc>\`.`] : []),
    END,
  ].join('\n');
}

/** Vị trí khối trong CLAUDE.md: null khi chưa có. Dấu mốc thiếu hoặc lặp thì ném lỗi, không đoán. */
function locateBlock(text) {
  const count = (mark) => text.split(mark).length - 1;
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start < 0 && end < 0) return null;
  if (count(START) !== 1 || count(END) !== 1 || end < start) {
    throw new Error(`CLAUDE.md có dấu mốc của bộ khung bị hỏng. Xóa phần còn sót quanh "${start < 0 ? END : START}" rồi chạy lại.`);
  }
  return { start, end: end + END.length };
}

export function putBlock(text, block) {
  if (text === null) return `${block}\n`;
  const at = locateBlock(text);
  if (at) return text.slice(0, at.start) + withEol(block, text) + text.slice(at.end);
  const gap = text === '' ? '' : /\n$/.test(text) ? '\n' : '\n\n';
  return text + withEol(`${gap}${block}\n`, text);
}

/** Trả nội dung sau khi gỡ khối; null khi không có khối. */
export function dropBlock(text) {
  const at = text === null ? null : locateBlock(text);
  if (!at) return null;
  const before = text.slice(0, at.start).replace(/(\r?\n)\r?\n$/, '$1');
  return before + text.slice(at.end).replace(/^\r?\n/, '');
}

const AGE_MARK = '# sdlc-harness: chờ 7 ngày (tính bằng phút) mới nhận bản mới của một gói';
const AGE_LINES = `${AGE_MARK}\nminimumReleaseAge: 10080\n`;

/** Trả null khi không cần đổi vì người dùng đã đặt. */
export function putReleaseAge(text) {
  if (/^minimumReleaseAge\s*:/m.test(text ?? '')) return null;
  const gap = !text || text.endsWith('\n') ? '' : '\n';
  return (text ?? '') + withEol(gap + AGE_LINES, text);
}

export function dropReleaseAge(text) {
  const lines = withEol(AGE_LINES, text);
  return text?.includes(lines) ? text.replace(lines, '') : null;
}

// Mỗi thư mục một dấu mốc riêng. own: dòng dưới dấu mốc có đúng là của bộ khung không, để gỡ không lấy nhầm dòng người dùng.
const IGNORES = [
  { mark: '# sdlc-harness: ảnh và trang bằng chứng, mỗi lần kiểm dựng lại', own: (dir) => dir.endsWith('/ket-qua') },
  { mark: '# sdlc-harness: bản cũ chép ra để thử migration có lùi được không', own: (dir) => dir === '.harness-moc' },
  { mark: '# sdlc-harness: nơi cố tình làm sai code để thử test', own: (dir) => dir === '.stryker-tmp' },
  { mark: '# sdlc-harness: trang trước khi ra mắt, mỗi lần chạy --launch dựng lại', own: (dir) => dir === 'ra-mat.html' },
  { mark: '# sdlc-harness: tệp của khách do release.mjs restore lấy ra, không bao giờ commit', own: (dir) => dir === 'khoi-phuc-*' },
];
const bareDir = (line) => (line ?? '').trim().replace(/^\/|\/$/g, '');

/** Thêm các thư mục còn thiếu vào .gitignore, mỗi cái dưới dấu mốc của nó; trả null khi đã có đủ. */
export function putIgnore(text, dirs) {
  const has = (text ?? '').split('\n').map(bareDir);
  const lines = dirs.filter((dir) => !has.includes(bareDir(dir))).map((dir) => `${IGNORES.find((i) => i.own(bareDir(dir))).mark}\n${dir}\n`);
  if (!lines.length) return null;
  const gap = !text || text.endsWith('\n') ? '' : '\n';
  return (text ?? '') + withEol(gap + lines.join(''), text);
}

/** Bỏ các dòng dấu mốc và dòng thư mục ngay dưới; null khi không có. */
export function dropIgnore(text) {
  const rows = text?.split('\n') ?? [];
  const markAt = (i) => IGNORES.find(({ mark }) => rows[i]?.trim() === mark);
  const rest = rows.filter((row, i) => !markAt(i) && !markAt(i - 1)?.own(bareDir(row)));
  return rest.length === rows.length ? null : rest.join('\n');
}
