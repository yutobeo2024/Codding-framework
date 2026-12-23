// Mức Nặng: thay đổi chạm tiền, quyền, dữ liệu khách hay cấu trúc cơ sở dữ liệu. Máy nhận ra theo chỗ bị sửa,
// agent không tự khai và không tự hạ. Trên CI, config là bản của nhánh gốc.
import { createHash } from 'node:crypto';
import { matchAny } from './glob.mjs';

/** Tệp khai trong heavy mà nội dung của nó quyết định kết quả kiểm. heavy có thể là bản thô chưa kiểm hình dạng. */
export const declaredFiles = (heavy) => [heavy?.permissions?.table, heavy?.permissions?.setup, heavy?.personalData]
  .filter((p) => typeof p === 'string');

/**
 * Bản ở mốc đã khai heavy, hay phần part của nó, chưa. Chưa khai là vừa cài hoặc vừa bật: code đang có là vạch xuất phát,
 * và CI của PR cũng chấm theo harness.json của nhánh chính. Tệp ở mốc hỏng thì coi như đã khai, để vẫn kiểm.
 */
export function declaredBefore({ readBase }, part = null) {
  const text = readBase('harness.json');
  if (text === null) return false;
  try {
    const heavy = JSON.parse(text)?.heavy;
    return Boolean(part ? heavy?.[part] : heavy);
  } catch { return true; }
}

/** Mục check.mjs thêm vào kết quả của --launch khi mức Nặng, hay phần đo test của nó, vừa bật: để giải thích vì sao đỏ. */
export const NEW_HEAVY = 'heavy-new';

const KINDS = {
  paths: 'chạm code về tiền, quyền hay dữ liệu khách',
  migration: 'đổi cấu trúc cơ sở dữ liệu',
  declared: 'đổi bảng hay dữ liệu dùng để kiểm quyền và dữ liệu cá nhân',
};
const MAX_NAMES = 5;

/** Báo cáo soát. Không bao giờ tính vào mức Nặng: nếu tính thì viết báo cáo làm đổi chính mã phải ghi trong đó. */
export const isReport = (file) => /^soat\/[^/]+\.md$/.test(file);
/** Tệp do check --second-review ghi. Không phải báo cáo của người soát chính, dù nằm cùng thư mục. */
export const secondFile = (id) => `soat/codex-${id}.md`;
export const isSecondFile = (file) => /^soat\/codex-[0-9a-f]{16}\.md$/.test(file);

function kindOf(file, { heavy, migrations, protectedTests }) {
  if (isReport(file)) return null;
  if (declaredFiles(heavy).includes(file)) return 'declared';
  if (matchAny(file, migrations.flatMap((m) => [m.files, m.journal].filter(Boolean)))) return 'migration';
  // Test không tính: thêm test sau khi soát thì không phải soát lại. Bớt test đã có luật tests-kept giữ.
  return matchAny(file, heavy.paths) && !matchAny(file, protectedTests) ? 'paths' : null;
}

/**
 * Trả { heavy, reasons: [{ kind, file }], files }. files là mọi tệp tính vào mã nội dung; tệp dời ra khỏi chỗ Nặng
 * thì tính cả hai tên, để dời đi không phải là cách hạ mức.
 */
export function heavyLevel({ changes, config }) {
  if (!config.heavy) return { heavy: false, reasons: [], files: [] };
  const reasons = [];
  const files = new Set();
  for (const c of changes) {
    const names = [c.oldPath, c.path].filter(Boolean);
    const found = names.map((file) => ({ kind: kindOf(file, config), file })).filter((r) => r.kind);
    if (!found.length) continue;
    reasons.push(found.at(-1));
    for (const n of names) if (!isReport(n)) files.add(n);
  }
  const byName = (a, b) => (a < b ? -1 : 1);
  return { heavy: reasons.length > 0, reasons: reasons.sort((a, b) => byName(a.file, b.file)), files: [...files].sort(byName) };
}

const sha = (text) => createHash('sha256').update(text).digest('hex');

/** Mã tính từ tên và nội dung hiện tại của các tệp, theo thứ tự được giao. Tệp đã xóa tính là null. */
export function filesId(files, read) {
  const parts = files.map((file) => {
    const text = read(file);
    return [file, text === null ? null : sha(text.replaceAll('\r\n', '\n'))];
  });
  return sha(JSON.stringify(parts)).slice(0, 16);
}

/**
 * Mã của nội dung phần Nặng trong thay đổi này, hoặc null khi không Nặng. Báo cáo soát ghi mã này: không dùng mã commit,
 * vì commit gộp thử trên CI và gộp kiểu squash đổi mã commit dù code y nguyên.
 */
export const contentId = ({ level, read }) => (level.heavy ? filesId(level.files, read) : null);

/** Các dòng in ở đầu kết quả. id là null thì không in mã nội dung. */
export function levelLines(level, id) {
  if (!level.heavy) return [];
  const why = Object.entries(KINDS).flatMap(([kind, text]) => {
    const names = level.reasons.filter((r) => r.kind === kind).map((r) => r.file);
    const more = names.length > MAX_NAMES ? ` và ${names.length - MAX_NAMES} tệp nữa` : '';
    return names.length ? [`${text} (${names.slice(0, MAX_NAMES).join(', ')}${more})`] : [];
  });
  return [`MỨC NẶNG, vì ${why.join('; ')}`, ...(id ? [`Mã nội dung: ${id}. Báo cáo soát phải ghi đúng mã này.`] : []), ''];
}
