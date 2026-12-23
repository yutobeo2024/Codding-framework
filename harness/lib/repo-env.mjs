// Môi trường cho mọi lệnh của repo do bộ khung chạy: không lệnh nào thấy địa chỉ cơ sở dữ liệu ghi trong tệp .env.
// Đặt đè chứ không gỡ: biến trống thì thư viện nạp .env điền ngay địa chỉ thật vào. Biến đã có giá trị thì
// process.loadEnvFile và dotenv đều để yên; app nạp với override: true thì vẫn lọt.
// Giá trị thay thế giữ đúng kiểu cơ sở dữ liệu: app dùng SQLite hay MySQL mà nhận postgres:// thì hỏng vì sai kiểu, không phải vì code.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

import { removeTree } from './remove-tree.mjs';

const NAME = 'bo_khung_chan_dia_chi_that';
/** Địa chỉ hợp lệ mà không nối được: không có gì nghe ở cổng 1. Tên cơ sở dữ liệu nói luôn ai đã đặt nó. */
export const blockedUrl = (scheme = 'postgres') => `${scheme}://bo_khung@127.0.0.1:1/${NAME}`;
const BLOCKED_HOST = 'bo-khung-chan-dia-chi-that.invalid';

const MAIN = 'DATABASE_URL';
const GIT = /^GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX)$/i;
const ENV_FILE = /(?:^|\.)env(?:\.|$)/i;
const SAMPLE_FILE = /\.(?:example|sample|template|dist|mau)$/i;
const SERVER = /^\s*(postgres|postgresql|cockroachdb|mysql|mariadb|mongodb|sqlserver|mssql|libsql)(?:\+srv)?:\/\//i;
const ANY_SERVER = /^\s*([a-z][a-z0-9+.-]*):\/\//i;
const MEMORY = /^\s*(?:(?:file|sqlite):(?:\/\/)?\/?)?:memory:|^\s*(?:file|sqlite):.*[?&]mode=memory\b/i;
const DB_FILE = /\.(?:db3?|sqlite3?)(?:\?.*)?\s*$/i;
const DB_NAME = /(?:^|_)(?:DATABASE|DB|SQLITE|LIBSQL|TURSO)(?:_|$)/i;

