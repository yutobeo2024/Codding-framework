// So kết quả một lần chạy với danh sách ví dụ. Đi theo ví dụ, không theo kịch bản: ví dụ thiếu bằng chứng
// thì hiện ra là thiếu. Trang và check cùng lấy danh sách lỗi ở đây nên không lệch nhau được.
import fs from 'node:fs';
import path from 'node:path';

import { forbiddenOutside, missingOnScreen } from './examples.mjs';

const SHOWN_TEXT = 300;
/** Khung nhúng nằm ngay trên màn hình cuối nên chữ cấm ở đó là đỏ; cửa sổ khác, hộp thoại thì chỉ nhắc người xem. */
export const FRAME = 'khung nhúng';

// Lỗi kiểu "missing" là chưa có bằng chứng (trang: CHƯA ĐỦ BẰNG CHỨNG), "failed" là đã thấy sai (KHÔNG ĐẠT).
const FIX = {
  missing: 'Chạy lại "node harness/check.mjs --evidence <việc>" sau khi sửa kịch bản hoặc cấu hình; không gỡ ví dụ để cho qua.',
  failed: 'Mở trang bằng chứng xem ảnh màn hình cuối. App sai thì sửa app; dòng so lệch chữ với giao diện thì đề xuất sửa vi-du.md, không sửa lỏng kịch bản.',
};

const firstLines = (s, n = 4) => String(s ?? '').replace(/\u001B\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim()).slice(0, n).join('\n    ');
const excerpt = (s) => { const flat = s.replace(/\s+/g, ' ').trim(); return flat.length > SHOWN_TEXT ? `${flat.slice(0, SHOWN_TEXT)}…` : flat; };

/** Đường dẫn tuyệt đối của ảnh, null khi ảnh không có thật hoặc nằm ngoài thư mục kết quả. */
export function imagePath(out, image) {
  if (typeof image !== 'string') return null;
  const abs = path.resolve(out, image);
  return abs.startsWith(out + path.sep) && fs.existsSync(abs) ? abs : null;
}

/** Vì sao lần chạy này không chứng minh được ví dụ; null là đạt. Trả { kind, message }. */
function judgeOne(example, items, { run, out }) {
  const missing = (message) => ({ kind: 'missing', message });
  const failed = (message) => ({ kind: 'failed', message });
  if (!items.length) return missing('không có kết quả');
  const last = items.at(-1);
  if (last.status === 'skipped' || last.status === 'interrupted') return missing('ví dụ bị bỏ qua hoặc chạy dở');
  if (last.status !== 'passed') return failed(`kịch bản trượt: ${firstLines(last.error) || last.status}`);
  if (items.length > 1) return failed(items.some((i) => i.attempt > 0) ? 'phải chạy lại mới đạt' : 'có hơn một kết quả cho cùng ví dụ');
  if (last.server !== run) return missing('app vừa xem không phải bản do lần kiểm này bật (mã lần chạy lệch)');
  // Kịch bản bắt lỗi của step() rồi đi tiếp thì test vẫn "passed", nhưng thao tác đó đã không làm được.
  const broken = (last.steps ?? []).findIndex((s) => s.ok === false);
  if (broken >= 0) {
    const { who, say, error } = last.steps[broken];
    return failed(`bước ${broken + 1} hỏng mà kịch bản vẫn đi tiếp (${who}: ${say}): ${firstLines(error, 2)}`);
  }
  if (!last.final) return failed('không có màn hình cuối: kịch bản không có bước nào, hoặc không dùng step() của bộ khung');
  if (last.final.problem) return failed(`màn hình cuối không dùng được: ${last.final.problem}`);
  if (!imagePath(out, last.final.image)) return missing('thiếu ảnh màn hình cuối');
  const { missing: absent, forbidden } = missingOnScreen(example, last.final.text ?? '');
  const framed = forbiddenOutside(example, last.final).filter((o) => o.where === FRAME);
  const parts = [
    ...absent.map((s) => `"Phải thấy" mà không có: "${s}"`), ...forbidden.map((s) => `"Không được thấy" mà lại có: "${s}"`),
    ...framed.map((o) => `"Không được thấy" mà lại có trong ${o.where}: "${o.text}"`),
  ];
  return parts.length ? failed(`${parts.join('; ')}. Màn hình cuối${last.final.who ? ` của ${last.final.who}` : ''} có: ${excerpt(last.final.text ?? '') || '(trống)'}`) : null;
}

/**
 * tasks: [{ name, file, examples }]. data: ket-qua.json đã kiểm mã lần chạy.
 * Trả danh sách lỗi { task, example, screen, kind, file, line, message, fix }.
 */
export function judge({ tasks, screens, data, run, out }) {
  return tasks.flatMap((task) => task.examples.flatMap((e) => screens.flatMap((screen) => {
    const items = data.items.filter((i) => i.task === task.name && i.id === e.id && i.screen === screen);
    const problem = judgeOne(e, items, { run, out });
    if (!problem) return [];
    return [{ task: task.name, example: e.id, screen, kind: problem.kind, file: task.file, line: e.line, message: `${e.id}, ${screen}: ${problem.message}`, fix: FIX[problem.kind].replace('<việc>', task.name) }];
  })));
}
