// Ngoại lệ trong harness.json: bỏ lỗi đúng luật, đúng tệp, còn hạn.
import { matchGlob } from './glob.mjs';

/** Hết hạn khi đã qua hết ngày ghi, tính theo UTC. */
export function isExpired(exception, now) {
  return now.getTime() >= Date.parse(`${exception.expires}T00:00:00Z`) + 24 * 60 * 60 * 1000;
}

/** Ngoại lệ hết hạn luôn được nhắc, kể cả khi không còn lỗi nào cần nó: để quên trong cấu hình thì không ai dọn. */
export const expiredNotes = (exceptions, now) => exceptions.filter((e) => isExpired(e, now))
  .map((e) => ({ file: e.file, message: `ngoại lệ của luật ${e.rule} đã hết hạn ${e.expires}, cần gỡ khỏi harness.json hoặc xin gia hạn` }));

/**
 * Áp ngoại lệ vào kết quả một luật. Ngoại lệ hết hạn không che lỗi; nếu tệp không bị chạm
 * thì lỗi chuyển thành ghi chú, để một bản sửa không liên quan không bị kẹt.
 * Lỗi có amount (số test bị bớt) chỉ được miễn khi ngoại lệ ghi maxDrop đủ lớn. Lỗi có sha256 (nội dung tệp) chỉ được
 * miễn khi ngoại lệ ghi đúng mã đó.
 */
export function applyExceptions(result, { exceptions, touched, now }) {
  if (!result.findings?.length) return result;
  const findings = [];
  const notes = [...(result.notes ?? [])];
  for (const f of result.findings) {
    const matching = exceptions.filter((e) => e.rule === result.id && f.file && matchGlob(f.file, e.file)
      && (f.amount === undefined || (e.maxDrop ?? 0) >= f.amount) && (f.sha256 === undefined || e.sha256 === f.sha256));
    const active = matching.find((e) => !isExpired(e, now));
    if (active) { notes.push({ file: f.file, message: `được miễn tới ${active.expires}: ${active.reason}` }); continue; }
    // file "." là lỗi tính trên cả repo, nên lúc nào cũng coi như bị chạm.
    if (matching.length && f.file !== '.' && !touched.has(f.file)) {
      notes.push({ file: f.file, message: `ngoại lệ đã hết hạn ${matching[0].expires}, cần dọn: ${f.message}` });
      continue;
    }
    findings.push(matching.length ? { ...f, message: `${f.message} (ngoại lệ đã hết hạn ${matching[0].expires})` } : f);
  }
  const status = result.status === 'fail' && !findings.length ? 'ok' : result.status;
  return { ...result, status, findings, notes };
}
