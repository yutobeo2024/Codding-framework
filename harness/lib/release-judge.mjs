// Phần chấm của sao lưu, toàn hàm thuần: ghép bản dữ liệu với phiếu, soát giờ, chọn bản giữ, tệp trạng thái, báo động.
// arrivals: Map(mã bản → mili giây tệp tới kho), lấy ở phía kho. Kẻ chiếm máy chủ ghi được giờ tùy ý trong bản,
// nhưng không sửa được giờ này, nên mọi câu "mới hay cũ" đều dựa vào nó.
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
/** [tạm] Giờ ghi trong bản được lệch bao nhiêu so với giờ tới kho. */
const MAX_SKEW = HOUR;
/** [tạm] Bản hỏng và kết quả thử cũ nằm lại bao lâu, để người còn xem được. */
const LINGER = 7 * DAY;
/** [tạm] Bản ngay trước một lần dữ liệu tụt mạnh được giữ thêm bao lâu, ngoài số trong keep. */
const SPARE = 30 * DAY;
/** [tạm] Còn dưới 1/20 của một mốc từ 20 trở lên là mất gần hết. Dưới 20 thì bảng cấu hình vài dòng cũng thành báo động. */
const NEARLY_ALL = 20;
const MIN_BASE = 20;
/** [tạm] Ổ đĩa dùng quá mức này thì báo. */
const MAX_DISK = 85;

export const TAGS = { data: 'du-lieu', ticket: 'phieu', drill: 'khoi-phuc-thu', passed: 'dat', failed: 'khong-dat', of: (id) => `cua-${id}` };

const short = (id) => id.slice(0, 8);
const has = (s, tag) => (s.tags ?? []).includes(tag);

/**
 * snapshots: kết quả "restic snapshots --json". Không có arrivals (máy chủ không xem được) thì tạm dùng giờ ghi trong bản.
 * Trả { own, valid: [{ data, ticket, arrived }] mới nhất trước, invalid, drills mới nhất trước }.
 */
export function pairUp(snapshots, project, arrivals = null) {
  const at = (s) => arrivals?.get(s.id) ?? Date.parse(s.time);
  const newest = (a, b) => at(b) - at(a);
  const own = snapshots.filter((s) => s.hostname === project);
  const drills = own.filter((s) => has(s, TAGS.drill)).sort(newest);
  const tickets = own.filter((s) => has(s, TAGS.ticket)).sort((a, b) => at(a) - at(b));
  const valid = own.filter((s) => has(s, TAGS.data)).flatMap((data) => {
    // Phiếu tới sớm nhất: phiếu gửi thêm sau không được làm bản cũ trông như mới.
    const ticket = tickets.find((t) => has(t, TAGS.of(data.id)));
    return ticket ? [{ data, ticket, arrived: at(ticket) }] : [];
  }).sort((a, b) => b.arrived - a.arrived);
  const used = new Set([...drills, ...valid.flatMap((p) => [p.data, p.ticket])].map((s) => s.id));
  return { own, valid, drills, invalid: own.filter((s) => !used.has(s.id)) };
}

/** Vì sao không tin được giờ của các bản; null là tin được. */
function clockProblem(own, arrivals) {
  const unknown = own.filter((s) => !arrivals.has(s.id));
  if (unknown.length) return `không rõ giờ tới kho của ${unknown.length} bản: ${unknown.slice(0, 5).map((s) => short(s.id)).join(', ')}`;
  const wrong = own.filter((s) => {
    const late = arrivals.get(s.id) - Date.parse(s.time);
    // Giờ ghi trong bản dữ liệu là lúc bắt đầu gửi. Thời gian gửi do máy chủ khai, chỉ nới cho bản dữ liệu: không chỗ nào dùng giờ đó để chọn.
    const took = has(s, TAGS.data) && s.summary ? Math.max(0, Date.parse(s.summary.backup_end) - Date.parse(s.summary.backup_start)) || 0 : 0;
    return !(late >= -MAX_SKEW && late <= MAX_SKEW + took);
  });
  if (!wrong.length) return null;
  return `giờ ghi trong ${wrong.length} bản lệch quá ${MAX_SKEW / HOUR} giờ so với lúc tới kho, có thể là bản giả hoặc đồng hồ sai: ${wrong.slice(0, 5).map((s) => short(s.id)).join(', ')}`;
}

const BUCKETS = {
  daily: (t) => Math.floor(t / DAY),
  weekly: (t) => Math.floor((t / DAY + 3) / 7), // 1/1/1970 là thứ năm; cộng 3 để tuần bắt đầu từ thứ hai
  monthly: (t) => new Date(t).toISOString().slice(0, 7),
};

