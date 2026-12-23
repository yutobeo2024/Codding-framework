// In kế hoạch cho người đọc, không cần biết code.
import path from 'node:path';

const SIGN = { create: 'thêm', update: 'sửa', delete: 'xóa' };
const MAX_LONG_FILES = 10;

const LIMITS = [
  'Kho riêng tư trên GitHub cần gói Pro trở lên mới khóa được nhánh chính. Không khóa thì CI đỏ chỉ là báo hiệu, vẫn gộp được.',
  'Phép kiểm "tep-canh-gac" chỉ có tác dụng từ sau PR cài đặt này, và chỉ khi nhánh chính trùng nhánh mặc định trên GitHub.',
  'Kho công khai trên GitHub: từ 02/12/2026 GitHub mặc định chặn sự kiện pull_request_target, nên "tep-canh-gac" không chạy và cũng không báo gì. Muốn có dấu này: vào Settings, mục Actions, Policies, tạo một chính sách cho phép pull_request_target chỉ riêng tệp .github/workflows/harness-guard.yml.',
  '"tep-canh-gac" đỏ không phải là lỗi: nó nghĩa là người phải tự xem rồi tự bấm gộp. Khi khóa nhánh chỉ bắt buộc "kiem".',
  'Git hook không đi theo khi clone. Máy khác clone về thì chạy lại init; CI mới là chỗ giữ.',
];

const show = (root, p) => {
  const rel = path.relative(root, p);
  return rel.startsWith('..') || path.isAbsolute(rel) ? p : rel.replaceAll('\\', '/');
};
const section = (title, items) => (items.length ? ['', title, ...items.map((i) => `  - ${i}`)] : []);

function describe({ facts, ownWorkflows = [] }) {
  const { manager, mainBranch, packages, migrations, hasClaudeMd, browserRoots, serverRoots } = facts;
  const workflows = facts.workflows.filter((w) => !ownWorkflows.includes(w));
  return section('Nhận thấy:', [
    `${facts.isNew ? 'repo mới' : 'repo đang chạy'}: ${facts.sourceCount} tệp nguồn, ${facts.commits} commit`,
    `package manager ${manager.name}, nhánh chính ${mainBranch.name}`,
    `${facts.monorepo ? 'nhiều package' : 'một package'}: ${packages.map((p) => p.dir).join(', ') || 'không có package.json'}`,
    migrations.length ? `migration: ${migrations.map((m) => m.files).join(', ')}` : 'không thấy thư mục migration',
    `chỉ chạy trong trình duyệt: ${browserRoots.join(', ') || 'không nhận ra'}; chỉ chạy ở máy chủ: ${serverRoots.join(', ') || 'không nhận ra'}`,
    workflows.length ? `CI có sẵn, giữ nguyên: ${workflows.join(', ')}` : ownWorkflows.length ? 'chưa có CI nào ngoài CI của bộ khung' : 'chưa có CI',
    hasClaudeMd ? 'CLAUDE.md có sẵn, chỉ thêm hoặc sửa phần giữa hai dấu mốc' : 'chưa có CLAUDE.md',
  ]);
}

function tooLong({ limit, files }) {
  if (!files.length) return [`Không có tệp nào dài hơn ${limit} dòng.`];
  const list = files.slice(0, MAX_LONG_FILES).map((f) => `${f.file} (${f.lines})`).join(', ');
  return [`${files.length} tệp dài hơn ${limit} dòng: ${list}${files.length > MAX_LONG_FILES ? ', …' : ''}. Chúng chỉ không được dài thêm; muốn đổi hạn thì sửa maxLines.limit.`];
}

/** state: 'preview' | 'blocked' | 'done' */
export function formatPlan({ root, plan, remove, state }) {
  const { ops, blockers, notes, manual, facts, config } = plan;
  const out = [remove ? `Gỡ bộ khung khỏi ${root}` : `Cài bộ khung vào ${root}`];
  if (facts) out.push(...describe(plan));
  out.push(...section(state === 'done' ? 'Đã đổi:' : 'Sẽ đổi:', ops.map((o) => `${SIGN[o.action]} ${show(root, o.path)}: ${o.reason}`)));
  if (!ops.length && !blockers.length) out.push('', remove ? 'Không có gì để gỡ.' : 'Không có gì phải đổi.');
  if (config && state !== 'done' && ops.some((o) => show(root, o.path) === 'harness.json')) out.push('', 'harness.json sẽ là:', JSON.stringify(config, null, 2));
  out.push(...section('PHẢI XỬ LÝ TRƯỚC, init chưa cài được:', blockers));
  out.push(...section('Lưu ý:', [...(plan.tooLong ? tooLong(plan.tooLong) : []), ...notes]));
  out.push(...section('Việc bạn cần làm tay:', manual));
  if (!remove) out.push(...section('Giới hạn cần biết:', LIMITS));
  if (state === 'blocked') out.push('', 'DỪNG: chưa ghi gì. Xử lý các mục ở trên rồi chạy lại.');
  else if (state === 'preview' && ops.length) out.push('', 'Đây là bản xem trước, chưa ghi gì. Đồng ý thì chạy lại kèm --apply.');
  else if (state === 'done' && ops.length) out.push('', remove ? 'Đã gỡ xong.' : 'Đã cài xong. Xem lại rồi commit các tệp trên, sau đó chạy: node harness/check.mjs --full');
  return out.join('\n');
}
