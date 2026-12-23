// Mã riêng của từng chỗ phải phân xử, để lời phân xử một chỗ không miễn luôn chỗ khác.
// Không dùng số dòng: thêm một dòng phía trên là lệch. Dòng giống hệt nhau trong tệp thì đếm thứ tự xuất hiện.
import { createHash } from 'node:crypto';

const splitLines = (source) => source.split(/\r?\n/);

/** Dòng số line (từ 1): chữ đã bỏ thụt lề, độ thụt, và nó là lần xuất hiện thứ mấy trong tệp. */
function locate(file, lines, line) {
  const raw = lines[line - 1];
  if (raw === undefined) throw new Error(`${file} không có dòng ${line}`);
  const text = raw.trim();
  return { text, indent: raw.length - raw.trimStart().length, nth: lines.slice(0, line - 1).filter((l) => l.trim() === text).length };
}

const hash = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 10);

/**
 * mutant: một mục của báo cáo mutation-testing, dòng và cột tính từ 1, cột cuối không gồm.
 * Phải có cả đoạn chữ bị thay: "a || b" và "a" cùng bắt đầu ở một cột và cùng đổi thành "false" được.
 */
export function mutantSite(file, source, { mutatorName, replacement = '', location: { start, end } }) {
  const lines = splitLines(source);
  const { text, indent, nth } = locate(file, lines, start.line);
  const span = lines.slice(start.line - 1, end.line);
  span[span.length - 1] = span.at(-1).slice(0, end.column - 1);
  span[0] = span[0].slice(start.column - 1);
  const original = span.map((l) => l.trim()).join('\n');
  return hash([file, text, nth, start.column - 1 - indent, original, mutatorName, replacement]);
}

/** kind: 'no-mutant' là dòng máy không có cách làm sai; 'deleted' là dòng bị xóa, khi đó source là bản ở mốc. */
export function lineSite(file, source, line, kind) {
  const { text, nth } = locate(file, splitLines(source), line);
  return hash([file, text, nth, kind]);
}
