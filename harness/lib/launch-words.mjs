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

const STALE_DAYS = 180;
/** Phần nối sau một ngày đã quá lâu, để người đọc biết mà xem lại. Chỉ nhắc, không chặn: máy không biết việc đó còn đúng không. */
export const ageNote = (date, now) => (now.getTime() - Date.parse(`${date}T00:00:00Z`) > STALE_DAYS * DAY ? ` đã quá ${STALE_DAYS} ngày, nên xem lại còn đúng không` : '');

const FULL = 'kiem-du';
/** Lộ bí mật và lộ dữ liệu chéo thì không ai bỏ qua được, kể cả qua lời bỏ qua kiem-du. */
const LOCKED_RULES = ['secrets', 'permissions'];

/** "kiem-du: a, b" thành ['a', 'b'], "kiem-du" thành []; không phải mục này thì null. */
function rulesIn(cell) {
  const [, list] = /^kiem-du\s*(?::(.*))?$/.exec(cell) ?? [null, null];
  return list === null ? null : (list ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Luật mà lời bỏ qua phải kèm mã của nội dung lúc ghi, "review@<mã>": không thì lời cũ che luôn lỗi của code viết sau này. */
export const BOUND_RULES = ['review', 'migration-safety'];

/** Lời bỏ qua kiem-du phải kể đúng tên luật: không kể thì một lời cũ che mọi lỗi về sau. Thiếu mã thì mục kiem-du báo, vì ở đó mới biết mã. */
function ruleProblem(named, rules) {
  if (!named.length) return `bỏ qua "${FULL}" phải ghi tên từng luật đang đỏ, ví dụ "${FULL}: commands, max-lines"`;
  const list = named.map((n) => { const [rule, ...code] = n.split('@'); return { rule, code: code.length ? code.join('@') : null }; });
  const locked = list.find((n) => LOCKED_RULES.includes(n.rule));
  if (locked) return `luật "${locked.rule}" không được bỏ qua`;
  const strange = list.find((n) => !rules.includes(n.rule));
  if (strange) return `luật "${strange.rule}" không có thật`;
  const extra = list.find((n) => n.code !== null && !BOUND_RULES.includes(n.rule));
  if (extra) return `luật "${extra.rule}" không dùng mã, chỉ ghi tên`;
  const wrong = list.find((n) => n.code !== null && !/^[0-9a-f]{16}$/.test(n.code));
  return wrong ? `mã "${wrong.code}" sai dạng, chép đúng 16 chữ số máy đưa` : null;
}

/**
 * own: mã các việc chủ dự án tự làm. items: mọi mã mục. locked: mã mục không được bỏ qua. rules: mã mọi luật của --full.
 * Trả { done, rotated, approved, skipped, rules, problems }: ba phần đầu là Map(mã → ngày), skipped là Map(mã → { reason, date }),
 * rules là Map(mã luật, có khi kèm "@<mã nội dung>" → { reason, date }) lấy từ các dòng "kiem-du: …", problems là [{ line, message }], những dòng không có tác dụng.
 */
export function readWords(text, { own, items, locked, rules = [], now }) {
  const out = { done: new Map(), rotated: new Map(), approved: new Map(), skipped: new Map(), rules: new Map(), problems: [] };
  const bad = (line, message) => out.problems.push({ line, message });
  for (const block of tableBlocks(text ?? '')) {
    const [head, ...body] = block;
    const title = cellsOf(head.raw).join('|').toLowerCase();
    const kind = Object.keys(TABLES).find((k) => TABLES[k].join('|').toLowerCase() === title);
    if (!kind) { bad(head.line, `bảng có tiêu đề lạ nên cả bảng không có tác dụng: ${head.raw.trim()}`); continue; }
    for (const { line, raw } of body.filter((b) => !isRule(b.raw))) {
      const cells = cellsOf(raw);
      if (cells.length !== TABLES[kind].length) { bad(line, `có ${cells.length} ô, cần ${TABLES[kind].length}`); continue; }
      const cell = cells[0].replaceAll('`', '').trim();
      const named = kind === 'skipped' ? rulesIn(cell) : null;
      const id = named ? FULL : cell;
      const date = cells.at(-1);
      if (kind === 'done' && !date) continue; // dòng của mẫu, chưa làm
      if (cells.every((c) => !c)) continue;
      const known = { done: own, skipped: items }[kind];
      const wrong = known && !known.includes(id) ? `mã "${id}" không có thật`
        : kind === 'skipped' && locked.includes(id) ? `mục "${id}" không được bỏ qua`
          : kind === 'skipped' && !cells[1] ? `bỏ qua "${id}" mà thiếu lý do`
            : !id ? 'thiếu mã' : (named && ruleProblem(named, rules)) ?? dateProblem(date, now);
      if (wrong) bad(line, wrong);
      else if (named) for (const rule of named) out.rules.set(rule, { reason: cells[1], date });
      else out[kind].set(id, kind === 'skipped' ? { reason: cells[1], date } : date);
    }
  }
  return out;
}
