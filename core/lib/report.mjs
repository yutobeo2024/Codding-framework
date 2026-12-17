// Ghép kết quả các luật thành một trong ba loại, rồi in cho người đọc.
export const EXIT = { green: 0, red: 1, unchecked: 3 };
const MAX_FINDINGS = 20;
export const LABEL = { ok: 'đạt', fail: 'LỖI', unchecked: 'CHƯA KIỂM', deferred: 'CHỜ --full', 'not-applicable': 'CHƯA ÁP DỤNG' };
export const NEEDS_REASON = ['unchecked', 'deferred', 'not-applicable'];

/** results: [{ id, title, status, findings, notes, reason, ms }] */
export function overall(results) {
  if (results.some((r) => r.status === 'fail')) return 'red';
  if (results.some((r) => r.status === 'unchecked')) return 'unchecked';
  return 'green';
}

const place = (f) => (f.file ? `${f.file}${f.line ? `:${f.line}` : ''}: ` : '');

export function formatReport(results, { ci = false } = {}) {
  const out = [];
  const guard = results.find((r) => r.id === 'guard-files');
  const noteLines = (r) => (r.notes ?? []).map((n) => `  - ${place(n)}${n.message}`);
  if (guard?.notes?.length) out.push('TỆP CANH GÁC BỊ ĐỔI, người phải xem:', ...noteLines(guard), '');

  const findings = results.flatMap((r) => (r.findings ?? []).map((f) => ({ ...f, id: r.id })));
  for (const f of findings.slice(0, MAX_FINDINGS)) {
    out.push(`LỖI [${f.id}] ${place(f)}${f.message}`);
    if (f.fix) out.push(`  Cách sửa: ${f.fix}`);
  }
  if (findings.length > MAX_FINDINGS) out.push(`… còn ${findings.length - MAX_FINDINGS} lỗi nữa.`);
  if (findings.length) out.push('');

  const others = results.filter((r) => r !== guard && r.notes?.length);
  if (others.length) out.push('CẦN NGƯỜI XEM, không tính là lỗi:', ...others.flatMap((r) => noteLines(r)), '');

  out.push('Từng phép kiểm:');
  for (const r of results) {
    out.push(`  ${LABEL[r.status]}: ${r.title} [${r.id}]${r.reason ? ` (${r.reason})` : ''}, ${(r.ms / 1000).toFixed(1)} giây`);
  }
  const kind = overall(results);
  const waiting = results.filter((r) => r.status === 'deferred').length;
  const ending = {
    green: waiting ? `XANH bản nhanh, còn ${waiting} phép kiểm chờ --full` : 'XANH',
    red: 'ĐỎ',
    unchecked: ci ? 'CHƯA KIỂM: trên CI tính là đỏ' : 'CHƯA KIỂM: không thấy lỗi, nhưng còn phép kiểm chưa chạy được',
  };
  out.push('', `KẾT QUẢ: ${ending[kind]}`);
  return out.join('\n');
}