/** Mã các bản dữ liệu được giữ: bản mới nhất của mỗi ngày, tuần, tháng có sao lưu. */
function keptIds(valid, keep) {
  const kept = new Set();
  const byTime = valid.map((p) => ({ id: p.data.id, time: Date.parse(p.ticket.time) })).sort((a, b) => b.time - a.time);
  for (const [kind, bucketOf] of Object.entries(BUCKETS)) {
    const seen = new Set();
    for (const { id, time } of byTime) {
      const bucket = bucketOf(time);
      if (seen.has(bucket)) continue;
      if (seen.size === keep[kind]) break;
      seen.add(bucket);
      kept.add(id);
    }
  }
  return kept;
}

/**
 * broken: Map(mã bản dữ liệu → vì sao phiếu của nó không dùng được). Các cặp đó không phải bản hợp lệ, nên không thay chỗ bản
 * tốt nào; cũng không bao giờ bị bỏ, vì có thể chỉ là một lần đọc hỏng. Mới tới trong 7 ngày thì ngừng dọn để người xem;
 * cũ hơn thì thôi, kẻo một phiếu hỏng làm kẹt kho mãi.
 * spare: mã các bản dữ liệu giữ thêm ngoài số trong keep, lấy từ beforeDrops.
 * Trả { stopped, forget, valid, broken, invalid, drills, arrivals }. stopped khác null thì forget rỗng.
 */
export function planPrune({ snapshots, arrivals, keep, project, now, broken = new Map(), spare = new Set() }) {
  const { own, valid, ...rest } = pairUp(snapshots, project, arrivals);
  const isBroken = (p) => broken.has(p.data.id);
  const sorted = { ...rest, valid: valid.filter((p) => !isBroken(p)), broken: valid.filter(isBroken), arrivals };
  const fresh = sorted.broken.find((p) => now - p.arrived <= LINGER);
  const stopped = clockProblem(own, arrivals) ?? (fresh ? broken.get(fresh.data.id) : null);
  if (stopped) return { ...sorted, stopped, forget: [] };
  const kept = keptIds(sorted.valid, keep);
  const stale = (s) => now - arrivals.get(s.id) > LINGER;
  const spared = new Set([sorted.drills[0], sorted.drills.find((s) => has(s, TAGS.passed))]);
  const forget = [
    ...sorted.valid.filter((p) => !kept.has(p.data.id) && !spare.has(p.data.id)).flatMap((p) => [p.data, p.ticket]),
    ...sorted.invalid.filter(stale),
    ...sorted.drills.filter((s) => stale(s) && !spared.has(s)),
  ].map((s) => s.id);
  return { ...sorted, stopped: null, forget };
}

/** Số dòng từng bảng và số tệp từng thư mục, trong một phiếu. */
const sizes = ({ tables, files }) => new Map([
  ...Object.entries(tables).map(([name, { rows }]) => [name, Number(rows)]),
  ...Object.entries(files?.dirs ?? {}).map(([name, { count }]) => [`thư mục ${name}`, count]),
]);

/**
 * Mã các bản ngay trước một lần tụt quá nửa (từ 20 trở lên) hoặc trước khi mất một tên, tới kho trong 30 ngày qua. Giữ thêm chúng
 * để lần mất chỉ bị nhắc, chưa thành báo động, vẫn còn bản đủ mà lấy lại. copies: [{ id, arrived, content }], mới nhất trước.
 */
export function beforeDrops(copies, now) {
  const all = copies.map((c) => ({ ...c, sizes: sizes(c.content) }));
  const dropped = (older, newer) => [...older.sizes].some(([name, n]) => !newer.sizes.has(name) || (n >= MIN_BASE && newer.sizes.get(name) * 2 < n));
  return new Set(all.filter((c, i) => i > 0 && now - c.arrived <= SPARE && dropped(c, all[i - 1])).map((c) => c.id));
}

/** Các số đếm để so với points[i]: mọi bản trong 7 ngày trước nó; không có bản nào thì bản liền trước. */
const before = (points, i) => {
  const week = points.slice(i + 1).filter((p) => points[i].arrived - p.arrived <= LINGER);
  return (week.length ? week : points.slice(i + 1, i + 2)).map((p) => p.n);
};
/** Mốc của points[i]: lúc ít nhất trong 7 ngày, hoặc của hai bản liền trước nếu cao hơn; -Infinity khi chưa có bản nào trước đó. */
const baseOf = (points, i) => {
  const lastTwo = points.slice(i + 1, i + 3).map((p) => p.n);
  return lastTwo.length ? Math.max(Math.min(...before(points, i)), Math.min(...lastTwo)) : -Infinity;
};
const nearlyGone = (n, base) => base >= MIN_BASE && n * NEARLY_ALL < base;

