// Đọc và kiểm harness.json. Sai, thiếu hay thừa trường đều là lỗi: gõ nhầm tên trường
// mà im lặng thì phép kiểm tắt lúc nào không ai biết.
import { EXPECTED_RULES } from '../rules/expected.mjs';

export const CONFIG_FILE = 'harness.json';

export const DEFAULTS = {
  protectedTests: ['**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}'],
  concurrentTests: ['*.pg.test.ts'],
  migrations: [],
  featureRoots: [],
  browserRoots: [],
  serverRoots: [],
  exampleFeature: null,
  evidence: null,
  heavy: null,
  launch: null,
  secondReview: null,
  release: null,
  exceptions: [],
};

export const EVIDENCE_DIR = 'bang-chung';

export const DEFAULT_MAX_LINES = {
  limit: 400,
  exclude: ['**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}', '**/drizzle/**', '**/migrations/**', '**/*.generated.*'],
};

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isStrList = (v) => Array.isArray(v) && v.every(isStr);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Đường dẫn trong repo, dùng "/", không bắt đầu hay kết thúc bằng "/", không leo ra ngoài. */
const isInside = (v) => isStr(v) && /^[^\\/:*?"<>|]+(?:\/[^\\/:*?"<>|]+)*$/.test(v) && !v.split('/').some((p) => /^\.{1,2}$/.test(p));
const isDate = (v) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

const TOP = {
  version: [isStr, 'chuỗi phiên bản, ví dụ "1.0.0"', true],
  profile: [(v) => v === 'typescript' || v === 'none', '"typescript" hoặc "none"', true],
  packages: [Array.isArray, 'danh sách package', true],
  mainBranches: [(v) => isStrList(v) && v.length > 0, 'danh sách tên nhánh, ít nhất một', true],
  protectedTests: [isStrList, 'danh sách mẫu đường dẫn'],
  concurrentTests: [isStrList, 'danh sách mẫu đường dẫn'],
  migrations: [Array.isArray, 'danh sách { files, journal }'],
  featureRoots: [isStrList, 'danh sách thư mục'],
  browserRoots: [isStrList, 'danh sách thư mục chỉ chạy trong trình duyệt, ví dụ "src/web"'],
  serverRoots: [isStrList, 'danh sách thư mục chỉ chạy ở máy chủ, ví dụ "src/server"'],
  exampleFeature: [(v) => v === null || isStr(v), 'đường dẫn hoặc null'],
  maxLines: [isObj, '{ limit, exclude }'],
  evidence: [(v) => v === null || isObj(v), '{ dir, command, screens } hoặc null'],
  heavy: [(v) => v === null || isObj(v), '{ paths, permissions, mutation, migrate, personalData } hoặc null'],
  launch: [(v) => v === null || isObj(v), '{ command, tests } hoặc null'],
  secondReview: [(v) => v === null || isObj(v), '{ tool } hoặc null; khai là cho phép check --second-review gửi code sang OpenAI'],
  release: [(v) => v === null || isObj(v), '{ files, backup } hoặc null'],
  exceptions: [Array.isArray, 'danh sách ngoại lệ'],
};
const SECOND_REVIEW = { tool: [(v) => v === 'codex', '"codex"', true] };

const PACKAGE = {
  path: [isStr, 'đường dẫn từ gốc repo, "." là gốc', true],
  tsconfig: [isStr, 'đường dẫn tsconfig tính từ package'],
  types: [isStr, 'lệnh'], lint: [isStr, 'lệnh'], format: [isStr, 'lệnh kiểm định dạng, không tự sửa tệp'],
  test: [isStr, 'lệnh'], testFast: [isStr, 'lệnh'], build: [isStr, 'lệnh'],
};
// Profile typescript bắt buộc đủ các lệnh này; thiếu là đỏ chứ không bỏ qua.
const REQUIRED_TS_COMMANDS = ['types', 'lint', 'test', 'testFast', 'build'];

