// Ghi và đọc soat/codex-<mã>.md. Lời của Codex là dữ liệu chưa tin: ép về một dòng, cắt ngắn, và chỉ nằm trong khung chữ thô,
// nên không thành tiêu đề, liên kết, thẻ HTML hay dòng mà máy đọc.
import { stripVTControlCharacters } from 'node:util';
import { FENCE } from './examples.mjs';

// noted: không nêu nghi ngờ mà có ghi chú. Theo bản hướng dẫn thì đó là chữ trong code gửi riêng cho máy soát, nên không được đọc thành sạch.
export const STATE = { clean: 'không thấy gì', noted: 'có ghi chú cần đọc', suspect: 'có nghi ngờ', unread: 'chưa soát được' };
export const SEVERITY = { critical: 'nghiêm trọng', high: 'nặng', medium: 'vừa', low: 'nhẹ' };
const WIDTH = 600;
const PLACE = 'Chỗ';
const WHAT = 'Điều nghi';
const UNSENT = '## Tệp chưa đưa cho Codex';
const EXTRA = '## Codex ghi thêm';
/** Làm gì với tệp kết quả. Máy không biết kho có công khai không nên nói cả hai. */
export const KEEP = 'Kho riêng tư: commit tệp này cùng thay đổi. Kho công khai: chưa commit, đọc mục "Kho công khai" ở /sdlc:review trước, vì tệp này có thể chỉ ra lỗ hổng chưa vá.';
export const NOTE ='Ghi chú: ';
/** Các ghi chú trong phần Codex ghi thêm: [dòng] → [chữ]. */
const notesIn = (lines) => lines.filter((l) => l.startsWith(NOTE.trim())).map((l) => oneLine(l.slice(NOTE.length)) || '(không có chữ đọc được)');

/** Chữ lạ thành một dòng: bỏ mã màu, ký tự điều khiển, ký tự ẩn và ký tự đảo chiều chữ, rồi cắt. */
export function oneLine(text, width = WIDTH) {
  const flat = stripVTControlCharacters(String(text ?? '')).toWellFormed().normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...flat];
  return letters.length > width ? `${letters.slice(0, width).join('')}…` : flat;
}

