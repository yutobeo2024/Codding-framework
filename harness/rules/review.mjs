// Việc Nặng phải có báo cáo soát của đúng bản này, và mọi chỗ máy không tự kết luận được đã có người phân xử.
// Máy chỉ biết có báo cáo và báo cáo còn mới; người soát có độc lập thật hay không thì máy không biết, và nói đúng như vậy.
import { declaredBefore } from '../lib/heavy.mjs';
import { isMerged, readReports } from '../lib/review-report.mjs';

const HOW = 'Chạy /sdlc:review để một phiên mới soát, rồi lưu nguyên văn báo cáo vào soat/<tên>.md. Người viết code không tự viết báo cáo hay lời phân xử.';

// Lỗi không có trường file: ngoại lệ trong harness.json miễn theo tệp, mà một dòng miễn cả việc soát thì quá rộng.
const finding = (message, fix = HOW) => ({ message, fix });
const at = ({ file }, line) => `${file}${line ? `:${line}` : ''}`;

export default {
  id: 'review',
  title: 'Người soát đã đọc phần Nặng',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { heavy } = ctx.config;
    if (!heavy) return { status: 'not-applicable', reason: 'harness.json không khai heavy' };
    if (!ctx.base.sha) return { status: 'not-applicable', reason: 'repo chưa có mốc nên chưa có thay đổi nào để soát' };
    // Ra mắt là lúc có người dùng thật, nên --launch vẫn đòi dù mức Nặng vừa bật.
    if (!ctx.launch && !declaredBefore(ctx)) return { status: 'not-applicable', reason: 'bản trước chưa khai heavy; cần báo cáo soát từ thay đổi kế tiếp' };
    if (!ctx.level.heavy) return { status: 'ok', reason: 'thay đổi không Nặng' };
    if (ctx.mode === 'fast') return { status: 'deferred', reason: 'việc Nặng cần báo cáo soát đúng bản này' };
    if (isMerged(ctx)) return { status: 'ok', reason: 'đã gộp, báo cáo soát đã được kiểm trước khi gộp' };

    const { id, reports, active } = readReports(ctx);
    const findings = [];
    if (!active.length) {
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
    return { status: findings.length ? 'fail' : 'ok', reason, findings };
  },
};
