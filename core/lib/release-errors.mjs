// Dịch lời lỗi của docker, restic và công cụ Postgres. Lời gốc có thể chứa dữ liệu dòng ("Key (ten)=(…)"), địa chỉ kèm
// mật khẩu hay khóa, nên không bao giờ in lại: chỉ nhận ra lỗi đã biết, còn lại nêu tên công cụ và mã thoát.

/** Lỗi đã đủ rõ cho người đọc, không kèm bí mật hay dữ liệu khách. Lỗi khác kiểu này thì release.mjs chỉ in loại lỗi. */
export class ReleaseError extends Error {}

const NAME = '"([\\w$.-]{1,63})"'; // chỉ tên bảng, vai trò, phần mở rộng viết thường gặp mới được nêu lại
const KNOWN = [
  [/Cannot connect to the Docker daemon|error during connect|docker daemon is not running|dockerDesktopLinuxEngine/i, () => 'Docker chưa chạy'],
  [/Unable to find image[\s\S]*(?:no such host|timeout|denied|not found|EOF)/i, () => 'không tải được ảnh Docker đã ghim'],
  [/no space left on device/i, () => 'hết chỗ trên ổ đĩa'],
  [/wrong password or no key found/i, () => 'khóa trong passwordFile không mở được kho này'],
  [/unable to create lock|repository is already locked/i, () => 'kho đang bị khóa bởi việc khác, chờ 10 phút chưa xong'],
  [/\b403\b/, () => 'kho từ chối thao tác này (403)'],
  [/\b401\b/, () => 'kho từ chối đăng nhập (401), xem lại repositoryUrlFile'],
  [/Is there a repository at the following location|repository does not exist|unable to open config file/i, () => 'chỗ này chưa có kho; chủ dự án chạy "restic init" một lần ở phía kho'],
  [/password authentication failed|no password supplied|no pg_hba\.conf entry/i, () => 'sai tên đăng nhập hay mật khẩu cơ sở dữ liệu, hoặc máy chủ không cho nối từ đây'],
  [/connection refused|no such host|could not translate host name|i\/o timeout|network is unreachable|could not connect to server|Connection timed out/i, () => 'không nối được tới máy chủ'],
  [new RegExp(`role ${NAME} does not exist`), (m) => `thiếu vai trò "${m[1]}"`],
  [new RegExp(`role ${NAME} already exists`), (m) => `vai trò "${m[1]}" đã có`],
  [new RegExp(`database ${NAME} already exists`), (m) => `cơ sở dữ liệu "${m[1]}" đã có`],
  [new RegExp(`extension ${NAME} is not available|could not open extension control file[^\\n]*/([\\w-]+)\\.control`), (m) => `ảnh Postgres không có phần mở rộng "${m[1] ?? m[2]}"; khai postgresImage trong tệp máy`],
  [/is being accessed by other users/, () => 'cơ sở dữ liệu còn đang có người nối vào'],
  [/server version mismatch/, () => 'công cụ Postgres cũ hơn máy chủ'],
  // --lock-wait-timeout của pg_dump thực ra đặt statement_timeout.
  [/canceling statement due to (?:lock|statement) timeout/, () => 'chờ khóa bảng quá lâu, có thể đang nâng cấp cơ sở dữ liệu'],
  [/permission denied|must be (?:superuser|owner|member|able)/i, () => 'tài khoản không đủ quyền'],
];

/** tool: tên công cụ. result: { code, stderr, missing, timedOut }. */
export function explain(tool, { code = null, stderr = '', missing = false, timedOut = false }) {
  if (missing) return 'máy này chưa có Docker';
  for (const [pattern, say] of KNOWN) {
    const m = pattern.exec(stderr);
    if (m) return `${tool}: ${say(m)}`;
  }
  if (timedOut) return `${tool}: quá giờ, đã dừng`;
  return `${tool}: hỏng, mã thoát ${code}. Lời gốc không in ra vì có thể chứa dữ liệu khách hoặc mật khẩu`;
}

const PG_CODES = {
  ECONNREFUSED: 'không nối được tới cơ sở dữ liệu', ENOTFOUND: 'không tìm thấy máy chủ cơ sở dữ liệu', ETIMEDOUT: 'không nối được tới cơ sở dữ liệu', ECONNRESET: 'mất kết nối tới cơ sở dữ liệu',
  '28P01': 'sai tên đăng nhập hay mật khẩu cơ sở dữ liệu', 28000: 'cơ sở dữ liệu không cho tài khoản này nối', '3D000': 'không có cơ sở dữ liệu tên đó', 42501: 'tài khoản không đủ quyền đọc mọi bảng',
  '55P03': 'chờ khóa bảng quá lâu, có thể đang nâng cấp cơ sở dữ liệu', 53300: 'cơ sở dữ liệu đã hết chỗ kết nối',
};
/** Lỗi do thư viện pg ném ra: chỉ dùng mã, vì message và detail có thể kèm dữ liệu. */
export const explainPg = (e) => PG_CODES[e?.code] ?? `cơ sở dữ liệu báo lỗi mã ${/^\w{1,20}$/.test(e?.code ?? '') ? e.code : 'không rõ'}`;
