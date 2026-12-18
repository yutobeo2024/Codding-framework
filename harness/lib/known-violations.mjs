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

/** harness.json ở mốc; null khi mốc chưa có. Hỏng thì coi như cấu hình hiện tại, để không nới nhầm. */
function configAtBase(ctx) {
  const text = ctx.base.sha ? ctx.readBase(CONFIG_FILE) : null;
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return ctx.config; }
}

/**
 * Tách vi phạm thành lỗi và ghi chú. describe(v) trả { file, line, message, fix }.
 * inScope(v, config): cấu hình đó có xét cặp from, to này không. Mục nằm ngoài phạm vi của mốc là hiện trạng
 * vừa lọt vào phạm vi khi bật luật hay khai thêm thư mục, nên được ghi vào danh sách.
 */
export function judge(ctx, rule, violations, describe, inScope) {
  const listed = parseKnown(ctx.read(KNOWN_FILE)).filter((v) => v.rule === rule);
  const before = configAtBase(ctx);
  const baseKeys = new Set([
    ...(ctx.base.sha ? parseKnown(ctx.readBase(KNOWN_FILE)) : []),
    ...listed.filter((v) => before === null || !inScope(v, before)),
  ].map(keyOf));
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
    if (accepted.has(keyOf(v)) && !present.has(keyOf(v)) && inScope(v, ctx.config)) notes.push({ file: KNOWN_FILE, message: `đã hết vi phạm, xóa mục này đi: ${v.from} -> ${v.to}` });
  }
  return { findings, notes };
}
