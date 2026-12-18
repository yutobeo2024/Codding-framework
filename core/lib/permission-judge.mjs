// So lời đáp thô của app với bảng "ai thấy gì". Bộ ghi (core/permissions/run.mjs) chỉ ghi, mọi kết luận nằm ở đây.
import { ALLOWED_ALL, controlOf, DENIED, OTHER, OWN, OWNER } from './permission-table.mjs';

const REFUSED = [401, 403, 404];
const READS = ['GET', 'HEAD'];
const isOk = (reply) => reply.status >= 200 && reply.status < 300;
const textOf = (replies) => replies.map((r) => r.text).join('\n').normalize('NFC');
const seen = (text, marks) => marks.filter((m) => text.includes(m.normalize('NFC')));
const quote = (list) => list.map((s) => `"${s}"`).join(', ');

/** Đường app có mà bảng không có, và ngược lại. Mục ALL không rõ là lớp giữa hay đường thật thì phải khai. */
export function routeProblems(rows, { routes, middleware }) {
  const inApp = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const inTable = new Set(rows.map((r) => r.route));
  const out = [];
  for (const route of inApp) {
    if (middleware.includes(route) && route.startsWith('ALL ') && !inTable.has(route)) continue;
    if (inTable.has(route)) continue;
    out.push({
      message: `đường ${route} có trong app nhưng không có trong bảng`,
      fix: route.startsWith('ALL ')
        ? 'Là đường thật thì thêm một dòng vào bảng. Chỉ là lớp giữa (app.use) thì khai trong middleware của tệp dựng dữ liệu.'
        : 'Thêm một dòng vào bảng cho đường này và nhờ chủ dự án duyệt.',
    });
  }
  for (const row of rows) if (!inApp.has(row.route)) out.push({ line: row.line, message: `bảng có đường ${row.route} nhưng app không có`, fix: 'Sửa cho đúng như app khai, hoặc bỏ dòng này.' });
  for (const row of rows) if (middleware.includes(row.route)) out.push({ line: row.line, message: `đường ${row.route} vừa có trong bảng vừa khai là lớp giữa`, fix: 'Chỉ giữ một chỗ.' });
  return out;
}

/** Dấu hiệu trống, trùng hay lồng nhau giữa hai vai thì "không lộ" không chứng minh được gì. */
function markProblem(marks) {
  for (const role of [OWNER, OTHER]) if (!marks[role]?.length) return `chưa khai dấu hiệu cho "${role}"`;
  const all = Object.entries(marks).flatMap(([role, list]) => list.map((m) => ({ role, m: m.normalize('NFC') })));
  if (all.some(({ m }) => m.trim().length < 3)) return 'có dấu hiệu ngắn hơn 3 ký tự, dễ trùng chữ khác';
  const clash = all.find((a) => all.some((b) => a.role !== b.role && b.m.includes(a.m)));
  return clash ? `dấu hiệu "${clash.m}" của "${clash.role}" trùng hoặc nằm trong dấu hiệu của vai khác` : null;
}

/** Vì sao ô được phép này chưa đạt; null là đạt. isControl: đây còn là lời gọi đối chứng của cả dòng. */
function allowedProblem(value, call, isControl) {
  if (!isOk(call.reply)) return `bảng ghi "${value}" nhưng app trả mã ${call.reply.status}`;
  const isRead = READS.includes(call.method);
  const shown = textOf(isRead ? [call.reply] : [call.reply, ...call.after]);
  if (value !== ALLOWED_ALL) {
    const foreign = Object.entries(call.marks).filter(([role]) => role !== call.role).flatMap(([, list]) => seen(shown, list));
    if (foreign.length) return `LỘ dữ liệu của người khác: thấy ${quote(foreign)}`;
  }
  const own = call.marks[call.role] ?? [];
  if (value === OWN && !seen(shown, own).length) return 'bảng ghi "chỉ của mình" nhưng không thấy dấu hiệu nào của chính họ';
  if (!isControl) return null;
  if (!seen(shown, [...own, ...call.marks[OWNER], ...call.shared]).length) return 'không thấy dấu hiệu nào trong lời đáp, nên "không lộ" ở các vai khác không chứng minh được gì';
  if (isRead) return null;
  if (!call.after.length) return 'đường ghi nhưng không khai readBack nên không biết dữ liệu có đổi không';
  return sameReplies(call.before, call.after) ? 'đường đọc lại không đổi sau khi gọi, nên không biết lời gọi có tác dụng không' : null;
}

const sameReplies = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function deniedProblem(call) {
  if (!sameReplies(call.before, call.after)) return `bị cấm và app trả mã ${call.reply.status}, nhưng DỮ LIỆU ĐÃ ĐỔI`;
  if (!REFUSED.includes(call.reply.status)) return `bảng ghi "${DENIED}" nhưng app trả mã ${call.reply.status}, cần 401, 403 hoặc 404`;
  const leaked = seen(textOf([call.reply]), [...Object.entries(call.marks).filter(([role]) => role !== call.role).flatMap(([, list]) => list), ...call.shared]);
  return leaked.length ? `bị từ chối nhưng lời đáp vẫn LỘ ${quote(leaked)}` : null;
}

/**
 * calls: [{ route, role, method, reply, before, after, marks, shared, error }], mỗi ô một lời gọi trên dữ liệu vừa dựng lại.
 * Lời đáp là { status, text }. before, after là các đường đọc lại, đọc bằng người đối chứng khi ô là "không".
 * Trả [{ line, message, fix }].
 */
export function judgeCells({ roles, rows }, calls) {
  const out = [];
  for (const row of rows) {
    const add = (role, why, fix) => out.push({ line: row.line, message: `${row.what} (${row.route}), ${role}: ${why}`, fix });
    const callOf = (role) => calls.find((c) => c.route === row.route && c.role === role);
    const problemOf = (role, isControl) => {
      const call = callOf(role);
      if (!call) return 'chưa được thử';
      if (call.error) return `không thử được: ${call.error}`;
      const marks = markProblem(call.marks);
      if (marks) return marks;
      return row.cells[role] === DENIED ? deniedProblem(call) : allowedProblem(row.cells[role], call, isControl);
    };
    const control = controlOf(row, roles);
    if (!control) {
      add('mọi vai', 'không ai được phép nên không có lời gọi đối chứng', 'Thêm vai được phép dùng đường này thành một cột, hoặc gỡ đường khỏi app.');
      continue;
    }
    const broken = problemOf(control, true);
    if (broken) add(control, `${broken}. Đây là lời gọi đối chứng, nên các ô "${DENIED}" của dòng này chưa được tính là đạt`, 'Sửa app, hoặc sửa requests và dữ liệu giả trong tệp dựng dữ liệu cho lời gọi này thành hợp lệ.');
    for (const role of roles.filter((r) => r !== control)) {
      const why = problemOf(role, false);
      if (why) add(role, why, 'Sửa code cho đúng bảng. Chỉ sửa bảng khi chủ dự án đổi ý.');
    }
  }
  return out;
}
