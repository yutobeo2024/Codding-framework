// Việc Nặng phải có báo cáo soát của đúng bản này, và mọi chỗ máy không tự kết luận được đã có người phân xử.
// Máy chỉ biết có báo cáo và báo cáo còn mới; người soát có độc lập thật hay không thì máy không biết, và nói đúng như vậy.
import { createHash } from 'node:crypto';

import { git } from '../lib/git.mjs';
import { declaredBefore, wholeHeavy } from '../lib/heavy.mjs';
import { launchSigns } from '../lib/review-alarms.mjs';
import { isMerged, readReports } from '../lib/review-report.mjs';

const HOW = 'Chạy /sdlc:review để một phiên mới soát, rồi lưu nguyên văn báo cáo vào soat/<tên>.md. Người viết code không tự viết báo cáo hay lời phân xử.';
const FIX_ALARM = 'Sửa code rồi giao người soát mới đọc lại: code Nặng đổi là mã đổi, báo cáo này hết hiệu lực. Nếu thật ra đã sửa thì chính người soát thêm " · đã sửa" vào cuối dòng đó, không viết gì sau chữ này. Người viết code không tự sửa báo cáo.';

// Lỗi không có trường file: ngoại lệ trong harness.json miễn theo tệp, mà một dòng miễn cả việc soát thì quá rộng.
const finding = (message, fix = HOW) => ({ message, fix });
const at = ({ file }, line) => `${file}${line ? `:${line}` : ''}`;

/** Vì sao thay đổi này không phải có báo cáo soát; null là phải có. --launch không hỏi: ra mắt là lúc có người dùng thật. */
function exemption(ctx) {
  if (!ctx.base.sha) return { status: 'not-applicable', reason: 'repo chưa có mốc nên chưa có thay đổi nào để soát' };
  if (!declaredBefore(ctx)) return { status: 'not-applicable', reason: 'bản trước chưa khai heavy; cần báo cáo soát từ thay đổi kế tiếp' };
  if (!ctx.level.heavy) return { status: 'ok', reason: 'thay đổi không Nặng' };
  if (ctx.mode === 'fast') return { status: 'deferred', reason: 'việc Nặng cần báo cáo soát đúng bản này' };
  if (isMerged(ctx)) return { status: 'ok', reason: mergedReason(ctx) };
  return null;
}

/** Máy không thấy lần kiểm ở PR, nên không nói là đã kiểm. Không có bản trên máy chủ thì cả việc đã qua PR cũng không biết. */
function mergedReason({ ci, root, config }) {
  const remote = `origin/${config.mainBranches[0]}`;
  if (ci || git(root, ['rev-parse', '--verify', '--quiet', remote]).code === 0) return 'đã gộp vào nhánh chính; báo cáo soát được đòi ở PR, máy không kiểm lại ở đây';
  return `coi như đã gộp vì đang ở nhánh chính, nhưng repo không có ${remote} nên không biết đã qua PR chưa; có thể chưa ai soát`;
}

const MAX_NAMES = 40;

/** Lỗi khi ra mắt mà chưa ai soát toàn bộ phần Nặng, kể cả code có từ trước khi bật mức Nặng. */
function unreviewed(files, id) {
  const more = files.length > MAX_NAMES ? ` và ${files.length - MAX_NAMES} tệp nữa, khớp heavy.paths, migrations và tệp khai trong heavy` : '';
  return finding(`chưa có báo cáo soát nào cho toàn bộ phần Nặng đang có, gồm ${files.length} tệp, mã phải ghi là ${id}: ${files.slice(0, MAX_NAMES).join(', ')}${more}`,
    `Giao một người soát mới đọc toàn bộ phần Nặng, không chỉ phần vừa đổi (/sdlc:review, đoạn "Trước khi ra mắt"), rồi lưu nguyên văn báo cáo vào soat/<tên>.md, có dòng "Mã nội dung: ${id}". Người viết code không tự viết báo cáo.`);
}