const MIGRATION = {
  files: [isStr, 'mẫu tệp SQL, ví dụ "drizzle/*.sql"', true],
  journal: [isStr, 'tệp mục lục chỉ được thêm, ví dụ "drizzle/meta/_journal.json"'],
};
const MAX_LINES = {
  limit: [(v) => Number.isInteger(v) && v > 0, 'số nguyên dương', true],
  exclude: [isStrList, 'danh sách mẫu đường dẫn'],
};
const EVIDENCE = {
  dir: [isInside, 'thư mục trong repo, dùng "/", không có "/" ở cuối, ví dụ "bang-chung"'],
  command: [isStr, 'lệnh chạy mọi kịch bản, ví dụ "pnpm exec playwright test"', true],
  screens: [(v) => isStrList(v) && v.length > 0 && new Set(v).size === v.length && v.every((s) => /^[a-z0-9-]+$/.test(s)), 'danh sách tên cỡ màn hình không trùng, chữ thường không dấu, ví dụ ["may-tinh", "dien-thoai"]', true],
};
const LAUNCH_TESTS = ['loi-kin', 'dau-vao-lon', 'goi-don-dap', 'phien-het-han', 'tieu-de-bao-mat'];
const LAUNCH = {
  command: [(v) => isStr(v) && v.includes('{out}'), 'lệnh chạy test và ghi báo cáo JUnit vào {out}, ví dụ "pnpm exec vitest run --reporter=junit --outputFile={out}"', true],
  tests: [(v) => isObj(v) && Object.entries(v).every(([k, name]) => LAUNCH_TESTS.includes(k) && isStr(name)), `{ mã mục: tên đầy đủ của test }, mã là một trong: ${LAUNCH_TESTS.join(', ')}`],
};
const orNull = (ok) => (v) => v === null || ok(v);
const HEAVY = {
  paths: [(v) => isStrList(v) && v.length > 0, 'danh sách mẫu đường dẫn của code về tiền, quyền, dữ liệu khách, ít nhất một, ví dụ ["src/features/*/data/**"]', true],
  permissions: [orNull(isObj), '{ table, setup, command } hoặc null'],
  mutation: [orNull(isObj), '{ command, errorClasses } hoặc null'],
  migrate: [orNull(isObj), '{ apply, seed, pgTest, released } hoặc null'],
  personalData: [orNull(isInside), 'đường dẫn trong repo tới bảng dữ liệu cá nhân, hoặc null'],
};
const HEAVY_PARTS = {
  permissions: {
    table: [isInside, 'đường dẫn trong repo tới bảng "ai thấy gì", ví dụ "quyen/bang.md"', true],
    setup: [isInside, 'đường dẫn trong repo tới tệp dựng dữ liệu giả, ví dụ "quyen/dung.ts"', true],
    command: [isStr, 'lệnh chạy được tệp của repo, ví dụ "node"', true],
  },
  mutation: {
    command: [isStr, 'lệnh làm sai code rồi chạy test, ví dụ "pnpm exec stryker run"', true],
    errorClasses: [(v) => isStrList(v) && v.every((s) => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(s)), 'danh sách tên lớp lỗi, ví dụ ["AppError"]'],
  },
  migrate: {
    apply: [isStr, 'lệnh nâng cấp cơ sở dữ liệu ở DATABASE_URL_TEST', true],
    seed: [isStr, 'lệnh ghi dữ liệu giả vào DATABASE_URL_TEST', true],
    pgTest: [isStr, 'lệnh chỉ chạy các test Postgres', true],
    released: [isStr, 'mẫu tên thẻ phát hành, ví dụ "v*"', true],
  },
};

function checkHeavy(raw, errors) {
  const at = `${CONFIG_FILE}.heavy`;
  checkShape(raw.heavy, HEAVY, at, errors);
  for (const [part, shape] of Object.entries(HEAVY_PARTS)) if (isObj(raw.heavy[part])) checkShape(raw.heavy[part], shape, `${at}.${part}`, errors);
  if (raw.heavy.migrate && !raw.migrations?.length) errors.push(`${at}.migrate: cần khai cả ${CONFIG_FILE}.migrations, nếu không thì không biết tệp nào là migration`);
}

function fillHeavy(heavy) {
  if (!heavy) return null;
  const mutation = heavy.mutation ? { errorClasses: [], ...heavy.mutation } : null;
  return { permissions: null, migrate: null, personalData: null, ...heavy, mutation };
}

const isPositive = (v) => Number.isInteger(v) && v > 0;
const RELEASE = {
  files: [(v) => Array.isArray(v) && v.every(isInside) && new Set(v).size === v.length, 'danh sách thư mục tệp người dùng tải lên, không trùng, viết như "du-lieu/tep-tai-len"'],
  backup: [orNull(isObj), '{ maxAgeHours, drillDays, maxDownHours, keep } hoặc null'],
};
const BACKUP = {
  maxAgeHours: [isPositive, 'số giờ, nguyên dương'], drillDays: [isPositive, 'số ngày, nguyên dương'], maxDownHours: [isPositive, 'số giờ, nguyên dương'],
  keep: [isObj, '{ daily, weekly, monthly }'],
};
const KEEP = { daily: [isPositive, 'số bản, nguyên dương'], weekly: [isPositive, 'số bản, nguyên dương'], monthly: [isPositive, 'số bản, nguyên dương'] };
/** 30 bản ngày: mất dữ liệu kiểu nào, kể cả mất dần mà không thành báo động, cũng còn gần 30 ngày để thấy và lấy lại. */
export const DEFAULT_BACKUP = { maxAgeHours: 26, drillDays: 35, maxDownHours: 4, keep: { daily: 30, weekly: 4, monthly: 6 } };

function checkRelease({ release }, errors) {
  const at = `${CONFIG_FILE}.release`;
  checkShape(release, RELEASE, at, errors);
  if (isObj(release.backup)) checkShape(release.backup, BACKUP, `${at}.backup`, errors);
  if (isObj(release.backup?.keep)) checkShape(release.backup.keep, KEEP, `${at}.backup.keep`, errors);
}

function fillRelease(release) {
  if (!release) return null;
  const { backup = null } = release;
  return { files: [], ...release, backup: backup && { ...DEFAULT_BACKUP, ...backup, keep: { ...DEFAULT_BACKUP.keep, ...backup.keep } } };
}