/** Kiểu tệp SQLite theo cách viết: "file:", "file:///", "sqlite:", "sqlite:///", hay đường dẫn trần (""); không phải thì null. */
function fileStyle(name, value) {
  const [, scheme, slashes] = /^\s*(file|sqlite):(\/*)/i.exec(value) ?? [];
  if (!scheme) return DB_FILE.test(value) && !value.includes('://') ? '' : null;
  // "file:" còn dùng cho tệp bất kỳ, nên phải có đuôi hoặc tên biến nói đây là cơ sở dữ liệu.
  if (scheme.toLowerCase() === 'file' && !DB_FILE.test(value) && !DB_NAME.test(name)) return null;
  return `${scheme.toLowerCase()}:${slashes.length > 1 ? '///' : ''}`;
}

/** Giá trị này trỏ tới đâu: { scheme } là máy chủ, { file } là tệp SQLite, { memory } là trong bộ nhớ; không phải cơ sở dữ liệu thì null. */
function kindOf(name, value) {
  if (MEMORY.test(value)) return { memory: value };
  const file = fileStyle(name, value);
  if (file !== null) return { file };
  // Riêng DATABASE_URL thì giao thức nào cũng là cơ sở dữ liệu, kể cả thứ máy chưa biết tên.
  const scheme = (SERVER.exec(value) ?? (name === MAIN ? ANY_SERVER.exec(value) : null))?.[1].toLowerCase();
  return scheme ? { scheme } : null;
}

/** Biến là địa chỉ cơ sở dữ liệu trong các tệp khớp isWanted: Map tên → kiểu kèm tên tệp. Giá trị thật không ra khỏi đây. */
function databasesIn(dirs, isWanted) {
  const found = new Map();
  for (const dir of new Set(dirs)) {
    const names = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
    for (const f of names.filter((d) => !d.isDirectory() && ENV_FILE.test(d.name) && isWanted(d.name))) {
      let values;
      try { values = parseEnv(fs.readFileSync(path.join(dir, f.name), 'utf8')); } catch { continue; } // không đọc được thì lệnh của repo cũng không
      for (const [name, value] of Object.entries(values)) {
        // Tên có chữ TEST là cơ sở dữ liệu dành cho test, như DATABASE_URL_TEST.
        const kind = /TEST/i.test(name) ? null : kindOf(name, value);
        if (kind) found.set(name, { ...kind, from: `trong ${f.name}` });
      }
    }
  }
  return found;
}

/** Mọi biến phải đặt đè. Biến do môi trường đặt thắng .env, đúng như khi thư viện nạp .env. */
function databases(dirs) {
  const found = databasesIn(dirs, (name) => !SAMPLE_FILE.test(name));
  const outside = process.env[MAIN];
  if (outside) found.set(MAIN, { ...(kindOf(MAIN, outside) ?? { scheme: 'postgres' }), from: 'do môi trường đặt, như CI hay cửa sổ lệnh' });
  return found;
}

let tempDir = null;
let tempCount = 0;
/** Một tệp SQLite chưa có, viết theo đúng kiểu của giá trị cũ. Cả thư mục được dọn khi check thoát. */
function tempFile(style) {
  if (!tempDir) {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-sqlite-'));
    process.once('exit', () => { try { removeTree(tempDir); } catch { /* lệnh của repo còn giữ tệp: chỉ là dữ liệu giả */ } });
  }
  const file = path.join(tempDir, `thu-${++tempCount}.db`);
  return style === 'file:///' ? pathToFileURL(file).href : `${style}${file.replaceAll('\\', '/')}`;
}

function replacement(kind, database) {
  if (kind.memory) return kind.memory;
  if (kind.file !== undefined) return tempFile(kind.file);
  return database && /^(postgres|cockroach)/.test(kind.scheme) ? database : blockedUrl(kind.scheme);
}

/**
 * dirs: gốc repo và thư mục mà lệnh chạy. database: địa chỉ thử mà DATABASE_URL phải trỏ tới; không có thì là địa chỉ
 * không nối được, hoặc tệp tạm với SQLite. test: 'keep' giữ DATABASE_URL_TEST của người gọi, 'hide' che nó, hoặc một địa chỉ.
 */
export function repoEnv(dirs, { database = null, test = 'keep' } = {}) {
  const own = new Set([MAIN, 'PGHOST', ...(test === 'keep' ? [] : ['DATABASE_URL_TEST'])]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !GIT.test(k) && !own.has(k.toUpperCase())));
  const found = databases(dirs);
  for (const [name, kind] of found) if (name !== MAIN) env[name] = replacement(kind, database);
  // Máy CI không có .env thì tệp mẫu cho biết repo dùng kiểu nào.
  const main = found.get(MAIN) ?? databasesIn(dirs, (name) => SAMPLE_FILE.test(name)).get(MAIN) ?? { scheme: 'postgres' };
  env[MAIN] = database ?? replacement(main, null);
  // Lời gọi không kèm địa chỉ thì thư viện nối theo PGHOST, mà .env cũng hay ghi biến này. Địa chỉ có tên máy thì thắng nó.
  env.PGHOST = BLOCKED_HOST;
  // Che bằng chuỗi rỗng: test chờ Postgres vẫn tự bỏ qua, mà .env không điền vào được.
  if (test !== 'keep') env.DATABASE_URL_TEST = test === 'hide' ? '' : test;
  return env;
}

/**
 * Lời giải thích cho một lệnh hỏng: có khi output cho thấy nó gặp địa chỉ chặn, hoặc khi biến nào đó thật sự đã bị đặt đè.
 * dirs như ở repoEnv; không truyền thì chỉ xét output. Chỉ nêu tên biến và nơi đặt, không nêu giá trị.
 */
export function blockedHint(output, dirs = null) {
  const hit = output.includes(NAME) || output.includes(BLOCKED_HOST) || /127\.0\.0\.1:1(?!\d)/.test(output);
  const replaced = dirs ? [...databases(dirs)].filter(([, kind]) => !kind.memory) : [];
  if (!hit && !replaced.length) return '';
  const names = replaced.map(([name, { from }]) => `${name} (${from})`).join(', ');
  const start = hit ? 'Lệnh đang nối tới địa chỉ chặn' : 'Nếu lỗi ở trên là lỗi cơ sở dữ liệu thì có thể không phải do code';
  const why = names ? `bộ khung đã đặt đè ${names}, để không lệnh nào chạm dữ liệu thật` : 'bộ khung không cho lệnh nào thấy cơ sở dữ liệu thật';
  const servers = hit || replaced.some(([, kind]) => kind.scheme) ? ' Test cần cơ sở dữ liệu thì đọc DATABASE_URL_TEST.' : '';
  const files = replaced.some(([, kind]) => kind.file !== undefined) ? ' SQLite thì lệnh nhận một tệp tạm trống: cho lệnh đó tự chạy migration trước khi test.' : '';
  return ` ${start}: ${why}.${servers}${files}`;
}
