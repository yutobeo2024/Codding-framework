// Dựng trang bằng chứng cho người không đọc code. Một tệp HTML tự đủ: ảnh nằm trong tệp, không gọi mạng, không có script.
// Trang không tự kết luận: mọi chữ ĐẠT lấy từ danh sách lỗi của phép kiểm.
import fs from 'node:fs';

import { FRAME, imagePath } from './evidence-judge.mjs';
import { cutOff, forbiddenOutside, missingOnScreen } from './examples.mjs';
import { STATE } from './second-report.mjs';

export const VERDICT = { pass: 'ĐẠT', fail: 'KHÔNG ĐẠT', missing: 'CHƯA ĐỦ BẰNG CHỨNG' };
const SCREEN_NAME = { 'may-tinh': 'Máy tính', 'dien-thoai': 'Điện thoại' };
const screenName = (s) => SCREEN_NAME[s] ?? s;

export const esc =(s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} giây`;
export const when =(iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

const STYLE = `
:root{color-scheme:light}
body{font:17px/1.6 system-ui,"Segoe UI",sans-serif;color:#1c1c1c;background:#fff;max-width:1080px;margin:0 auto;padding:24px 20px 80px}
h1{font-size:28px;line-height:1.3;margin:0 0 12px}h2{font-size:22px;margin:44px 0 12px;border-bottom:1px solid #ddd;padding-bottom:6px}h3{font-size:19px;margin:0 0 6px}
p{margin:8px 0}.meta{color:#555;font-size:15px}.text{white-space:pre-wrap;margin:6px 0 12px}
.verdict{font-size:24px;font-weight:700;padding:14px 18px;border-radius:8px;margin:0 0 12px}
.pass{background:#e3f4e8;color:#0b5c2a}.fail{background:#fde7e9;color:#9b0016}.missing{background:#fdf1d8;color:#774a00}
.tag{display:inline-block;font-size:14px;font-weight:700;padding:2px 10px;border-radius:99px;margin-left:8px;vertical-align:middle}
.example{border:1px solid #ddd;border-radius:10px;padding:18px;margin:18px 0}
.look{border:2px solid #c77700;border-radius:10px;padding:6px 18px 14px;margin:20px 0}.look h2{border:0;margin:10px 0 4px}
.note{background:#fdf1d8;padding:8px 12px;border-radius:6px;margin:8px 0}.error{background:#fde7e9;padding:8px 12px;border-radius:6px;margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere}
.steps{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:16px;margin:12px 0}
.steps.wide{grid-template-columns:1fr;gap:28px}
figure{margin:0}figcaption{font-size:15px;margin-bottom:6px}img{max-width:100%;border:1px solid #bbb;border-radius:4px;display:block}
.final img{max-height:none}.checks{list-style:none;padding:0;margin:8px 0}.checks li{padding:3px 0}
.phones{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:20px}.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.two>div,.quote{background:#f5f5f5;border-radius:6px;padding:8px 12px;white-space:pre-wrap}table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:8px;border-bottom:1px solid #ddd}
@media(max-width:640px){.two{grid-template-columns:1fr}}`;

export const shell =(title, body) => `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head>
<body>
${body}
</body></html>
`;

const section = (title, items) => (items.length ? `<h2>${esc(title)}</h2>\n${items.join('\n')}` : '');
export const tag =(kind, text = VERDICT[kind]) => `<span class="tag ${kind}">${esc(text)}</span>`;

function picture(out, image, alt) {
  const file = imagePath(out, image);
  return file ? `<img alt="${esc(alt)}" src="data:image/png;base64,${fs.readFileSync(file).toString('base64')}">` : '<p class="note">Không có ảnh.</p>';
}

/** Dòng "Phải thấy", "Không được thấy" kèm dấu có hay không trên đúng màn hình cuối này. */
function checks(example, final) {
  if (!final || final.problem) return '';
  const { missing, forbidden } = missingOnScreen(example, final.text ?? '');
  const cut = cutOff(example, final);
  const row = (label, s, good, seen) => `<li>${good ? (cut.includes(s) ? '⚠️' : '✅') : '❌'} ${label}: “${esc(s)}” → ${seen ? (cut.includes(s) ? 'có trong trang nhưng bị cắt hoặc bị ẩn, xem ảnh' : 'có trên màn hình') : 'không có trên màn hình'}</li>`;
  const rows = [
    ...example.must.map((s) => row('Phải thấy', s, !missing.includes(s), !missing.includes(s))),
    ...example.mustNot.map((s) => row('Không được thấy', s, !forbidden.includes(s), forbidden.includes(s))),
  ];
  return rows.length ? `<ul class="checks">${rows.join('')}</ul>` : '<p class="note">Máy không so được ví dụ này, anh xem ảnh.</p>';
}

const finalPicture = (out, e, item, width) => {
  if (!item?.final) return '';
  const { who: name, size } = item.final;
  const who = name ? ` của ${name}` : '';
  return `<figure class="final"${width ? ` style="max-width:${width}px"` : ''}><figcaption><strong>Màn hình cuối${esc(who)}</strong> (cả trang${size ? `, màn hình ${esc(size.width)}×${esc(size.height)}` : ''})</figcaption>${picture(out, item.final.image, `Màn hình cuối của ${e.id}`)}</figure>`;
};

const problemsOf = (model, e, screen) => model.problems.filter((p) => p.example === e.id && p.screen === screen);
const kindOf = (problems) => (problems.some((p) => p.kind === 'failed') ? 'fail' : problems.length ? 'missing' : 'pass');
const itemOf = (model, e, screen) => model.items.filter((i) => i.id === e.id && i.screen === screen).at(-1) ?? null;
/** Lỗi chung của cả lần chạy thì không ví dụ nào được ghi ĐẠT. */
const exampleKind = (model, e) => {
  const kind = kindOf(model.problems.filter((p) => p.example === e.id));
  return kind === 'pass' && model.problems.some((p) => !p.example) ? 'missing' : kind;
};

/** Màn hẹp thì xếp ảnh thành lưới; màn rộng mà xếp lưới thì chữ trong ảnh nhỏ tới mức không đọc được. */
const isPhone = (screen, item) => (item?.final?.size?.width ? item.final.size.width <= 600 : screen === 'dien-thoai');

function example(model, e) {
  const [main] = model.screens;
  const item = itemOf(model, e, main);
  const change = model.changes.find((c) => c.id === e.id && c.kind === 'changed');
  const steps = (item?.steps ?? []).map((s, i) => `<figure><figcaption>${i + 1}. <strong>${esc(s.who)}</strong> ${esc(s.say)}${s.ok ? '' : ' ❌'}</figcaption>${picture(model.out, s.image, s.say)}</figure>`);
  const errors = problemsOf(model, e, main).map((p) => `<p class="error">${esc(p.message)}</p>`);
  return `<div class="example" id="${e.id}">
<h3>${e.id}. ${esc(e.title)} ${tag(exampleKind(model, e))}</h3>
${change ? `<p class="note">Lời ví dụ khác với bản trước:</p><div class="two"><div><strong>Trước</strong>\n${esc(change.before)}</div><div><strong>Bây giờ</strong>\n${esc(change.after)}</div></div>` : `<div class="text">${esc(e.body)}</div>`}
${(model.notes[e.id] ?? []).map((n) => `<p class="note">Lưu ý: ${esc(n.message)}.</p>`).join('\n')}
${errors.join('\n')}
${checks(e, item?.final)}
${steps.length ? `<div class="steps${isPhone(main, item) ? '' : ' wide'}">${steps.join('\n')}</div>` : ''}
${finalPicture(model.out, e, item)}
</div>`;
}

function otherScreen(model, screen) {
  const cards = model.examples.map((e) => {
    const problems = problemsOf(model, e, screen);
    const item = itemOf(model, e, screen);
    return `<div><h3>${e.id} ${tag(model.problems.some((p) => !p.example) && !problems.length ? 'missing' : kindOf(problems))}</h3><p class="meta">${esc(e.title)}</p>${problems.map((p) => `<p class="error">${esc(p.message)}</p>`).join('')}${checks(e, item?.final)}${finalPicture(model.out, e, item, 420)}</div>`;
  });
  return section(screenName(screen), cards.length ? [`<div class="phones">${cards.join('\n')}</div>`] : []);
}

/** Việc người phải tự xem. Không có gì thì mục này không hiện, để khi hiện là đáng đọc. */
function attention(model) {
  const items = [];
  if (model.oldName) items.push(`<p>Việc này trước đây tên là ${esc(model.oldName)}.</p>`);
  if (model.isNew) items.push('<p>Việc mới: chưa có bản trước để so, nên máy không biết lời ví dụ có đúng bản anh đã duyệt hay không.</p>');
  else if (model.changes.length) {
    items.push('<p>Ví dụ bị sửa so với bản trước:</p>', ...model.changes.map((c) => `<p><strong>${c.id}</strong>: ${esc(c.what)}</p>${c.kind === 'removed' ? `<div class="quote">${esc(c.before)}</div>` : c.kind === 'changed' ? `<div class="two"><div><strong>Trước</strong>\n${esc(c.before)}</div><div><strong>Bây giờ</strong>\n${esc(c.after)}</div></div>` : ''}`));
  }
  const blind = model.examples.filter((e) => !e.must.length && !e.mustNot.length).map((e) => e.id);
  if (blind.length) items.push(`<p>${blind.join(', ')}: máy không so được, anh xem ảnh.</p>`);
  for (const e of model.examples) {
    const actions = (model.notes[e.id] ?? []).filter((n) => n.action);
    if (actions.length) items.push(`<p>${e.id} có bước làm hộ: ${esc(actions.map((n) => n.message).join('; '))}.</p>`);
    for (const screen of model.screens) {
      const final = itemOf(model, e, screen)?.final;
      const cut = cutOff(e, final);
      for (const o of forbiddenOutside(e, final).filter((x) => x.where !== FRAME)) {
        items.push(`<p>${e.id}, ${esc(screenName(screen))}: điều không được thấy có ở ${esc(o.where)}: “${esc(o.text)}”. Ảnh không chụp chỗ này.</p>`);
      }
      if (cut.length) items.push(`<p>${e.id}, ${esc(screenName(screen))}: chữ bị cắt hoặc bị ẩn, người dùng có thể không đọc được: ${cut.map((s) => `“${esc(s)}”`).join(', ')}.</p>`);
    }
  }
  items.push(...model.edited.map((c) => `<p>${esc(c.message)}. Xem các bước của ${c.id} còn đúng lời ví dụ không.</p>`));
  return items.length ? `<div class="look"><h2>Cần anh xem</h2>${items.join('\n')}</div>` : '';
}

const REVIEW = 'nguoi-soat';

/** Một dòng ngay dưới kết luận: đã có ai soát bản này chưa. */
function reviewLine({ heavyId, reviews }) {
  const link = (r) => `<a href="#${REVIEW}">${esc(r.file)}</a>`;
  const valid = reviews.filter((r) => !r.old);
  if (valid.length) return `<p>Có báo cáo của người soát: ${valid.map(link).join(', ')}. Máy không biết người soát có độc lập hay không.</p>`;
  const old = reviews.map((r) => `${link(r)}: là soát bản cũ`).join('; ');
  return `<p class="note"><strong>Chưa có người soát${old ? ' bản này' : ''}.</strong>${old ? ` ${old}.` : ''}${heavyId ? ` Việc này ở mức Nặng nên phải có báo cáo soát, mã của bản này là ${esc(heavyId)}.` : ''}</p>`;
}

const reviewSection = ({ reviews }) => (reviews.length ? `<div id="${REVIEW}">${section('Báo cáo của người soát', reviews.map((r) => `<h3><code>${esc(r.file)}</code>${r.old ? ` ${tag('missing', 'soát bản cũ')}` : ''}</h3><div class="text">${esc(r.text)}</div>`))}</div>` : '');

const SECOND = 'nguoi-soat-thu-hai';
const secondSays = ({ problem, state, reason, findings, notes }) => {
  if (problem) return `tệp kết quả hỏng nên không đọc được (${problem})`;
  if (state === STATE.unread) return `chưa soát được: ${reason}`;
  return [findings.length && `${findings.length} nghi ngờ`, notes.length && 'có ghi chú cần đọc'].filter(Boolean).join(', ') || 'đã đọc và không nêu gì';
};
const secondLine = ({ second }) => (second ? `<p class="meta"><a href="#${SECOND}">Người soát thứ hai</a> (Codex, một máy khác): ${esc(secondSays(second))}. Lời của máy, chưa kiểm chứng, không ảnh hưởng tới kết luận ở trên.</p>` : '');

/** Lời của Codex là dữ liệu chưa tin: chữ nào cũng qua esc, không dựng liên kết từ đó. */
function secondSection({ second }) {
  if (!second) return '';
  const { file, stale, findings = [], notes = [], unsent = [], remarks = [] } = second;
  const say = (text) => `<p class="note">${esc(text)}</p>`;
  return `<div id="${SECOND}">${section('Người soát thứ hai (Codex)', [
    `<p><code>${esc(file)}</code>: ${esc(secondSays(second))}.</p>`,
    '<p>Đây là góp ý của máy, chưa kiểm chứng, không ảnh hưởng tới kết luận của trang. Nó không thay được người soát.</p>',
    ...(second.state === STATE.clean ? ['<p>Không nêu gì không có nghĩa là không còn lỗi.</p>'] : []),
    ...(stale ? [say('Có tệp code đã đổi sau khi Codex đọc.')] : []),
    ...findings.map((f) => `<div class="example"><h3>Nghi ngờ mức ${esc(f.severity)} <span class="meta">[mã ${esc(f.code)}]</span></h3><p class="meta">Ở ${esc(f.place)}</p><div class="text">${esc(f.what)}</div></div>`),
    ...notes.map((n) => say(`Codex ghi chú, thường là chữ trong code gửi riêng cho máy soát: ${n}`)),
    ...unsent.map((u) => say(`Chưa đưa cho Codex: ${u}`)),
    ...remarks.map((r) => say(`Lưu ý: ${r}`)),
  ])}</div>`;
}

/**
 * second: kết quả của người soát thứ hai cho đúng bản này, { file, stale, ...parseResult().result } hoặc { file, problem }; không có thì null.
 * model: { name, title, screens, examples, items, problems, notes, changes, isNew, oldName, heavyId, reviews, second, out, run: { at, commit, dirty, command, ms, tool } }.
 * heavyId: mã nội dung khi thay đổi này phải có báo cáo soát, không thì null. reviews: [{ file, text, old, alarms }], old là báo cáo của bản khác,
 * alarms là điều chưa ổn báo cáo tự ghi. problems là lỗi của việc này, kể cả lỗi chung (example null). Trả { html, verdict, passed, alarms }.
 */
export function taskPage(model) {
  const verdict = kindOf(model.problems);
  const passed = model.examples.filter((e) => exampleKind(model, e) === 'pass').length;
  // Ví dụ đạt mà người soát còn nêu lỗi thì ô kết luận không được xanh trơn: nhiều người chỉ đọc ô đó.
  const alarms = model.reviews.filter((r) => r.alarms.length).map((r) => `${r.file} ghi ${r.alarms.join(', ')}`).join('; ');
  const { at, commit, dirty, command, ms, tool } = model.run;
  const general = model.problems.filter((p) => !p.example).map((p) => `<p class="error">${esc(p.message)}</p>`);
  const version = commit ? `bản code ${commit}` : 'chưa có bản code nào được lưu';
  const body = [
    `<h1>${esc(model.title)}</h1>`,
    `<div class="verdict ${alarms && verdict === 'pass' ? 'missing' : verdict}">${VERDICT[verdict]}: ${passed} trên ${model.examples.length} ví dụ đạt${alarms ? `<br>Nhưng người soát còn nêu: ${esc(alarms)}` : ''}</div>`,
    verdict === 'pass' ? '<p>Chỉ tính các ví dụ đã viết. Điều chưa có ví dụ thì máy chưa kiểm.</p>' : '',
    reviewLine(model),
    secondLine(model),
    `<p class="meta">Chạy lúc ${esc(when(at))}, ${esc(version)}. ${dirty ? `<strong>Có ${dirty} tệp sửa dở chưa lưu vào bản code này.</strong>` : 'Không có tệp sửa dở.'}</p>`,
    ...general,
    attention(model),
    section('Ví dụ', model.examples.filter((e) => e.id[0] === 'V').map((e) => example(model, e))),
    section('Điều không được xảy ra', model.examples.filter((e) => e.id[0] === 'K').map((e) => example(model, e))),
    ...model.screens.slice(1).map((s) => otherScreen(model, s)),
    reviewSection(model),
    secondSection(model),
    section('Cho kỹ sư', [`<p class="meta">Lệnh: <code>${esc(command ?? 'chưa chạy')}</code><br>Thời gian: ${ms === null ? 'không đo được' : seconds(ms)}<br>Công cụ: ${esc(tool ?? 'không rõ')}<br>Việc: <code>${esc(model.name)}</code></p>`]),
  ];
  return { html: shell(`${VERDICT[verdict]}: ${model.title}`, body.filter(Boolean).join('\n')), verdict, passed, alarms };
}

/** rows: [{ name, title, verdict, passed, total, alarms }]; verdict là null khi việc đó không chạy lần này. removed: việc có ở bản trước mà nay mất. */
export function indexPage(rows, { at, removed = [] }) {
  const look = removed.length ? `<div class="look"><h2>Cần anh xem</h2>${removed.map((r) => `<p><code>${esc(r.file)}</code>: ${esc(r.message)}.</p>`).join('\n')}</div>\n` : '';
  const line = (r) => `<tr><td><a href="${esc(encodeURIComponent(r.name))}.html">${esc(r.title)}</a></td><td>${r.verdict ? `${tag(r.verdict)} ${r.passed}/${r.total} ví dụ${r.alarms ? `<p class="note">Người soát còn nêu: ${esc(r.alarms)}</p>` : ''}` : 'không chạy lần này, mở trang để xem lần trước'}</td></tr>`;
  return shell('Bằng chứng', `<h1>Bằng chứng</h1>\n<p class="meta">Lần chạy gần nhất: ${esc(when(at))}</p>\n${look}<table><tr><th>Việc</th><th>Kết quả</th></tr>${rows.map(line).join('\n')}</table>`);
}