/**
 * Chỗ nào mất dữ liệu. copies: [{ arrived, content: phiếu }], mới nhất trước. accepted: Map(tên → giờ chủ dự án đã xác nhận);
 * với tên đó chỉ so các bản tới từ giờ ấy trở đi. Trả hai danh sách { name, was, now }, now null là không còn trong phiếu:
 * - lost, ngừng dọn: từng có lúc còn dưới 1/20 của mốc (baseOf) mà nay chưa về lại, hoặc nay không còn tên trong phiếu. So với lúc
 *   ÍT nhất để hàng đợi vọt lên rồi hết không bị báo; thêm mốc hai bản liền trước vì một bản gần rỗng trong tuần (app mới mở, vừa
 *   xóa có xác nhận) kéo mốc 7 ngày xuống gần 0. Không tự hết theo ngày: máy chủ cứ gửi bản thiếu đều đặn thì không thể thành
 *   bình thường.
 * - dipped, chỉ nhắc: nay còn dưới nửa lúc NHIỀU nhất trong 7 ngày.
 */
export function shrinkage(copies, accepted = new Map()) {
  const all = copies.map((c) => ({ arrived: c.arrived, sizes: sizes(c.content) }));
  const lost = [];
  const dipped = [];
  for (const name of [...new Set(all.flatMap((c) => [...c.sizes.keys()]))].sort()) {
    const since = all.filter((c) => c.arrived >= (accepted.get(name) ?? 0));
    const points = since.filter((c) => c.sizes.has(name)).map((c) => ({ arrived: c.arrived, n: c.sizes.get(name) }));
    if (!points.length) continue;
    const { n: now } = points[0];
    if (!since[0].sizes.has(name)) { lost.push({ name, was: now, now: null }); continue; }
    const bases = points.map((p, i) => [p.n, baseOf(points, i)]).filter(([n, base]) => nearlyGone(n, base) && nearlyGone(now, base)).map(([, base]) => base);
    const most = Math.max(0, ...before(points, 0));
    if (bases.length) lost.push({ name, was: Math.max(...bases), now });
    else if (now * 2 < most) dipped.push({ name, was: most, now });
  }
  return { lost, dipped };
}

const iso = (t) => new Date(t).toISOString();

/** Tệp trạng thái: chỉ giờ, số đếm, tên bảng. plan: kết quả planPrune, trước khi dọn. lost, dipped: của shrinkage. */
export function statusOf({ plan, project, now, lost, dipped, disk }) {
  // Bản đã dọn không còn trong kho nữa, nên không tính.
  const gone = new Set(plan.forget);
  const passed = plan.drills.find((s) => has(s, TAGS.passed));
  const at = (s) => plan.arrivals.get(s.id) ?? Date.parse(s.time);
  const bad = [...plan.invalid.filter((s) => !gone.has(s.id)), ...plan.broken.map((p) => p.data)];
  return {
    version: 1, project, at: iso(now),
    valid: { count: plan.valid.filter((p) => !gone.has(p.data.id)).length, newestAt: plan.valid.length ? iso(plan.valid[0].arrived) : null },
    invalid: bad.length, invalidRecent: bad.filter((s) => now - at(s) <= LINGER).length, unreadable: plan.broken.length,
    pruneStopped: plan.stopped, shrunk: lost, dipped, disk,
    drill: { passedAt: passed ? iso(at(passed)) : null, lastFailed: plan.drills.length > 0 && !has(plan.drills[0], TAGS.passed) },
  };
}

const isTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const timeOrNull = (v) => v === null || isTime(v);
const isCount = (v) => Number.isInteger(v) && v >= 0;
const percentOrNull = (v) => v === null || (typeof v === 'number' && v >= 0);
const areChanges = (v) => Array.isArray(v) && v.every((c) => typeof c?.name === 'string' && isCount(c.was) && (c.now === null || isCount(c.now)));
/** Tệp trạng thái đi qua mạng và do máy khác ghi: sai một chỗ là coi như không đọc được, chứ không đoán. */
const readable = (s) => s !== null && typeof s === 'object' && s.version === 1 && isTime(s.at) && isCount(s.valid?.count) && timeOrNull(s.valid.newestAt)
  && isCount(s.invalid) && isCount(s.invalidRecent) && isCount(s.unreadable) && (s.pruneStopped === null || typeof s.pruneStopped === 'string') && areChanges(s.shrunk) && areChanges(s.dipped)
  && percentOrNull(s.disk?.repository) && percentOrNull(s.disk.server) && timeOrNull(s.drill?.passedAt) && typeof s.drill.lastFailed === 'boolean';

