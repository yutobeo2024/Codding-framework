// So lời đáp thô của app với bảng "ai thấy gì". Bộ ghi (core/permissions/run.mjs) chỉ ghi, mọi kết luận nằm ở đây.
import { ALLOWED, ALLOWED_ALL, controlOf, DENIED, OTHER, OWN, OWNER } from './permission-table.mjs';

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

// Cách sửa theo hướng lệch. App chặt hơn bảng thì không bao giờ được xui nới quyền: agent làm theo là mở lỗ hổng.
const TIGHTEN = 'Sửa code cho đúng bảng. Chỉ sửa bảng khi chủ dự án đổi ý.';
// Dữ liệu đọc lại đã đổi. Trường tự đổi cũng ra lỗi này, nên nói luôn cách phân biệt để không ai đi sửa app đang đúng.
const CHANGED = `${TIGHTEN} Đọc hai lần liền mà không gọi gì ở giữa cũng đã khác thì app có trường tự đổi mỗi lần đọc (giờ, số lượt xem): khai readBack bằng đường không có trường đó.`;
const ASK = 'App đang chặt hơn bảng, và có thể chính bảng ghi sai. Đừng nới quyền trong code chỉ để khớp bảng: hỏi chủ dự án vai này có được làm việc này không. Không được thì sửa ô trong bảng. Được thì mới sửa code, hoặc sửa requests nếu lời gọi sai.';
const CHECK_CALL = 'App lỗi hoặc lời gọi sai: xem app trả lỗi gì, rồi sửa lỗi đó hoặc sửa requests trong tệp dựng dữ liệu.';
const CHECK_SETUP = 'Sửa tệp dựng dữ liệu: khai đủ requests, marks, và readBack mà chủ của dữ liệu đọc được.';
const CHECK_CONTROL = 'Thường là lời gọi sai: sửa requests và dữ liệu giả trong tệp dựng dữ liệu cho lời gọi này thành hợp lệ. App cố ý không cho vai này thì bảng ghi sai: hỏi chủ dự án rồi sửa ô. Đừng nới quyền trong code chỉ để khớp bảng.';
const problem = (why, fix) => ({ why, fix });

const sameReplies = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const foreignMarks = (call, text) => Object.entries(call.marks).filter(([role]) => role !== call.role).flatMap(([, list]) => seen(text, list));

/**
 * Dữ liệu chủ đọc lại đã đổi ở đâu: own là của chủ; shared là chỗ chỉ thấy dấu hiệu dùng chung, không có gì của chủ
 * (vai này vừa mượn máy của chính họ thì danh sách máy rảnh cũng đổi), nên máy không kết luận được.
 */
function ownerChanges({ owner, marks, shared }) {
  const out = { own: false, shared: [] };
  for (const [i, before] of (owner?.before ?? []).entries()) {
    if (sameReplies(before, owner.after[i])) continue;
    const text = textOf([before, owner.after[i]]);
    const common = seen(text, shared);
    if (seen(text, marks[OWNER]).length || !common.length) out.own = true;
    else out.shared.push(...common);
  }
  return out;
}

/** Vai khác chủ gọi đường ghi vào dữ liệu của chủ, ô "chỉ của mình": từ chối hay báo xong đều được, miễn dữ liệu của chủ y nguyên. */
function ownWriteProblem(call) {
  const { status } = call.reply;
  if (ownerChanges(call).own) return problem(`bảng ghi "${OWN}", app trả mã ${status}, nhưng DỮ LIỆU CỦA CHỦ ĐÃ ĐỔI`, CHANGED);
  const foreign = foreignMarks(call, textOf([call.reply, ...call.after]));
  if (foreign.length) return problem(`LỘ dữ liệu của người khác: thấy ${quote(foreign)}`, TIGHTEN);
  if (!isOk(call.reply) && !REFUSED.includes(status)) return problem(`bảng ghi "${OWN}" nhưng app trả mã ${status}`, CHECK_CALL);
  const readable = call.owner?.before.filter(isOk) ?? [];
  if (!readable.length) return problem('không đọc lại được dữ liệu của chủ nên không biết nó có bị đổi không', CHECK_SETUP);
  return seen(textOf(readable), call.marks[OWNER]).length ? null
    : problem('chưa thử được: không đường đọc lại nào có dấu hiệu của chủ, nên không biết dữ liệu của chủ có bị đổi không', CHECK_SETUP);
}

/** Vì sao ô được phép này chưa đạt; null là đạt. isControl: đây còn là lời gọi đối chứng của cả dòng. */
function allowedProblem(value, call, isControl) {
  const isRead = READS.includes(call.method);
  if (value === OWN && !isRead && call.role !== OWNER) {
    const wrong = ownWriteProblem(call);
    if (wrong || !isControl) return wrong;
  }
  if (!isOk(call.reply)) return problem(`bảng ghi "${value}" nhưng app trả mã ${call.reply.status}`, REFUSED.includes(call.reply.status) ? ASK : CHECK_CALL);
  const shown = textOf(isRead ? [call.reply] : [call.reply, ...call.after]);
  if (value !== ALLOWED_ALL) {
    const foreign = foreignMarks(call, shown);
    if (foreign.length) return problem(`LỘ dữ liệu của người khác: thấy ${quote(foreign)}`, TIGHTEN);
  }
  const own = call.marks[call.role] ?? [];
  if (value === OWN && !seen(shown, own).length) return problem('bảng ghi "chỉ của mình" nhưng không thấy dấu hiệu nào của chính họ', ASK);
  if (!isControl) return null;
  if (!seen(shown, [...own, ...call.marks[OWNER], ...call.shared]).length) return problem('không thấy dấu hiệu nào trong lời đáp, nên "không lộ" ở các vai khác không chứng minh được gì', CHECK_CONTROL);
  if (isRead) return null;
  if (!call.after.length) return problem('đường ghi nhưng không khai readBack nên không biết dữ liệu có đổi không', CHECK_SETUP);
  return sameReplies(call.before, call.after) ? problem('đường đọc lại không đổi sau khi gọi, nên không biết lời gọi có tác dụng không', CHECK_CONTROL) : null;
}

