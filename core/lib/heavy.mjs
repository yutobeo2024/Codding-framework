// Mức Nặng: thay đổi chạm tiền, quyền, dữ liệu khách hay cấu trúc cơ sở dữ liệu. Máy nhận ra theo chỗ bị sửa,
// agent không tự khai và không tự hạ. Trên CI, config là bản của nhánh gốc.
import { createHash } from 'node:crypto';
import { matchAny } from './glob.mjs';
import { linkedFiles } from './linked.mjs';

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
const byName = (a, b) => (a < b ? -1 : 1);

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
 * Trả { heavy, reasons: [{ kind, file }], files, linked, nearby }. files là mọi tệp tính vào mã nội dung; tệp dời ra khỏi chỗ Nặng
 * thì tính cả hai tên, để dời đi không phải là cách hạ mức. linked là tệp mới ngoài paths mà code Nặng trong thay đổi này
 * dùng tới: cũng nằm trong files, vì dời kèm viết lại thì git không nhận ra là đổi tên.
 * nearby là tệp có sẵn cũng được dùng tới như vậy, và tệp mới chỉ tới được qua chúng: không nằm trong files, chỉ để ghi chú,
 * vì tệp dùng chung đổi vì việc khác là chuyện thường.
 */
export function heavyLevel({ changes, config, read }) {
  if (!config.heavy) return { heavy: false, reasons: [], files: [], linked: [], nearby: [] };
  const reasons = [];
  const files = new Set();
  for (const c of changes) {
    const names = [c.oldPath, c.path].filter(Boolean);
    const found = names.map((file) => ({ kind: kindOf(file, config), file })).filter((r) => r.kind);
    if (!found.length) continue;
    reasons.push(found.at(-1));
    for (const n of names) if (!isReport(n)) files.add(n);
  }
  const others = changes.filter((c) => c.status !== 'D' && !files.has(c.path) && !isReport(c.path) && !matchAny(c.path, config.protectedTests));
  const linked = linkedFiles({ starts: files, candidates: others.filter((c) => c.status === 'A').map((c) => c.path), read }).sort(byName);
  const nearby = linkedFiles({ starts: files, candidates: others.map((c) => c.path), read }).filter((f) => !linked.includes(f)).sort(byName);
  return { heavy: reasons.length > 0, reasons: reasons.sort((a, b) => byName(a.file, b.file)), files: [...files, ...linked].sort(byName), linked, nearby };
}

const sha = (text) => createHash('sha256').update(text).digest('hex');

/** Nội dung để tính mã. Kho con (submodule) và liên kết tới thư mục không đọc được như tệp thì lấy bản nó đang trỏ tới. */
function contentOf(ctx, file) {
  let text = null;
  try { text = ctx.read(file); } catch (e) { if (e.code !== 'EISDIR') throw e; }
  return text ?? ctx.readFolder?.(file) ?? null;
}

/** Mã tính từ tên và nội dung hiện tại của các tệp, theo thứ tự được giao. Tệp đã xóa tính là null. */
export function filesId(files, ctx) {
  const parts = files.map((file) => {
    const text = contentOf(ctx, file);
    return [file, text === null ? null : sha(text.replaceAll('\r\n', '\n'))];
  });
  return sha(JSON.stringify(parts)).slice(0, 16);
}

/**
 * Mã của nội dung phần Nặng trong thay đổi này, hoặc null khi không Nặng. Báo cáo soát ghi mã này: không dùng mã commit,
 * vì commit gộp thử trên CI và gộp kiểu squash đổi mã commit dù code y nguyên.
 */
export const contentId = (ctx) => (ctx.level.heavy ? filesId(ctx.level.files, ctx) : null);

/** Mọi tệp Nặng đang có, không theo mốc: phần người soát phải đọc trước khi ra mắt. */
export const wholeHeavy = ({ config, files }) => (config.heavy ? files().filter((f) => kindOf(f, config)).sort(byName) : []);

/** Mã nội dung của mọi tệp Nặng đang có, hoặc null khi không có tệp nào. Không đổi theo mốc nên sống qua các commit không Nặng. */
export function wholeId(ctx) {
  const files = wholeHeavy(ctx);
  return files.length ? filesId(files, ctx) : null;
}

/** Dòng in ở đầu kết quả của --launch, thay cho mã của phần vừa đổi: in cả hai mã thì người soát dễ chép nhầm. */
export function wholeLines(ctx) {
  const id = wholeId(ctx);
  return id ? [`Mã nội dung toàn bộ phần Nặng (${wholeHeavy(ctx).length} tệp): ${id}. Báo cáo soát trước khi ra mắt phải ghi đúng mã này.`, ''] : [];
}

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
