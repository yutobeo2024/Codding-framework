// Mục "kiem-du" của trang ra mắt: kết quả của cả lượt --full, kèm lời nói rõ máy đã xét tới đâu và chưa xét gì.
import { createHash } from 'node:crypto';

import { NEW_HEAVY } from './heavy.mjs';
import { ageNote, BOUND_RULES } from './launch-words.mjs';
import { maskSecrets } from './packages.mjs';

const FIRST_LAUNCH = 'Mức Nặng (hoặc phần đo độ mạnh của test) vừa được bật, nên --full chưa xét code có sẵn. '
  + '--launch vẫn xét, vì sau bước này là người dùng thật: phần Nặng phải có test giữ và có người soát. Vì vậy lần đầu có thể đỏ nhiều chỗ, kể cả ở code mẫu vừa cài. '
  + 'Làm theo dòng "Cách sửa" của từng lỗi: thêm test, hoặc để người soát phân xử qua /sdlc:review.';
const MUTATION_LIMIT = 'Độ mạnh của test chỉ đo trên dòng Nặng vừa đổi so với mốc, không đo code Nặng có từ trước. Phần có từ trước chỉ có người soát đọc.';

const OPEN = ['fail', 'unchecked'];
const titles = (results) => results.map((r) => `${r.title} [${r.id}]`).join(', ');

/** Điều phải nói dù mục này đạt hay không, vì "--full xanh" dễ bị hiểu là mọi thứ đã được kiểm. */
const limits = ({ config, results }) => [
  ...results.flatMap((r) => (r.notes ?? []).filter((n) => n.doubt).map((n) => `${n.message} (${n.file})`)),
  ...results.filter((r) => r.status === 'not-applicable').map((r) => `Chưa áp dụng nên CHƯA AI KIỂM: ${r.title} (${r.reason})`),
  ...(config.heavy?.mutation ? [MUTATION_LIMIT] : []),
];

/**
 * Lời giải thích cho phần --launch đòi chặt hơn --full. Điều người soát còn nêu thì kể đủ. Không có thì đưa lỗi đầu của
 * luật review lên trang, vì lỗi đó mang mã phải ghi.
 */
function stricter(open, results) {
  const findings = open.find((r) => r.id === 'review')?.findings ?? [];
  const alarms = findings.filter((f) => f.alarm);
  const isNew = results.some((r) => r.id === NEW_HEAVY) && open.some((r) => ['mutation', 'review'].includes(r.id));
  return [
    ...alarms.map((f) => f.message), ...(alarms.length ? [alarms[0].fix] : findings.slice(0, 1).map((f) => `${f.message}. ${f.fix}`)),
    ...(isNew ? [FIRST_LAUNCH] : []),
  ];
}

const MAX_SHOWN = 10;
const MAX_LINES = 3;
/** Nội dung lỗi của một luật, đủ để chủ dự án biết mình đang chấp nhận điều gì. Điều người soát còn nêu thì không bao giờ bị cắt. */
function contents(r) {
  if (r.status === 'unchecked') return `chưa kiểm được: ${r.reason}`;
  const shown = r.findings.filter((f, i) => f.alarm || i < MAX_SHOWN);
  const more = r.findings.length - shown.length;
  const brief = ({ file, line, message }) => `- ${file ? `${file}${line ? `:${line}` : ''}: ` : ''}${maskSecrets(message.split('\n').slice(0, MAX_LINES).join('\n'))}`;
  return [...shown.map(brief), ...(more ? [`còn ${more} lỗi nữa, xem kết quả --full`] : [])].join('\n');
}

/** Mã nội dung mà lời bỏ qua phải ghi kèm. null: phép kiểm không chạy trọn nên không biết đang che điều gì. */
function boundCode(r) {
  if (r.id === 'review') return r.skipId ?? null;
  const files = r.findings.map((f) => f.sha256 && [f.file, f.sha256].join(' '));
  return files.length && files.every(Boolean) ? createHash('sha256').update([...new Set(files)].sort().join('\n')).digest('hex').slice(0, 16) : null;
}
const skipKey = (r) => (BOUND_RULES.includes(r.id) ? `${r.id}@${boundCode(r)}` : r.id);

/** Có lời bỏ qua cho luật này mà không có tác dụng: nói vì sao, đang chấp nhận điều gì và phải ghi mã nào. */
function idleSkip(r, words) {
  if (!BOUND_RULES.includes(r.id)) return [];
  const [key, old] = [...words.rules].findLast(([k]) => k.split('@')[0] === r.id) ?? [];
  if (!old) return [];
  if (!boundCode(r)) return [`[${r.id}] không chạy trọn nên không bỏ qua được:\n${contents(r)}`];
  const why = key === r.id ? `Lời bỏ qua [${r.id}] ngày ${old.date} chưa có tác dụng vì thiếu mã nội dung`
    : `Lời bỏ qua [${r.id}] ngày ${old.date} đã hết hiệu lực vì nội dung khác lúc ghi`;
  return [`${why}. Lỗi đang có:\n${contents(r)}\nChủ dự án đọc rồi vẫn chấp nhận thì ghi vào ra-mat.md: kiem-du: ${skipKey(r)}`];
}

/**
 * input: { exitCode, results, config, words, now }, results là kết quả từng luật của lượt --full.
 * Lời bỏ qua chỉ che đúng luật đã ghi tên. Luật khác đỏ, hay lượt kiểm dừng trước khi tới các luật, thì mục này lại chặn.
 * skips: tên các phép kiểm đã bỏ qua, để trang không nói là bỏ qua cả mục.
 */
export function fullItem({ exitCode, results, config, words, now }) {
  if (exitCode === 0) return { state: 'ok', reasons: ['--full xanh', ...limits({ config, results })] };
  const all = results.filter((r) => OPEN.includes(r.status)).map((r) => ({ ...r, said: words.rules.get(skipKey(r)) }));
  const skipped = all.filter((r) => r.said);
  const open = all.filter((r) => !r.said);
  const said = skipped.flatMap((r) => [
    `chủ dự án bỏ qua ${r.title} [${r.id}] ngày ${r.said.date}${ageNote(r.said.date, now)}: ${r.said.reason}`,
    `Lỗi đang bị che ở [${r.id}]:\n${contents(r)}`,
  ]);
  const why = [...said, ...open.flatMap((r) => idleSkip(r, words)), ...stricter(open, results), ...limits({ config, results })];
  if (!open.length) return { state: 'skipped', reasons: why, skips: skipped.map((r) => r.title) };
  const red = open.filter((r) => r.status === 'fail');
  const waiting = open.filter((r) => r.status === 'unchecked');
  return { state: red.length ? 'missing' : 'unchecked', reasons: [...(red.length ? [`đang đỏ: ${titles(red)}`] : []), ...(waiting.length ? [`chưa kiểm được: ${titles(waiting)}`] : []), ...why] };
}
