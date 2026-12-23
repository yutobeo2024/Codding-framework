// Môi trường cho mọi lệnh của repo do bộ khung chạy: không lệnh nào thấy địa chỉ cơ sở dữ liệu ghi trong tệp .env.
// Đặt đè chứ không gỡ: biến trống thì thư viện nạp .env điền ngay địa chỉ thật vào. Biến đã có giá trị thì
// process.loadEnvFile và dotenv đều để yên; app nạp với override: true thì vẫn lọt.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

const NAME = 'bo_khung_chan_dia_chi_that';
/** Địa chỉ hợp lệ mà không nối được: không có gì nghe ở cổng 1. Tên cơ sở dữ liệu nói luôn ai đã đặt nó. */
export const blockedUrl = (scheme = 'postgres') => `${scheme}://bo_khung@127.0.0.1:1/${NAME}`;
const BLOCKED_HOST = 'bo-khung-chan-dia-chi-that.invalid';

const GIT = /^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX)$/i;
const ENV_FILE = /(?:^|\.)env(?:\.|$)/i;
const SAMPLE_FILE = /\.(?:example|sample|template|dist|mau)$/i;
const DATABASE = /^\s*(postgres|postgresql|cockroachdb|mysql|mariadb|mongodb|sqlserver|mssql|libsql)(?:\+srv)?:\/\//i;

/** Biến nào trong tệp .env của các thư mục này là địa chỉ cơ sở dữ liệu: [[tên, kiểu]]. Giá trị không ra khỏi hàm này. */
function databaseNames(dirs) {
  const found = new Map();
  for (const dir of new Set(dirs)) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
    for (const f of names.filter((d) => !d.isDirectory() && ENV_FILE.test(d.name) && !SAMPLE_FILE.test(d.name))) {
      let values;
      try { values = parseEnv(fs.readFileSync(path.join(dir, f.name), 'utf8')); } catch { continue; } // không đọc được thì lệnh của repo cũng không
      for (const [name, value] of Object.entries(values)) {
        const scheme = DATABASE.exec(value)?.[1].toLowerCase();
        // Tên có chữ TEST là cơ sở dữ liệu dành cho test, như DATABASE_URL_TEST.
        if (scheme && !/TEST/i.test(name)) found.set(name, scheme);
      }
    }
  }
  return [...found];
}

/**
 * dirs: gốc repo và thư mục mà lệnh chạy. database: địa chỉ thử mà DATABASE_URL phải trỏ tới; không có thì là địa chỉ
 * không nối được. test: 'keep' giữ DATABASE_URL_TEST của người gọi, 'hide' che nó, hoặc một địa chỉ.
 */
export function repoEnv(dirs, { database = null, test = 'keep' } = {}) {
  const own = new Set(['DATABASE_URL', 'PGHOST', ...(test === 'keep' ? [] : ['DATABASE_URL_TEST'])]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !GIT.test(k) && !own.has(k.toUpperCase())));
  for (const [name, scheme] of databaseNames(dirs)) env[name] = database && /^(postgres|cockroach)/.test(scheme) ? database : blockedUrl(scheme);
  env.DATABASE_URL = database ?? blockedUrl();
  // Lời gọi không kèm địa chỉ thì thư viện nối theo PGHOST, mà .env cũng hay ghi biến này. Địa chỉ có tên máy thì thắng nó.
  env.PGHOST = BLOCKED_HOST;
  // Che bằng chuỗi rỗng: test chờ Postgres vẫn tự bỏ qua, mà .env không điền vào được.
  if (test !== 'keep') env.DATABASE_URL_TEST = test === 'hide' ? '' : test;
  return env;
}

/** Lời giải thích khi lệnh hỏng vì gặp đúng địa chỉ chặn; không phải thì chuỗi rỗng. */
export const blockedHint = (output) => (output.includes(NAME) || output.includes(BLOCKED_HOST) || /127\.0\.0\.1:1(?!\d)/.test(output)
  ? ' Lệnh đang nối tới địa chỉ chặn: bộ khung không cho lệnh nào thấy cơ sở dữ liệu trong .env. Test cần cơ sở dữ liệu thì đọc DATABASE_URL_TEST.'
  : '');
