// Danh sách vi phạm ranh giới có từ trước, để repo đang chạy chỉ bị chặn vi phạm mới.
// Tệp ở repo đích, là danh sách { rule, from, to }. So với bản ở mốc: thêm mục là lỗi, bớt thì được.
import { CONFIG_FILE } from './config.mjs';

export const KNOWN_FILE = 'harness/known-violations.json';
const RULES = ['boundaries', 'browser-safe'];
const keyOf = (v) => JSON.stringify([v.rule, v.from, v.to]);

/** Không có tệp là danh sách rỗng. Sai định dạng thì ném lỗi, không coi như rỗng. */
export function parseKnown(text) {
  if (text === null) return [];
  let list;
  try { list = JSON.parse(text); } catch (e) { throw new Error(`${KNOWN_FILE} không phải JSON hợp lệ: ${e.message}`); }
  const valid = Array.isArray(list) && list.every((v) => v && RULES.includes(v.rule)
    && typeof v.from === 'string' && typeof v.to === 'string' && Object.keys(v).length === 3);
  if (!valid) throw new Error(`${KNOWN_FILE} phải là danh sách { rule, from, to }, rule là ${RULES.join(' hoặc ')}`);
  return list;
}

/** Mốc chưa khai featureRoots thì đây là lần đầu bật luật: danh sách hiện có được nhận làm hiện trạng. */
function isFirstTime(ctx) {
  const text = ctx.base.sha ? ctx.readBase(CONFIG_FILE) : null;
  if (text === null) return true;
  try { return !JSON.parse(text).featureRoots?.length; } catch { return false; }
}

/** Tách vi phạm thành lỗi và ghi chú. describe(v) trả { file, line, message, fix }. */
export function judge(ctx, rule, violations, describe) {
  const listed = parseKnown(ctx.read(KNOWN_FILE)).filter((v) => v.rule === rule);
  const atBase = isFirstTime(ctx) ? listed : parseKnown(ctx.readBase(KNOWN_FILE));
  const baseKeys = new Set(atBase.map(keyOf));
  const accepted = new Set(listed.map(keyOf).filter((k) => baseKeys.has(k)));
  const present = new Set(violations.map(keyOf));

  const findings = listed.filter((v) => !baseKeys.has(keyOf(v))).map((v) => ({
    file: KNOWN_FILE,
    message: `thêm vi phạm mới vào danh sách vi phạm cũ: ${v.from} -> ${v.to}`,
    fix: 'Bỏ mục này và sửa chỗ import. Danh sách chỉ được bớt, không được thêm.',
  }));
  const notes = [];
  for (const v of violations) {
    const d = describe(v);
    if (accepted.has(keyOf(v))) notes.push({ file: d.file, line: d.line, message: `vi phạm cũ, chưa dọn: ${d.message}` });
    else findings.push(d);
  }
  for (const v of listed) {
    if (accepted.has(keyOf(v)) && !present.has(keyOf(v))) notes.push({ file: KNOWN_FILE, message: `đã hết vi phạm, xóa mục này đi: ${v.from} -> ${v.to}` });
  }
  return { findings, notes };
}