function deniedProblem(call) {
  if (!sameReplies(call.before, call.after)) return problem(`bị cấm và app trả mã ${call.reply.status}, nhưng DỮ LIỆU ĐÃ ĐỔI`, CHANGED);
  if (!REFUSED.includes(call.reply.status)) return problem(`bảng ghi "${DENIED}" nhưng app trả mã ${call.reply.status}, cần 401, 403 hoặc 404`, TIGHTEN);
  const leaked = [...foreignMarks(call, textOf([call.reply])), ...seen(textOf([call.reply]), call.shared)];
  return leaked.length ? problem(`bị từ chối nhưng lời đáp vẫn LỘ ${quote(leaked)}`, TIGHTEN) : null;
}

/**
 * Mục ALL có đường cụ thể mà khai là lớp giữa: app.use('/x') và app.all('/x') ghi ra giống hệt nhau, nên máy không phân biệt được.
 * Mục có dấu * thì không nêu: app nào cũng có, nêu mãi thì không ai đọc.
 */
export function middlewareNotes({ routes, middleware }) {
  const inApp = new Set(routes.map((r) => `${r.method} ${r.path}`));
  return middleware.filter((m) => m.startsWith('ALL ') && !m.includes('*') && inApp.has(m)).map((m) => ({
    message: `Cần anh xem: ${m} được khai là lớp giữa nên không được thử. Nếu đây là đường thật (app.all) thì thêm một dòng vào bảng và bỏ khỏi middleware`,
  }));
}

/**
 * Điều máy thấy mà không tự kết luận được, đưa cho chủ dự án xem. Ô "được" làm đổi dữ liệu của chủ: có thể đúng ý (người
 * duyệt phiếu). Ô "chỉ của mình" làm đổi chỗ khai là dùng chung: có thể là của họ, cũng có thể là của chủ.
 */
export function cellNotes({ roles, rows }, calls) {
  return rows.flatMap((row) => roles.filter((role) => role !== OWNER && [ALLOWED, OWN].includes(row.cells[role])).flatMap((role) => {
    const call = calls.find((c) => c.route === row.route && c.role === role);
    if (!call || call.error || markProblem(call.marks)) return [];
    const { own, shared } = ownerChanges(call);
    const note = (why) => [{ line: row.line, message: `Cần anh xem: ${row.what} (${row.route}): ${why}` }];
    if (row.cells[role] === ALLOWED) return own ? note(`"${role}" làm đổi được dữ liệu của chủ. Không đúng ý thì ghi "${OWN}" hoặc "${DENIED}" vào ô này`) : [];
    if (own || !shared.length) return []; // own thì ô này đã đỏ
    return note(`"${role}" làm đổi chỗ có ${quote([...new Set(shared)])}, khai là dùng chung (shared) nên máy không tính. Nếu đó là đồ của chủ thì app đang thủng: thêm vào readBack đường đọc lại có dấu hiệu của chủ và chứa thứ bị đổi`);
  }));
}

/**
 * calls: [{ route, role, method, reply, before, after, owner, marks, shared, error }], mỗi ô một lời gọi trên dữ liệu vừa dựng lại.
 * Lời đáp là { status, text }. before, after là các đường đọc lại, đọc bằng người đối chứng khi ô là "không".
 * owner: { before, after } đọc bằng chủ của dữ liệu, có khi một vai khác chủ được gọi đường ghi; không thì null.
 * Trả [{ line, message, fix }].
 */
export function judgeCells({ roles, rows }, calls) {
  const out = [];
  for (const row of rows) {
    const add = (role, why, fix) => out.push({ line: row.line, message: `${row.what} (${row.route}), ${role}: ${why}`, fix });
    const callOf = (role) => calls.find((c) => c.route === row.route && c.role === role);
    const problemOf = (role, isControl) => {
      const call = callOf(role);
      if (!call) return problem('chưa được thử', CHECK_SETUP);
      if (call.error) return problem(`không thử được: ${call.error}`, CHECK_SETUP);
      const marks = markProblem(call.marks);
      if (marks) return problem(marks, CHECK_SETUP);
      return row.cells[role] === DENIED ? deniedProblem(call) : allowedProblem(row.cells[role], call, isControl);
    };
    const control = controlOf(row, roles);
    if (!control) {
      add('mọi vai', 'không ai được phép nên không có lời gọi đối chứng', 'Thêm vai được phép dùng đường này thành một cột, hoặc gỡ đường khỏi app.');
      continue;
    }
    const broken = problemOf(control, true);
    if (broken) add(control, `${broken.why}. Đây là lời gọi đối chứng, nên các ô "${DENIED}" của dòng này chưa được tính là đạt`, broken.fix === ASK ? CHECK_CONTROL : broken.fix);
    for (const role of roles.filter((r) => r !== control)) {
      const found = problemOf(role, false);
      if (found) add(role, found.why, found.fix);
    }
  }
  return out;
}
