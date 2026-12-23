// Đọc ra-mat.md, chỗ duy nhất giữ lời của chủ dự án trước khi ra mắt. Dòng không hợp lệ thì không có tác dụng và được
// nêu tên: lặng lẽ bỏ qua thì chủ dự án tưởng đã ghi xong.
import { cellsOf, isRule, tableBlocks } from './permission-table.mjs';

export const WORDS_FILE = 'ra-mat.md';
/** Mỗi bảng nhận ra bằng đúng dòng tiêu đề của nó. */
const TABLES = {
  done: ['Mã', 'Việc', 'Ngày'],
  rotated: ['Mã chỗ lộ', 'Ngày'],
  approved: ['Mã nội dung', 'Ngày'],
  skipped: ['Mã mục', 'Lý do', 'Ngày'],
};
const DAY = 24 * 60 * 60 * 1000;
/** Nơi có ngày sớm nhất đi trước giờ UTC 14 tiếng, nên hôm nay ở đó chưa phải là tương lai. */
const AHEAD = 14 * 60 * 60 * 1000;

/** Vì sao một ngày không dùng được; null là dùng được. */
function dateProblem(text, now) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== text) return `ngày "${text}" sai dạng, viết năm-tháng-ngày, ví dụ 2026-01-31`;
  return at > Math.floor((now.getTime() + AHEAD) / DAY) * DAY ? `ngày ${text} ở tương lai` : null;
}

/**
 * own: mã các việc chủ dự án tự làm. items: mọi mã mục. locked: mã mục không được bỏ qua.
 * Trả { done, rotated, approved, skipped, problems }: ba phần đầu là Map(mã → ngày), skipped là Map(mã → { reason, date }),
 * problems là [{ line, message }], những dòng không có tác dụng.
 */
export function readWords(text, { own, items, locked, now }) {
  const out = { done: new Map(), rotated: new Map(), approved: new Map(), skipped: new Map(), problems: [] };
  const bad = (line, message) => out.problems.push({ line, message });
  for (const block of tableBlocks(text ?? '')) {
    const [head, ...body] = block;
    const title = cellsOf(head.raw).join('|').toLowerCase();
    const kind = Object.keys(TABLES).find((k) => TABLES[k].join('|').toLowerCase() === title);
    if (!kind) { bad(head.line, `bảng có tiêu đề lạ nên cả bảng không có tác dụng: ${head.raw.trim()}`); continue; }
    for (const { line, raw } of body.filter((b) => !isRule(b.raw))) {
      const cells = cellsOf(raw);
      if (cells.length !== TABLES[kind].length) { bad(line, `có ${cells.length} ô, cần ${TABLES[kind].length}`); continue; }
      const id = cells[0].replace(/^`(.*)`$/, '$1');
      const date = cells.at(-1);
      if (kind === 'done' && !date) continue; // dòng của mẫu, chưa làm
      if (cells.every((c) => !c)) continue;
      const known = { done: own, skipped: items }[kind];
      const wrong = known && !known.includes(id) ? `mã "${id}" không có thật`
        : kind === 'skipped' && locked.includes(id) ? `mục "${id}" không được bỏ qua`
          : kind === 'skipped' && !cells[1] ? `bỏ qua "${id}" mà thiếu lý do`
            : !id ? 'thiếu mã' : dateProblem(date, now);
      if (wrong) bad(line, wrong);
      else out[kind].set(id, kind === 'skipped' ? { reason: cells[1], date } : date);
    }
  }
  return out;
}
