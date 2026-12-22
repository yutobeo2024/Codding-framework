// Đọc báo cáo soát soat/<tên>.md: mã nội dung, tệp chưa xem, lời phân xử. Ngữ pháp: docs/v1-contract.md của kho bộ khung.
// Dòng trông giống mà sai dạng là lỗi: lặng lẽ bỏ qua thì người soát tưởng đã ghi mà máy không nhận.
import { FENCE, fold, normalizeText } from './examples.mjs';
import { currentBranch, git } from './git.mjs';
import { contentId, isReport } from './heavy.mjs';

export const HARMLESS = 'vô hại';
/** Xếp từ nhẹ tới nặng: một chỗ có hai lời khác nhau thì lời nặng hơn thắng. */
const VERDICTS = [HARMLESS, 'chưa rõ', 'có hại'];
const COLUMNS = ['mã', 'kết luận', 'dòng quyết định', 'lý do'];

const UNREAD = 'Tệp Nặng chưa xem';
const JUDGED = 'Phân xử';
const ID_LINE = /^Mã nội dung: ([0-9a-f]{16})$/;
const DECORATION = /^(?:[\s>*+_#`\-–—•]|\d+[.)]\s)+/;
const FIX = {
  id: 'Viết riêng một dòng, từ đầu dòng: Mã nội dung: <16 chữ số do check --full in ra>.',
  heading: `Tiêu đề viết đúng "## ${UNREAD}" hoặc "## ${JUDGED}", mỗi mục một lần.`,
  unread: `Dưới "## ${UNREAD}" ghi "Không có", hoặc mỗi tệp một dòng "- đường/dẫn: vì sao".`,
  table: 'Viết theo mẫu: | Mã | Kết luận | Dòng quyết định | Lý do |, kết luận là "vô hại", "có hại" hoặc "chưa rõ".',
};

const bare = (cell) => cell.trim().replace(/^`(.*)`$/, '$1').trim();
/** Cột cuối là lời nên giữ cả dấu "|" trong đó, ví dụ a || b. */
function cellsOf(row) {
  const cells = row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
  return [...cells.slice(0, 3).map(bare), cells.slice(3).join('|').replaceAll('\\|', '|').trim()];
}

function readUnread(lines, heading, bad) {
  const files = [];
  let none = false;
  for (const { line, text } of lines) {
    const item = /^- +(\S.*?): +(\S.*)$/.exec(text.trimEnd());
    if (/^(?:- +)?không có\.?$/i.test(text.trim())) none = true;
    else if (item) files.push({ line, file: bare(item[1]), why: item[2] });
    else bad(line, `dòng này không phải tên tệp kèm lý do: ${text.trim()}`, FIX.unread);
  }
  if (!lines.length) bad(heading, `mục "${UNREAD}" để trống`, FIX.unread);
  if (none && files.length) bad(files[0].line, 'vừa ghi "Không có" vừa kể tên tệp', FIX.unread);
  return files;
}

function readVerdicts(lines, bad) {
  const verdicts = [];
  let header = false;
  for (const { line, text } of lines) {
    if (!text.trim().startsWith('|')) {
      if (/\b[0-9a-f]{10}\b/.test(text)) bad(line, 'lời phân xử nằm ngoài bảng nên máy không nhận', FIX.table);
      continue;
    }
    const cells = cellsOf(text);
    if (!header) {
      header = true;
      if (cells.map((c) => c.toLowerCase()).join('|') !== COLUMNS.join('|')) bad(line, 'dòng đầu của bảng phân xử sai tên cột', FIX.table);
      continue;
    }
    if (/^[\s:|-]+$/.test(text)) continue;
    const [site, said, place, reason] = cells;
    const verdict = normalizeText(said);
    if (!/^[0-9a-f]{10}$/.test(site)) bad(line, `mã "${site}" sai dạng, mã chỗ có 10 chữ số hệ 16`, FIX.table);
    else if (!VERDICTS.includes(verdict)) bad(line, `kết luận "${said}" không có nghĩa với máy`, FIX.table);
    else verdicts.push({ line, site, verdict, place: place.replaceAll('\\', '/'), reason });
  }
  return verdicts;
}

/**
 * Trả { id, unread, verdicts, errors }. unread: [{ line, file, why }], hoặc null khi thiếu mục đó.
 * verdicts: [{ line, site, verdict, place, reason }]. errors: [{ line, message, fix }].
 */
export function parseReport(raw) {
  const errors = [];
  const bad = (line, message, fix) => errors.push({ line, message, fix });
  const sections = new Map();
  let id = null;
  let current = null;
  let fence = null;
  raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').normalize('NFC').split('\n').forEach((text, i) => {
    const line = i + 1;
    const mark = FENCE.exec(text)?.[1];
    if (fence) {
      if (mark && mark[0] === fence.mark[0] && mark.length >= fence.mark.length && text.trim() === mark) fence = null;
      return;
    }
    if (mark) { fence = { mark, line }; return; }
    const found = ID_LINE.exec(text.trimEnd());
    const plain = fold(text).replace(DECORATION, '').trim();
    if (found) {
      if (id && id !== found[1]) bad(line, 'có hai mã nội dung khác nhau', FIX.id);
      id ??= found[1];
      return;
    }
    if (/^ma noi dung\b\W*(?:[:=]|[0-9a-f]{4,})/.test(plain)) { bad(line, `dòng "Mã nội dung" sai dạng: ${text.trim()}`, FIX.id); return; }
    const name = [UNREAD, JUDGED].find((n) => fold(n) === plain.replace(/[\s:.*_]+$/, ''));
    if (name) {
      if (text.trimEnd().toLowerCase() !== `## ${name}`.toLowerCase()) bad(line, `tiêu đề mục "${name}" sai dạng: ${text.trim()}`, FIX.heading);
      if (sections.has(name)) bad(line, `có hai mục "${name}"`, FIX.heading);
      else sections.set(name, { line, lines: [] });
      current = sections.get(name);
    } else if (/^#{1,6}\s/.test(text)) current = null;
    else if (current && text.trim()) current.lines.push({ line, text });
  });
  if (fence) bad(fence.line, 'khối code mở mà không đóng, phần phía sau không ai đọc', `Thêm một dòng ${fence.mark} ở cuối khối.`);
  if (!id && !errors.some((e) => e.fix === FIX.id)) bad(1, 'không có dòng "Mã nội dung: …"', FIX.id);
  const unread = sections.get(UNREAD);
  return {
    id,
    unread: unread ? readUnread(unread.lines, unread.line, bad) : null,
    verdicts: readVerdicts(sections.get(JUDGED)?.lines ?? [], bad),
    errors: errors.sort((a, b) => a.line - b.line),
  };
}

/** Thay đổi đã nằm ở nhánh chính: đã qua phép kiểm ở PR, và một lần đẩy có thể gồm nhiều PR nên không còn một mã chung. */
export function isMerged({ ci, base, root, config, level }) {
  if (ci) return currentBranch(root) === config.mainBranches[0];
  if (base.kind !== 'parent') return false;
  // Đứng ở nhánh chính mà phần Nặng còn sửa dở thì chưa qua PR nào.
  const pending = level.files.length ? git(root, ['--literal-pathspecs', 'status', '--porcelain', '--untracked-files=all', '--', ...level.files]) : { code: 0, stdout: '' };
  return pending.code === 0 && !pending.stdout.trim();
}

/**
 * Báo cáo nằm trong thay đổi này: { id, reports, active }. id là mã phải ghi; active là những báo cáo có hiệu lực.
 * Báo cáo có sẵn ở mốc là của việc khác nên không tính. Đã gộp thì mọi báo cáo trong thay đổi đều có hiệu lực.
 */
export function readReports(ctx) {
  const id = contentId(ctx);
  const reports = ctx.changes.filter((c) => c.status !== 'D' && isReport(c.path))
    .map((c) => ({ file: c.path, text: ctx.read(c.path) ?? '' })).map((r) => ({ ...r, ...parseReport(r.text) }));
  return { id, reports, active: isMerged(ctx) ? reports : reports.filter((r) => r.id === id) };
}

/** Vì sao một lời "vô hại" không dùng được; null là dùng được. */
function harmlessProblem(ctx, files, { place, reason }) {
  if (!reason) return 'thiếu lý do';
  const [, file, line] = /^(.+):([1-9]\d*)$/.exec(place) ?? [];
  if (!file) return `dòng quyết định "${place}" phải viết là tệp:dòng`;
  if (isReport(file) || !files.has(file)) return `dòng quyết định ${place} không có thật trong bản đang xét`;
  const text = (ctx.read(file) ?? '').split(/\r?\n/)[Number(line) - 1];
  if (text === undefined) return `dòng quyết định ${place} không có thật trong bản đang xét`;
  return text.trim() ? null : `dòng quyết định ${place} là dòng trống`;
}

/** Trả hàm (mã chỗ) → null khi chưa ai phân xử, không thì { ok, text }: ok là gỡ được, text là lời để in kèm. */
export function verdictBook(ctx) {
  const rows = readReports(ctx).active.flatMap((r) => r.verdicts.map((v) => ({ ...v, from: r.file })));
  const files = new Set(rows.length ? ctx.files() : []);
  return (site) => {
    const own = rows.filter((r) => r.site === site).map((r) => ({ ...r, problem: r.verdict === HARMLESS ? harmlessProblem(ctx, files, r) : null }));
    if (!own.length) return null;
    const weight = (r) => VERDICTS.indexOf(r.verdict);
    const row = own.sort((a, b) => weight(b) - weight(a) || Number(Boolean(a.problem)) - Number(Boolean(b.problem)))[0];
    const said = `${row.from}:${row.line} ghi ${row.verdict}`;
    if (row.verdict !== HARMLESS) return { ok: false, text: `${said}${row.reason ? `: ${row.reason}` : ''}` };
    return row.problem ? { ok: false, text: `${said} nhưng không dùng được: ${row.problem}` } : { ok: true, text: `${said}: ${row.reason}` };
  };
}
