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
  exceptions: [Array.isArray, 'danh sách ngoại lệ'],
};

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
  dir: [(v) => isStr(v) && /^[^\\/:*?"<>|]+(?:\/[^\\/:*?"<>|]+)*$/.test(v) && !v.split('/').some((p) => /^\.{1,2}$/.test(p)), 'thư mục trong repo, dùng "/", không có "/" ở cuối, ví dụ "bang-chung"'],
  command: [isStr, 'lệnh chạy mọi kịch bản, ví dụ "pnpm exec playwright test"', true],
  screens: [(v) => isStrList(v) && v.length > 0 && new Set(v).size === v.length && v.every((s) => /^[a-z0-9-]+$/.test(s)), 'danh sách tên cỡ màn hình không trùng, chữ thường không dấu, ví dụ ["may-tinh", "dien-thoai"]', true],
};
// Ngoại lệ miễn theo tệp, quá rộng cho phép kiểm bằng chứng: một dòng sẽ miễn luôn cả "Phải thấy" bị thiếu.
const WITH_EXCEPTIONS = EXPECTED_RULES.filter((id) => id !== 'evidence');
const EXCEPTION = {
  rule: [(v) => WITH_EXCEPTIONS.includes(v), `một trong: ${WITH_EXCEPTIONS.join(', ')}`, true],
  file: [isStr, 'đường dẫn hoặc mẫu', true],
  reason: [isStr, 'lý do', true],
  expires: [isDate, 'ngày YYYY-MM-DD, tính theo UTC', true],
  approvedBy: [isStr, 'người duyệt', true],
  maxDrop: [(v) => Number.isInteger(v) && v > 0, 'số test tối đa được bớt, chỉ dùng cho luật tests-kept'],
};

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
  if (isObj(raw.maxLines)) checkShape(raw.maxLines, MAX_LINES, `${CONFIG_FILE}.maxLines`, errors);
  if (isObj(raw.evidence)) checkShape(raw.evidence, EVIDENCE, `${CONFIG_FILE}.evidence`, errors);
  if (raw.profile === 'typescript' && Array.isArray(raw.packages)) {
    if (!raw.packages.length) errors.push(`${CONFIG_FILE}.packages: profile typescript cần ít nhất một package`);
    raw.packages.forEach((p, i) => {
      for (const c of REQUIRED_TS_COMMANDS) if (isObj(p) && p[c] === undefined) errors.push(`${CONFIG_FILE}.packages[${i}].${c}: thiếu lệnh`);
    });
  }
  if (errors.length) return { config: null, errors };
  const evidence = raw.evidence ? { dir: EVIDENCE_DIR, ...raw.evidence } : null;
  return { config: { ...DEFAULTS, ...raw, evidence, maxLines: { ...DEFAULT_MAX_LINES, ...raw.maxLines } }, errors };
}