// Ngoại lệ miễn theo tệp, quá rộng cho các phép kiểm này: một dòng sẽ miễn luôn mọi ví dụ, mọi ô của bảng quyền,
// hay mọi chỗ test không giữ được trong tệp.
const NO_EXCEPTIONS = ['evidence', 'permissions', 'mutation', 'review', 'second-review'];
const WITH_EXCEPTIONS = EXPECTED_RULES.filter((id) => !NO_EXCEPTIONS.includes(id));
const EXCEPTION = {
  rule: [(v) => WITH_EXCEPTIONS.includes(v), `một trong: ${WITH_EXCEPTIONS.join(', ')}`, true],
  file: [isStr, 'đường dẫn hoặc mẫu', true],
  reason: [isStr, 'lý do', true],
  expires: [isDate, 'ngày YYYY-MM-DD, tính theo UTC', true],
  approvedBy: [isStr, 'người duyệt', true],
  maxDrop: [(v) => Number.isInteger(v) && v > 0, 'số test tối đa được bớt, chỉ dùng cho luật tests-kept'],
  sha256: [(v) => isStr(v) && /^[0-9a-f]{64}$/.test(v), 'mã băm 64 chữ số của tệp được duyệt, check in ra ở dòng Cách sửa'],
};

const BY_CONTENT = ['migration-safety', 'migration-rollback'];
/** Duyệt một migration là duyệt đúng nội dung đã xem: thiếu mã băm thì lệnh viết thêm sau đó cũng được miễn. */
function checkException(e, at, errors) {
  if (!isObj(e)) return;
  const needed = BY_CONTENT.includes(e.rule);
  if (needed && e.sha256 === undefined) errors.push(`${at}.sha256: thiếu, luật ${e.rule} chỉ nhận lời duyệt kèm mã băm`);
  if (!needed && e.sha256 !== undefined) errors.push(`${at}.sha256: chỉ dùng cho các luật ${BY_CONTENT.join(', ')}`);
}

function checkShape(value, shape, at, errors) {
  if (!isObj(value)) { errors.push(`${at}: phải là một đối tượng`); return; }
  for (const key of Object.keys(value)) {
    if (!(key in shape)) errors.push(`${at}.${key}: trường lạ, có thể gõ nhầm`);
  }
  for (const [key, [ok, want, required]] of Object.entries(shape)) {
    if (value[key] === undefined) { if (required) errors.push(`${at}.${key}: thiếu, cần ${want}`); } else if (!ok(value[key])) errors.push(`${at}.${key}: phải là ${want}`);
  }
}

/** Trả { config, errors }. config đã điền mặc định; errors rỗng mới được dùng. */
export function parseConfig(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return { config: null, errors: [`${CONFIG_FILE}: không phải JSON hợp lệ (${e.message})`] }; }
  const errors = [];
  checkShape(raw, TOP, CONFIG_FILE, errors);
  if (!isObj(raw)) return { config: null, errors };
  const each = (key, shape) => {
    if (Array.isArray(raw[key])) raw[key].forEach((v, i) => checkShape(v, shape, `${CONFIG_FILE}.${key}[${i}]`, errors));
  };
  each('packages', PACKAGE);
  each('migrations', MIGRATION);
  each('exceptions', EXCEPTION);
  if (Array.isArray(raw.exceptions)) raw.exceptions.forEach((e, i) => checkException(e, `${CONFIG_FILE}.exceptions[${i}]`, errors));
  if (isObj(raw.maxLines)) checkShape(raw.maxLines, MAX_LINES, `${CONFIG_FILE}.maxLines`, errors);
  if (isObj(raw.evidence)) checkShape(raw.evidence, EVIDENCE, `${CONFIG_FILE}.evidence`, errors);
  if (isObj(raw.launch)) checkShape(raw.launch, LAUNCH, `${CONFIG_FILE}.launch`, errors);
  if (isObj(raw.secondReview)) checkShape(raw.secondReview, SECOND_REVIEW, `${CONFIG_FILE}.secondReview`, errors);
  if (isObj(raw.heavy)) checkHeavy(raw, errors);
  if (isObj(raw.release)) checkRelease(raw, errors);
  if (raw.profile === 'typescript' && Array.isArray(raw.packages)) {
    if (!raw.packages.length) errors.push(`${CONFIG_FILE}.packages: profile typescript cần ít nhất một package`);
    raw.packages.forEach((p, i) => {
      for (const c of REQUIRED_TS_COMMANDS) if (isObj(p) && p[c] === undefined) errors.push(`${CONFIG_FILE}.packages[${i}].${c}: thiếu lệnh`);
    });
  }
  if (errors.length) return { config: null, errors };
  const evidence = raw.evidence ? { dir: EVIDENCE_DIR, ...raw.evidence } : null;
  const launch = raw.launch ? { tests: {}, ...raw.launch } : null;
  return { config: { ...DEFAULTS, ...raw, evidence, launch, heavy: fillHeavy(raw.heavy), release: fillRelease(raw.release), maxLines: { ...DEFAULT_MAX_LINES, ...raw.maxLines } }, errors };
}
