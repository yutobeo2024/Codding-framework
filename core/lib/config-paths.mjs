// harness.json đúng hình dạng mà trỏ vào chỗ không có gì thì phép kiểm tắt lặng lẽ: gõ sai mẫu migration
// là luật 6 không còn tệp nào để giữ. Ở đây kiểm các đường dẫn, nhánh và mẫu đã khai có khớp với repo không.
import { DEFAULTS } from './config.mjs';
import { git } from './git.mjs';
import { matchAny, matchGlob } from './glob.mjs';

const FILE = 'harness.json';
const clean = (p) => p.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function branchExists(root, name) {
  if (git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).code !== 0) return true; // repo chưa có commit thì chưa có nhánh nào
  return ['refs/heads/', 'refs/remotes/origin/'].some((p) => git(root, ['rev-parse', '--verify', '--quiet', `${p}${name}`]).code === 0);
}

/**
 * Trả { findings, notes }.
 * files: mọi tệp đang xét. baseFiles: mọi tệp ở mốc, null khi không có mốc (--validate).
 * inChange: harness.json của chính thay đổi đang xét. Trên CI nó khác config (bản của nhánh gốc):
 * mục nào thay đổi này đã sửa hay gỡ thì để luật đọc bản mới lo, không báo theo bản cũ.
 */
export function checkConfigPaths({ root, config, files, baseFiles = null, inChange = null }) {
  const findings = [];
  const notes = [];
  const kept = (pick) => !inChange || same(pick(inChange), pick(config));
  const hadBefore = (test) => Boolean(baseFiles?.some(test));
  const missing = (test, field, what, fix) => {
    if (files.some(test)) return;
    if (hadBefore(test)) {
      notes.push({ file: FILE, message: `${field}: ${what} vừa hết tệp trong thay đổi này; gỡ hoặc sửa mục đó trong harness.json ngay lần này, nếu không lần sau sẽ đỏ` });
    } else findings.push({ file: FILE, message: `${field}: ${what} nhưng không khớp tệp nào trong repo, phép kiểm dựa vào nó đang không giữ gì`, fix });
  };

  const main = config.mainBranches[0];
  if (kept((c) => c.mainBranches?.[0]) && !branchExists(root, main)) {
    findings.push({
      file: FILE, message: `mainBranches[0]: nhánh "${main}" không có trong repo (cả ở máy lẫn origin/${main}), nên không tính đúng được mốc so sánh`,
      fix: 'Sửa mainBranches trong harness.json thành tên nhánh chính thật, ví dụ "main" hay "master". Nhánh chưa tải về thì chạy git fetch origin.',
    });
  }

  config.migrations.forEach((m, i) => {
    if (!kept((c) => c.migrations?.find((x) => x.files === m.files) ?? null)) return;
    missing((f) => matchGlob(f, m.files), `migrations[${i}].files`, `mẫu "${m.files}"`,
      'Sửa mẫu cho đúng chỗ chứa tệp SQL, ví dụ "drizzle/*.sql". Không còn migration thì gỡ mục đó.');
    if (m.journal) {
      missing((f) => matchGlob(f, m.journal), `migrations[${i}].journal`, `tệp mục lục "${m.journal}"`,
        'Sửa đường dẫn tệp mục lục cho đúng, ví dụ "drizzle/meta/_journal.json". Công cụ không tạo mục lục thì bỏ trường journal.');
    }
  });

  const example = config.exampleFeature && clean(config.exampleFeature);
  if (example && kept((c) => c.exampleFeature ?? null) && !files.some((f) => f.startsWith(`${example}/`))) {
    findings.push({
      file: FILE, message: `exampleFeature: thư mục "${example}" không có hoặc không còn tệp nào, mà CLAUDE.md đang bảo agent theo mẫu ở đó`,
      fix: 'Khôi phục thư mục tính năng mẫu, hoặc sửa exampleFeature trong harness.json thành tính năng mẫu khác hay null.',
    });
  }

  for (const pattern of config.heavy?.paths ?? []) {
    if (!kept((c) => Boolean(c.heavy?.paths?.includes?.(pattern)))) continue;
    missing((f) => matchGlob(f, pattern), 'heavy.paths', `mẫu "${pattern}"`,
      'Sửa mẫu cho đúng chỗ chứa code về tiền, quyền, dữ liệu khách. Không còn code đó thì gỡ mẫu.');
  }
  const { permissions = null, personalData = null } = config.heavy ?? {};
  const declared = [
    ['heavy.permissions.table', permissions?.table, (c) => c.heavy?.permissions?.table],
    ['heavy.permissions.setup', permissions?.setup, (c) => c.heavy?.permissions?.setup],
    ['heavy.personalData', personalData, (c) => c.heavy?.personalData],
  ];
  // Tệp này mất là mất luôn điều để kiểm, nên đỏ cả khi chính thay đổi đang xét vừa xóa nó.
  for (const [field, file, pick] of declared) {
    if (!file || files.includes(file) || !kept((c) => pick(c) ?? null)) continue;
    findings.push({ file: FILE, message: `${field}: không có tệp "${file}"`, fix: 'Khôi phục tệp, hoặc sửa đường dẫn trong harness.json. Tên tệp phân biệt chữ hoa chữ thường.' });
  }

  const anyTest = files.some((f) => matchAny(f, DEFAULTS.protectedTests));
  if (anyTest && !same(config.protectedTests, DEFAULTS.protectedTests) && kept((c) => c.protectedTests ?? DEFAULTS.protectedTests)) {
    missing((f) => matchAny(f, config.protectedTests), 'protectedTests', `mẫu ${config.protectedTests.map((p) => `"${p}"`).join(', ')}`,
      'Sửa protectedTests cho khớp tệp test thật, hoặc bỏ trường này để dùng mẫu mặc định.');
  }
  if (anyTest && config.concurrentTests.length && !same(config.concurrentTests, DEFAULTS.concurrentTests) && kept((c) => c.concurrentTests ?? DEFAULTS.concurrentTests)
    && !files.some((f) => matchAny(f, config.concurrentTests))) {
    notes.push({ file: FILE, message: `concurrentTests: mẫu ${config.concurrentTests.map((p) => `"${p}"`).join(', ')} không khớp tệp nào; gõ nhầm thì test tranh nhau sẽ không chạy trên Postgres` });
  }
  return { findings, notes };
}
