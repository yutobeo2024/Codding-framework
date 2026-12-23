// Mục "kiem-du" của trang ra mắt: kết quả của cả lượt --full, kèm lời nói rõ máy đã xét tới đâu và chưa xét gì.
import { NEW_HEAVY } from './heavy.mjs';

const FIRST_LAUNCH = 'Mức Nặng (hoặc phần đo độ mạnh của test) vừa được bật, nên --full chưa xét code có sẵn. '
  + '--launch vẫn xét, vì sau bước này là người dùng thật: phần Nặng phải có test giữ và có người soát. Vì vậy lần đầu có thể đỏ nhiều chỗ, kể cả ở code mẫu vừa cài. '
  + 'Làm theo dòng "Cách sửa" của từng lỗi: thêm test, hoặc để người soát phân xử qua /sdlc:review.';
const MUTATION_LIMIT = 'Độ mạnh của test chỉ đo trên dòng Nặng vừa đổi so với mốc, không đo code Nặng có từ trước. Phần có từ trước chỉ có người soát đọc.';

const OPEN = ['fail', 'unchecked'];
const titles = (results) => results.map((r) => r.title).join(', ');

/** Điều phải nói dù mục này đạt hay không, vì "--full xanh" dễ bị hiểu là mọi thứ đã được kiểm. */
const limits = ({ config }) => (config.heavy?.mutation ? [MUTATION_LIMIT] : []);

/** Lời giải thích cho phần --launch đòi chặt hơn --full. Lỗi đầu của người soát mang mã phải ghi nên đưa cả lên trang. */
function stricter(open, results) {
  const review = open.find((r) => r.id === 'review')?.findings[0];
  const isNew = results.some((r) => r.id === NEW_HEAVY) && open.some((r) => ['mutation', 'review'].includes(r.id));
  return [...(review ? [`${review.message}. ${review.fix}`] : []), ...(isNew ? [FIRST_LAUNCH] : [])];
}

/** input: { exitCode, results, config }, results là kết quả từng luật của lượt --full. */
export function fullItem({ exitCode, results, config }) {
  const open = results.filter((r) => OPEN.includes(r.status));
  if (exitCode === 0) return { state: 'ok', reasons: ['--full xanh', ...limits({ config })] };
  const why = [...stricter(open, results), ...limits({ config })];
  const red = open.filter((r) => r.status === 'fail');
  return red.length ? { state: 'missing', reasons: [`đang đỏ: ${titles(red)}`, ...why] } : { state: 'unchecked', reasons: [`chưa kiểm được: ${titles(open)}`, ...why] };
}
