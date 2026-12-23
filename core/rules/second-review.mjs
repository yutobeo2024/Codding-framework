// Người soát thứ hai đã đọc đúng bản này chưa. Luật chỉ đọc tệp kết quả, không bao giờ tự gọi: gọi là gửi code ra ngoài
// và tốn hạn mức, nên chỉ `check --second-review` làm, tại máy.
import { isSecondFile, secondFile } from '../lib/heavy.mjs';
import { answerBook, isMerged } from '../lib/review-report.mjs';
import { parseResult, STATE } from '../lib/second-report.mjs';
import { consentProblem, secondScope } from '../lib/second-scope.mjs';

const RUN = 'Chạy node harness/check.mjs --second-review tại máy rồi commit tệp nó ghi. Lệnh này gửi code vừa đổi sang OpenAI.';
const SHORT = 200;
const cut = (text) => (text.length > SHORT ? `${text.slice(0, SHORT)}…` : text.replace(/\.$/, ''));

// Lỗi không có trường file: ngoại lệ trong harness.json miễn theo tệp, mà một dòng miễn cả việc soát thì quá rộng.
const fail = (message, fix = RUN) => ({ status: 'fail', findings: [{ message, fix }] });

export default {
  id: 'second-review',
  title: 'Người soát thứ hai đã đọc thay đổi',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.config.secondReview) return { status: 'not-applicable', reason: 'harness.json không khai secondReview' };
    if (!ctx.base.sha) return { status: 'not-applicable', reason: 'repo chưa có mốc nên chưa có thay đổi nào để soát' };
    // Lệnh từ chối gửi khi nhánh chính chưa cho phép, nên ở đây cũng không được đòi: đòi thì PR bật nó không bao giờ xanh.
    const denied = consentProblem(ctx);
    if (denied) return { status: denied.kind === 'broken' ? 'unchecked' : 'not-applicable', reason: `${denied.text}; cần từ thay đổi sau khi gộp bản khai đúng` };
    const scope = secondScope(ctx);
    if (!scope.names.length) return { status: 'ok', reason: 'chỉ đổi tài liệu, test hay lockfile' };
    if (ctx.mode === 'fast') return { status: 'deferred', reason: 'cần kết quả của người soát thứ hai cho đúng bản này' };
    if (isMerged({ ...ctx, level: { files: scope.names } })) return { status: 'ok', reason: 'đã gộp, đã được kiểm trước khi gộp' };

    const file = secondFile(scope.id);
    const present = ctx.changes.filter((c) => c.status !== 'D' && isSecondFile(c.path)).map((c) => c.path);
    if (!present.includes(file)) {
      return fail(`chưa có kết quả của người soát thứ hai cho bản này, mã ${scope.id}${present.length ? `; đang có của bản khác: ${present.join(', ')}` : ''}`);
    }
    const { result, problem } = parseResult(ctx.read(file) ?? '');
    if (problem || result.id !== scope.id) return fail(`${file} hỏng: ${problem ?? 'mã ghi trong tệp khác tên tệp'}`);

    const notes = [
      ...(result.state === STATE.unread ? [{ message: `người soát thứ hai chưa soát được: ${result.reason}` }] : []),
      ...result.notes.map((n) => ({ message: `Codex ghi chú, chưa kiểm chứng: ${cut(n)}` })),
      ...result.unsent.map((u) => ({ message: `chưa đưa cho người soát thứ hai: ${u}` })),
      ...result.remarks.map((r) => ({ message: `người soát thứ hai: ${r}` })),
      ...(result.codeId === scope.codeId ? [] : [{ message: 'có tệp code không Nặng đã đổi sau khi Codex đọc; chạy lại --second-review nếu muốn nó đọc bản mới' }]),
    ];
    const answerOf = scope.heavy ? answerBook(ctx) : () => null;
    const findings = [];
    for (const f of result.findings) {
      const said = `[mã ${f.code}] Codex nghi, chưa kiểm chứng, mức ${f.severity}, ở ${f.place}: ${cut(f.what)}`;
      const answer = answerOf(f.code);
      if (scope.heavy && !answer) {
        findings.push({
          message: `người soát chính chưa trả lời nghi ngờ ${said}`,
          fix: `Người soát thử lại rồi ghi vào mục "## Nghi ngờ của người soát thứ hai" của báo cáo: | ${f.code} | tái hiện được, không tái hiện được hoặc chưa thử | đã thử gì |. Người viết code không tự ghi.`,
        });
      } else notes.push({ message: `${said}${answer ? `. ${answer}` : ''}` });
    }
    const counted = result.findings.length ? `${result.findings.length} nghi ngờ` : result.state;
    const reason = findings.length ? undefined : `${file}: ${counted}; máy chỉ biết có tệp này, không chứng minh được Codex đã viết nó`;
    return { status: findings.length ? 'fail' : 'ok', reason, findings, notes };
  },
};
