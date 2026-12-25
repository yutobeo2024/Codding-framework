// Đọc báo cáo mutation-testing và chấm từng dòng vừa đổi. Không tự tin vào chỗ nào báo cáo không nói tới.
import { mutantSite } from './site-id.mjs';
import { splitSource } from './source.mjs';

const CAUGHT = ['Killed', 'Timeout'];
const NOT_A_MUTANT = ['CompileError', 'RuntimeError'];
const lf = (text) => text.replaceAll('\r\n', '\n');

/** Báo cáo có đọc được không. Trả câu nói vì sao, hoặc null. */
export function reportProblem(report) {
  if (!report || typeof report.files !== 'object' || report.files === null) return 'báo cáo không có mục files';
  for (const [file, { source, mutants } = {}] of Object.entries(report.files)) {
    if (typeof source !== 'string' || !Array.isArray(mutants)) return `báo cáo thiếu source hay mutants của ${file}`;
    const ok = (p) => Number.isInteger(p?.line) && Number.isInteger(p?.column);
    if (!mutants.every((m) => typeof m?.status === 'string' && ok(m.location?.start) && ok(m.location?.end))) return `báo cáo có chỗ làm sai không rõ vị trí ở ${file}`;
  }
  return null;
}

/** Vị trí (tính từ đầu tệp) của những chuỗi là tham số trực tiếp của "new <Lớp>(…)". */
function errorArguments(source, classes) {
  const found = new Set();
  if (!classes.length) return found;
  const { code } = splitSource(source);
  const opens = new RegExp(`\\bnew\\s+(?:${classes.map((c) => c.replaceAll('$', '\\$')).join('|')})\\s*\\(`, 'g');
  for (const m of code.matchAll(opens)) {
    let depth = 1;
    let fresh = true; // vừa qua "(" hay "," nên ký tự kế tiếp mở đầu một tham số
    for (let i = m.index + m[0].length; i < code.length && depth > 0; i++) {
      const c = code[i];
      if (/\s/.test(c)) continue;
      if (depth === 1 && fresh && /['"`]/.test(c)) found.add(i);
      fresh = depth === 1 && c === ',';
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
  }
  return found;
}

/**
 * file: tên tệp; source: nội dung đang xét; lines: các dòng phải có test giữ; entry: mục của tệp trong báo cáo, có thể thiếu.
 * Trả { caught, weak, untried, silent }: caught là số chỗ test bắt được; weak và untried là [{ line, site, status, from, to }];
 * silent là những dòng không có cách làm sai nào được thử.
 */
export function judgeFile({ file, source, lines, entry, errorClasses }) {
  const text = lf(source);
  const out = { caught: 0, weak: [], untried: [], silent: [] };
  const seen = new Set();
  const wanted = new Set(lines);
  const messages = errorArguments(text, errorClasses);
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const offset = ({ line, column }) => starts[line - 1] + column - 1;

  for (const m of entry?.mutants ?? []) {
    const { start, end } = m.location;
    if (!wanted.has(start.line) || NOT_A_MUTANT.includes(m.status)) continue;
    if (m.mutatorName === 'StringLiteral' && messages.has(offset(start))) continue;
    seen.add(start.line);
    if (CAUGHT.includes(m.status)) { out.caught++; continue; }
    const place = { line: start.line, site: mutantSite(file, text, m), status: m.status, from: text.slice(offset(start), offset(end)), to: m.replacement ?? '' };
    (['Survived', 'NoCoverage'].includes(m.status) ? out.weak : out.untried).push(place);
  }
  out.silent = lines.filter((n) => !seen.has(n));
  return out;
}

/** Báo cáo có nói về đúng nội dung đang xét không. */
export const sameSource = (entry, source) => lf(entry.source) === lf(source);