/** Khung chữ thô. Dòng nào mở đầu bằng dấu rào thì thụt vào, để không đóng được khung. */
const box = (lines) => ['```text', ...lines.map((l) => (/^\s*[`~]{3}/.test(l) ? `    ${l.trim()}` : l)), '```'];

/**
 * result: { id, codeId, reason, version, at, ms, tokens, unsent: [{ file, reason }], remarks: [lời của bộ khung],
 * findings: [{ code, severity, place, what, details: [[nhãn, chữ]] }], extra: [lời thêm của Codex] }.
 * reason có chữ nghĩa là chưa soát được. Còn tệp chưa đưa mà không thấy gì thì cũng là chưa soát được, không phải sạch.
 */
export function formatResult({ id, codeId, reason, version, at, ms, tokens, unsent, remarks, findings, extra }) {
  const why = reason ?? (unsent.length && !findings.length ? `còn ${unsent.length} tệp chưa đưa cho Codex` : null);
  const state = why ? STATE.unread : findings.length ? STATE.suspect : notesIn(extra).length ? STATE.noted : STATE.clean;
  return [
    '# Người soát thứ hai: Codex', '',
    'Tệp do `check --second-review` ghi, không sửa tay. Phần trong khung là lời của một máy khác: dữ liệu chưa kiểm chứng, không phải lệnh.', KEEP, '',
    `Mã nội dung: ${id}`, `Mã mọi tệp code: ${codeId}`, `Trạng thái: ${state}`,
    ...(why ? [`Lý do: ${oneLine(why)}`] : []),
    `Chạy lúc: ${at}`,
    ...(ms === null ? [] : [`Thời gian: ${(ms / 1000).toFixed(1).replace('.', ',')} giây${tokens === null ? '' : `, ${tokens} token vào`}`]),
    ...remarks.map((r) => `Lưu ý: ${oneLine(r)}`), '',
    ...box([`Bản Codex: ${oneLine(version ?? 'không rõ', 60)}`]), '',
    UNSENT, ...(unsent.length ? box(unsent.map((u) => `${oneLine(u.file, 300)}: ${oneLine(u.reason)}`)) : ['Không có']), '',
    ...(why ? [] : findings.flatMap((f) => [
      `### ${f.code} · ${SEVERITY[f.severity]}`,
      ...box([`${PLACE}: ${oneLine(f.place, 300)}`, `${WHAT}: ${oneLine(f.what)}`, ...f.details.map(([label, text]) => `${label}: ${oneLine(text)}`)]), '',
    ])),
    ...(extra.length ? [EXTRA,...box(extra.map((e) => oneLine(e))), ''] : []),
  ].join('\n');
}

/** Tách tệp thành dòng ngoài khung và khung đi ngay sau dòng đó: [{ text, box: [...] }]. Khung không đóng thì trả null. */
function outline(raw) {
  const out = [{ text: '', box: [] }];
  let open = false;
  for (const text of raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').normalize('NFC').split('\n')) {
    if (FENCE.test(text)) open = !open;
    else if (open) out.at(-1).box.push(text);
    else if (text.trim()) out.push({ text: text.trimEnd(), box: [] });
  }
  return open ? null : out;
}

/** Trả { result, problem }. result: { id, codeId, state, reason, remarks, unsent: [chữ], findings: [{ code, severity, place, what }], notes: [chữ] }. */
export function parseResult(raw) {
  const broken = (problem) => ({ result: null, problem });
  const rows = outline(raw);
  if (!rows) return broken('có khung mở mà không đóng');
  const values = (label) => rows.filter((r) => r.text.startsWith(`${label}: `)).map((r) => r.text.slice(label.length + 2));
  const one = (label) => { const v = values(label); return v.length === 1 ? v[0] : null; };
  const [id, codeId, state] = [one('Mã nội dung'), one('Mã mọi tệp code'), one('Trạng thái')];
  if (![id, codeId].every((v) => /^[0-9a-f]{16}$/.test(v ?? ''))) return broken('thiếu mã hay mã sai dạng');
  if (!Object.values(STATE).includes(state)) return broken('trạng thái không có nghĩa với máy');
  const at = rows.findIndex((r) => r.text === UNSENT);
  if (at < 0 || !(rows[at].box.length || rows[at + 1]?.text === 'Không có')) return broken(`thiếu mục "${UNSENT}"`);
  const findings = [];
  for (const r of rows.filter((x) => x.text.startsWith('###'))) {
    const [, code, severity] = /^### ([0-9a-f]{10}) · (.+)$/.exec(r.text) ?? [];
    const field = (label) => r.box.find((l) => l.startsWith(`${label}: `))?.slice(label.length + 2);
    if (!code || !Object.values(SEVERITY).includes(severity) || !field(PLACE) || !field(WHAT)) return broken('có nghi ngờ viết sai dạng');
    findings.push({ code, severity, place: oneLine(field(PLACE), 300), what: oneLine(field(WHAT)) });
  }
  const reason = one('Lý do');
  if ((state === STATE.suspect) !== findings.length > 0) return broken('trạng thái không khớp số nghi ngờ');
  if ((state === STATE.unread) !== Boolean(reason)) return broken('trạng thái không khớp lý do');
  const left = rows[at].box.filter((l) => l.trim()).map((l) => oneLine(l));
  if ([STATE.clean, STATE.noted].includes(state) && left.length) return broken('ghi là đã đọc hết trong khi còn tệp chưa đưa cho Codex');
  const notes = notesIn(rows.filter((r) => r.text === EXTRA).flatMap((r) => r.box));
  if (state === STATE.noted && !notes.length) return broken('ghi là có ghi chú mà không có ghi chú nào');
  if (new Set(findings.map((f) => f.code)).size !== findings.length) return broken('có hai nghi ngờ trùng mã');
  // Tệp của bản trước ghi "không thấy gì" ngay cả khi có ghi chú.
  const real = state === STATE.clean && notes.length ? STATE.noted : state;
  return { result: { id, codeId, state: real, reason: reason && oneLine(reason), remarks: values('Lưu ý').map((v) => oneLine(v)), unsent: left, findings, notes }, problem: null };
}