export default {
  id: 'review',
  title: 'Người soát đã đọc phần Nặng',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { heavy } = ctx.config;
    if (!heavy) return { status: 'not-applicable', reason: 'harness.json không khai heavy' };
    const exempt = ctx.launch ? null : exemption(ctx);
    const notes = ctx.level.linked.map((file) => ({ file, message: 'tệp mới nằm ngoài heavy.paths mà code Nặng vừa đổi dùng tới; nên thêm vào heavy.paths. Lần này người soát phải đọc cả tệp này, nhưng gộp xong thì không ai canh nó nữa' }));
    notes.push(...ctx.level.nearby.map((file) => ({ file, message: 'Cần anh xem: tệp ngoài heavy.paths, đổi cùng lúc với code Nặng và được code Nặng dùng tới. Nếu vừa dời logic tiền, quyền hay dữ liệu khách sang đây thì phải thêm vào heavy.paths; máy không tính tệp này vào mã nội dung nên không đòi soát' })));
    if (exempt) return exempt.status === 'not-applicable' ? exempt : { ...exempt, notes };

    const { id, reports, active } = readReports(ctx);
    if (!id) return { status: 'ok', reason: 'repo không có tệp Nặng nào' };
    const signs = ctx.launch ? active.map((r) => ({ file: r.file, ...launchSigns(r.text) })) : [];
    // alarm, doubt: mục kiem-du của trang ra mắt chép riêng những dòng này. Đứng đầu để không bị cắt khỏi danh sách.
    const findings = signs.flatMap(({ file, severe }) => severe.map((s) => ({ ...finding(`người soát còn nêu, trong ${file}: ${s}`, FIX_ALARM), alarm: true })));
    notes.push(...signs.flatMap(({ file, doubts }) => doubts.map((s) => ({ file, message: `Cần anh xem: người soát ghi ${s}`, doubt: true }))));
    notes.push(...signs.flatMap(({ file, settled }) => settled.map((s) => ({ file, message: `Không chặn vì báo cáo ghi phần này đã sửa, máy không kiểm lại: ${s}`, doubt: true }))));
    if (!active.length && ctx.launch) findings.push(unreviewed(wholeHeavy(ctx), id));
    else if (!active.length) {
      const old = reports.filter((r) => r.id).map((r) => `${r.file} ghi mã ${r.id}`).join(', ');
      findings.push(finding(old ? `báo cáo soát là của bản khác: ${old}; mã đúng của bản này là ${id}` : `chưa có báo cáo soát nào ghi mã ${id}`));
    }
    // Báo cáo của bản cũ thì sai dạng hay không cũng không còn quan trọng.
    for (const r of reports.filter((x) => !x.id || active.includes(x))) {
      findings.push(...r.errors.map((e) => finding(`${at(r, e.line)}: ${e.message}`, e.fix)));
    }
    for (const r of active) {
      if (!r.unread) findings.push(finding(`${at(r)}: thiếu mục "## Tệp Nặng chưa xem"`, 'Người soát ghi "Không có", hoặc kể từng tệp chưa xem kèm vì sao.'));
      findings.push(...(r.unread ?? []).map((u) => finding(`${at(r, u.line)}: người soát chưa xem ${u.file}: ${u.why}`, 'Để người soát xem nốt tệp này rồi sửa lại báo cáo.')));
    }

    if (heavy.mutation) {
      const measured = ctx.results?.find((r) => r.id === 'mutation');
      if (!measured) findings.push(finding('không có kết quả của phép kiểm mutation để biết chỗ nào phải phân xử', 'Đây là lỗi của bộ khung, không được bỏ qua: luật mutation phải chạy trước luật này.'));
      findings.push(...(measured?.notes ?? []).filter((n) => n.site).map((n) => finding(
        `${at(n, n.line)}: ${n.message}`,
        `Thêm test giữ chỗ này nếu được. Không thì người soát ghi vào mục "## Phân xử" của báo cáo: | ${n.site} | vô hại | tệp:dòng | lý do |.`,
      )));
    }
    const reason = findings.length ? undefined : `có ${active.map((r) => r.file).join(', ')} đúng mã ${id}; máy không biết người soát có độc lập hay không`;
    const severe = signs.flatMap((s) => s.severe).sort();
    // Mã mà lời bỏ qua luật này phải ghi. Gồm cả điều người soát còn nêu: bỏ qua lúc chưa ai soát không phải là chấp nhận lỗi tìm ra sau đó.
    const skipId = severe.length ? createHash('sha256').update(JSON.stringify([id, ...severe])).digest('hex').slice(0, 16) : id;
    return { status: findings.length ? 'fail' : 'ok', reason, findings, notes, ...(ctx.launch && { skipId }) };
  },
};