/** "public.khach (1000 → 3), …": tên và hai con số. */
export const sayChanges = (changes) => changes.map(({ name, was, now }) => `${name} (${was} → ${now ?? 'không còn'})`).join(', ');

/** Các câu nhắc: đáng xem nhưng không phải báo động, không đổi mã thoát. */
export function reminders(status) {
  if (!readable(status)) return [];
  const out = [];
  if (status.dipped.length) out.push(`Dữ liệu tụt quá nửa trong 7 ngày: ${sayChanges(status.dipped)}. Không phải do app tự dọn thì xem lại.`);
  if (status.invalidRecent && status.valid.count) out.push(`Có ${status.invalidRecent} bản hỏng tới kho trong 7 ngày qua, xen với bản tốt: có lần sao lưu hỏng giữa chừng, xem lại nhật ký của máy chủ.`);
  if (status.unreadable) out.push(`Kho có ${status.unreadable} phiếu không đọc được. Không so được số dòng với các bản đó, nên một lần mất dữ liệu cũ có thể không bị báo; các bản đó cũng không bị tự bỏ.`);
  return out;
}

/** Các câu báo động; rỗng là ổn. limits: release.backup của harness.json. */
export function alarms(status, { limits, project, now }) {
  if (!readable(status)) return ['Tệp trạng thái của kho không đọc được hoặc không đúng dạng, nên không biết sao lưu còn chạy không.'];
  if (status.project !== project) return [`Tệp trạng thái là của dự án "${status.project}", không phải "${project}".`];
  const age = (t) => now - Date.parse(t);
  const hours = (t) => `${Math.floor(age(t) / HOUR)} giờ`;
  const maxAge = limits.maxAgeHours * HOUR;
  const out = [];
  if (age(status.at) > maxAge) out.push(`Tệp trạng thái đã ${hours(status.at)} chưa được ghi lại: việc dọn ở phía kho ngừng chạy.`);
  if (age(status.at) < -MAX_SKEW) out.push('Tệp trạng thái ghi giờ ở tương lai: đồng hồ của phía kho hoặc của máy này sai.');
  const broken = status.invalid ? ` Kho có ${status.invalid} bản không hợp lệ: sao lưu có chạy nhưng hỏng giữa chừng.` : '';
  if (!status.valid.count || !status.valid.newestAt) out.push(`Kho chưa có bản sao lưu hợp lệ nào.${broken}`);
  else if (age(status.valid.newestAt) < -MAX_SKEW) out.push('Bản sao lưu mới nhất ghi giờ ở tương lai: đồng hồ của phía kho hoặc của máy này sai, nên không biết nó cũ hay mới.');
  else if (age(status.valid.newestAt) > maxAge) out.push(`Bản sao lưu hợp lệ mới nhất đã ${hours(status.valid.newestAt)}, hạn là ${limits.maxAgeHours} giờ.${broken}`);
  const { passedAt, lastFailed } = status.drill;
  if (lastFailed) out.push('Lần khôi phục thử gần nhất không đạt: bản sao lưu có thể không dùng được.');
  if (!passedAt) out.push('Bản sao lưu chưa từng khôi phục thử thành công.');
  else if (age(passedAt) < -MAX_SKEW) out.push('Lần khôi phục thử đạt gần nhất ghi giờ ở tương lai: đồng hồ của phía kho hoặc của máy này sai.');
  else if (age(passedAt) > limits.drillDays * DAY) out.push(`Lần khôi phục thử đạt gần nhất đã ${Math.floor(age(passedAt) / DAY)} ngày, hạn là ${limits.drillDays} ngày.`);
  if (status.pruneStopped) out.push(`Kho đang ngừng dọn: ${status.pruneStopped}.`);
  if (status.shrunk.length) out.push(`Dữ liệu mất gần hết hoặc biến mất ở: ${sayChanges(status.shrunk)}. Đúng là cố ý thì làm theo lời prune in ra ở phía kho.`);
  for (const [name, percent] of [['kho', status.disk.repository], ['máy chủ', status.disk.server]]) {
    if (percent === null && (name === 'kho' || status.valid.count)) out.push(`Không đo được ổ đĩa của ${name} đã dùng bao nhiêu.`); // số của máy chủ nằm trong phiếu, chưa có bản nào thì câu trên đã báo
    if (percent > MAX_DISK) out.push(`Ổ đĩa của ${name} đã dùng ${percent}%, hạn là ${MAX_DISK}%.`);
  }
  return out;
}
