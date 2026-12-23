// Dựng ra-mat.html cho chủ dự án: hai kết luận tách riêng, phần máy và phần anh. Trang tự đủ, không có script.
import { esc, shell, tag, when } from './evidence-page.mjs';

export const STATE = { ok: 'ĐẠT', missing: 'THIẾU', unchecked: 'CHƯA KIỂM', skipped: 'BỎ QUA' };
const COLOR = { ok: 'pass', missing: 'fail', unchecked: 'missing', skipped: 'missing' };
const PARTS = { machine: 'Phần máy kiểm', own: 'Phần anh tự làm' };

/** Các mục còn chặn việc ra mắt. Mục chủ dự án đã bỏ qua thì không chặn. */
export const openItems = (items) => items.filter((i) => ['missing', 'unchecked'].includes(i.state));

/** Đủ nhờ bỏ qua thì phải nói ra và không được hiện xanh: người xem lướt trang dễ tưởng mọi mục đều đạt. */
const except = (items) => { const n = items.filter((i) => i.state === 'skipped').length; return n ? `, trong đó bỏ qua ${n} mục` : ''; };

/** Trả { ready, except, lines: [{ part, ready, full, text }] }. full: đủ mà không phải bỏ qua mục nào. */
export function verdicts(items) {
  const lines = Object.entries(PARTS).map(([part, name]) => {
    const own = items.filter((i) => i.part === part);
    const n = openItems(own).length;
    return { part, ready: !n, full: !n && !except(own), text: `${name}: ${n ? `CÒN THIẾU ${n}` : `ĐỦ${except(own)}`}` };
  });
  return { ready: lines.every((l) => l.ready), except: except(items), lines };
}

const row = (i) => `<div class="example" id="${esc(i.id)}"><h3>${esc(i.title)} ${tag(COLOR[i.state], STATE[i.state])}</h3><p class="meta"><code>${esc(i.id)}</code></p>${i.reasons.map((r) => `<div class="text">${esc(r)}</div>`).join('')}</div>`;

/** model: { items, problems, run: { at, commit, dirty } }. problems: dòng không có tác dụng trong ra-mat.md. */
export function launchPage({ items, problems, run }) {
  const { ready, except: skips, lines } = verdicts(items);
  const title = ready ? `ĐỦ ĐIỀU KIỆN RA MẮT${skips}` : 'CHƯA ĐƯỢC RA MẮT';
  const skipped = items.filter((i) => i.state === 'skipped');
  const look = [
    ...problems.map((p) => `<p><code>ra-mat.md</code> dòng ${p.line} không có tác dụng: ${esc(p.message)}.</p>`),
    ...(skipped.length ? [`<p>Anh đã chấp nhận bỏ qua: ${skipped.flatMap((i) => i.skips ?? [i.title]).map(esc).join('; ')}.</p>`] : []),
  ];
  const body = [
    '<h1>Trước khi ra mắt</h1>',
    `<div class="verdict ${!ready ? 'fail' : skips ? 'missing' : 'pass'}">${title}</div>`,
    ...lines.map((l) => `<div class="verdict ${l.full ? 'pass' : 'missing'}">${l.text}</div>`),
    `<p class="meta">Chạy lúc ${esc(when(run.at))}, ${run.commit ? `bản code ${esc(run.commit)}` : 'chưa có bản code nào được lưu'}. ${run.dirty ? `<strong>Có ${run.dirty} tệp sửa dở chưa lưu vào bản code này.</strong>` : 'Không có tệp sửa dở.'}</p>`,
    '<p>Máy chỉ ghi điều nó kiểm được, và chép lại lời anh trong <code>ra-mat.md</code>. Trang này không thay tư vấn pháp lý.</p>',
    look.length ? `<div class="look"><h2>Cần anh xem</h2>${look.join('\n')}</div>` : '',
    ...Object.entries(PARTS).map(([part, name]) => `<h2>${name}</h2>\n${items.filter((i) => i.part === part).map(row).join('\n')}`),
  ];
  return shell(`${title}: trước khi ra mắt`, body.filter(Boolean).join('\n'));
}
