// Bản ghi của init: tệp nào trong harness/ do init chép vào, kèm mã băm.
import { createHash } from 'node:crypto';

export const RECORD_FILE = 'harness/installed.json';

/** Mã của nội dung, không tính kiểu xuống dòng: git trên Windows tự đổi. */
export const digest = (text) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');

/**
 * Trả hàm: tệp này có đúng như bản ghi trong chính thay đổi đang xét kê không. Chỉ dùng để bớt lời lặp, KHÔNG phải
 * bằng chứng tệp là bản gốc: ai sửa được tệp thì cũng sửa được mã trong bản ghi.
 */
export function kitFileCheck(ctx) {
  let record = null;
  try { record = JSON.parse(ctx.read(RECORD_FILE)); } catch { /* bản ghi hỏng: không tệp nào được coi là của bộ khung */ }
  const [files, hashes] = [record?.files, record?.hashes];
  if (!Array.isArray(files) || !Array.isArray(hashes)) return () => false;
  const known = new Map(files.map((f, i) => [f, hashes[i]]));
  return (p) => {
    if (!p.startsWith('harness/') || !known.has(p)) return false;
    const text = ctx.read(p);
    return text !== null && digest(text) === known.get(p);
  };
}
