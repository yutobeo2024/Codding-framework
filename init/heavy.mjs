// Mức Nặng khi cài: repo mới đủ gói thì chép mẫu và khai luôn; còn lại để trống, in đề xuất và cách bật.
import path from 'node:path';
import { git } from '../core/lib/git.mjs';
import { declaredFiles } from '../core/lib/heavy.mjs';
import { COPY_DIR } from '../core/lib/old-version.mjs';
import { EXEC } from './config.mjs';
import { readText } from './detect.mjs';
import { cannotCopy, specs } from './evidence.mjs';
import { suggestHeavy } from './heavy-suggest.mjs';

const RULE_FILE = 'harness/rules/mutation.mjs';
/** Thư mục tạm của phép thử đường lùi và của công cụ làm sai code. */
export const HEAVY_DIRS = [COPY_DIR, '.stryker-tmp'];
/** Trang do check --launch dựng. Lời của chủ dự án nằm ở ra-mat.md, init không bao giờ đụng tới tệp đó. */
const LAUNCH_PAGE = 'ra-mat.html';
const REPORT_SAMPLE = 'soat/bao-cao.md';

/** Thứ máy tạo ra, không được vào kho. Trang ra mắt chỉ thêm khi đã khai thứ chỉ --launch dùng. */
export const rebuiltPaths = ({ heavy, launch, release }) => [
  ...(heavy ? HEAVY_DIRS.map((d) => `${d}/`) : []),
  ...(heavy?.personalData || launch ? [LAUNCH_PAGE] : []),
  ...(release?.backup ? ['khoi-phuc-*/'] : []), // release.mjs restore đổ tệp của khách ra đây
];

/** Báo cáo soát không vào kho thì CI không thấy và luật review đỏ mãi. Hỏi thẳng git, vì mẫu bỏ qua viết được nhiều kiểu. */
export function reportAdvice(root, config) {
  if (!config.heavy || git(root, ['check-ignore', '-q', REPORT_SAMPLE]).code !== 0) return [];
  return ['.gitignore: đang bỏ qua soat/, nơi lưu báo cáo soát của việc Nặng. Bỏ dòng đó, không thì CI không thấy báo cáo và đỏ mãi'];
}

/** Lưu ý về người soát. init không biết kho có công khai không nên nói cho cả hai trường hợp. */
export function reviewNotes({ heavy, secondReview }) {
  return [
    ...(heavy || secondReview ? ['Kho công khai: tệp trong soat/ ai cũng đọc được, nên có thể công bố lỗ hổng chưa vá. Còn lỗi đã tái hiện mà chưa vá thì không push gì; vá xong mới commit báo cáo của bản cuối. Cách làm nằm ở /sdlc:review.'] : []),
    ...(secondReview ? [] : ['Người soát thứ hai, không bắt buộc: thêm "secondReview": { "tool": "codex" } vào harness.json thì Codex đọc lại mỗi thay đổi. Bật nghĩa là gửi code vừa đổi sang OpenAI, nên chủ dự án tự quyết; init không tự khai. Máy che mật khẩu viết trong code trước khi gửi nhưng không bắt hết, và không nhận ra dữ liệu khách viết thẳng trong code. Khai trong một PR riêng, gộp vào nhánh chính rồi thay đổi sau đó mới dùng được.']),
  ];
}

/** Chỉ chép khi đã chép tính năng mẫu. Trả { files, config, reason }. */
export function chooseHeavy(root, facts, { heavy }) {
  const reason = cannotCopy(root, facts, heavy, 'tệp mẫu của mức Nặng');
  if (reason) return { files: [], config: null, reason };
  const { mutation } = heavy.config;
  return { files: heavy.files, config: { ...heavy.config, mutation: { ...mutation, command: `${EXEC[facts.manager.name]} ${mutation.command}` } }, reason: null };
}

/** Thư mục chứa tệp dựng dữ liệu giả; tệp này là TypeScript nằm ngoài src. */
export const setupDir = (heavy) => path.posix.dirname(heavy.permissions.setup);

function suggestionNotes(root, facts) {
  const { groups, paths } = suggestHeavy({ files: facts.files, browserRoots: facts.browserRoots, read: (p) => readText(root, p) });
  if (!groups.length) return { paths, notes: ['Đề xuất cho mức Nặng: không thấy thư mục, tệp hay bảng nào có tên về tiền, quyền, dữ liệu khách. Bạn tự chỉ ra nếu có.'] };
  const lines = groups.map((g) => `${g.label}: ${[g.paths.join(', '), g.tables.length ? `bảng ${g.tables.join(', ')}` : ''].filter(Boolean).join('; ')}.`);
  return { paths, notes: ['Đề xuất cho mức Nặng, chỉ đoán theo tên nên có thể thừa hoặc thiếu. Bạn xem lại từng dòng dưới đây:', ...lines] };
}

/** Lưu ý in cho người dùng khi repo chưa khai heavy. upgradeFrom: installed.json của lần cài trước. */
export function heavyNotes({ root, facts, config, heavy, reason, upgradeFrom, addDev }) {
  if (config.heavy || config.profile !== 'typescript') return [];
  const { paths, notes } = suggestionNotes(root, facts);
  const old = upgradeFrom && !upgradeFrom.files?.includes(RULE_FILE);
  const declared = `"heavy": ${JSON.stringify({ paths: paths.length ? paths : ['<thư mục>/**'] })}`;
  return [
    `Mức Nặng: repo chưa khai${reason ? ` (${reason})` : ''}. Khai rồi thì việc chạm tiền, đăng nhập và quyền, dữ liệu khách hay cấu trúc cơ sở dữ liệu phải qua thêm phép kiểm.`,
    ...notes,
    `Cách bật mức Nặng: đi hai PR, vì CI đọc harness.json của nhánh chính.${old ? ' Bản đang cài ở nhánh chính chưa có mức Nặng, nên gộp PR nâng cấp trước.' : ''} `
      + `PR thứ nhất: thêm ${declared} vào harness.json sau khi sửa cho đúng; chạy lại init để .gitignore có hai thư mục tạm; dặn lint bỏ qua ${HEAVY_DIRS.map((d) => `${d}/`).join(' và ')}. `
      + `Muốn máy thử cả bảng "ai thấy gì", độ mạnh của test và đường lùi của migration: ${addDev} ${specs(heavy.devDependencies)}; chép ${heavy.files.map((f) => f.path).join(', ')} trong examples/typescript của kho bộ khung rồi sửa theo app; khai thêm permissions, mutation, migrate như harness.json ở cùng chỗ đó. `
      + 'PR thứ hai: việc đầu tiên chạm những chỗ đã khai; từ đây CI mới kiểm.',
  ];
}

/** Lưu ý khi gỡ: tệp người dùng đã duyệt thì giữ, thư mục tạm thì chỉ nêu tên. */
export function removalNotes({ heavy, files, has }) {
  const kept = [...declaredFiles(heavy), ...(heavy?.mutation ? files.filter((f) => /^stryker\.config\.[cm]?js$/.test(f)) : [])].filter(has);
  const left = HEAVY_DIRS.filter(has);
  return [
    ...(kept.length ? [`Giữ lại ${kept.join(', ')}: là của ứng dụng, nhưng không còn máy nào thử theo các tệp này; không cần thì tự xóa.`] : []),
    ...(left.length ? [`Còn thư mục tạm ${left.map((d) => `${d}/`).join(', ')}: .gitignore không còn bỏ qua nữa, nên tự xóa trước khi commit.`] : []),
    ...(has(LAUNCH_PAGE) ? [`Còn trang ${LAUNCH_PAGE} do --launch dựng: không cần nữa thì tự xóa, đừng commit.`] : []),
  ];
}
