// Việc backup: giữ các bảng, đếm và pg_dump trong cùng ảnh chụp, ghi ra tệp, kiểm, gửi bản dữ liệu, rồi mới gửi bản phiếu.
// Hỏng ở bất kỳ bước nào thì kho không có phiếu, và bản không phiếu là bản hỏng.
import fs from 'node:fs';
import path from 'node:path';

import { countAll, LOCKABLE, lockSql, readDatabase, SESSION } from './release-count.mjs';
import { mount, mustDocker, postgresImage, serviceFile, toolBox } from './release-docker.mjs';
import { explainPg, ReleaseError } from './release-errors.mjs';
import { checkFolders, diskPercent, freeBytes } from './release-files.mjs';
import { pairUp, TAGS } from './release-judge.mjs';
import { INSIDE, openStore } from './release-store.mjs';

/** Số tệp bộ khung tự thêm cạnh files/: app.dump, roles.sql, harness.json, may-chu.json. */
const OWN_FILES = 4;
/**
 * [tạm] Mỗi lần chờ khóa phải ngắn hơn 1 giây: chờ tới 1 giây thì Postgres mới soát khóa vòng (deadlock_timeout) rồi hủy bên
 * vừa soát, có thể là bên nâng cấp. Sao lưu luôn nhả trước lúc đó. Cả thảy khoảng 2 phút.
 */
const LOCK = { tries: 20, waitMs: 800, pauseMs: 5000 };
/** Hết giờ chờ khóa, khóa vòng, bảng hay schema vừa bị xóa: đang nâng cấp, thử lại được. */
const UPGRADING = ['55P03', '40P01', '42P01', '3F000'];

const query = async (client, sql) => { try { return (await client.query(sql)).rows; } catch (e) { throw new ReleaseError(explainPg(e)); } };
const only = (rows) => Object.values(rows[0])[0];

async function connect(pg, address) {
  const client = new pg.Client({ connectionString: address });
  client.on('error', () => {}); // bị ngắt giữa chừng thì câu lệnh đang chạy đã báo lỗi
  try { await client.connect(); } catch (e) { throw new ReleaseError(explainPg(e)); }
  for (const sql of SESSION) await query(client, sql);
  return client;
}

/**
 * Mở giao dịch trên client, khóa mọi bảng rồi mới chụp. Trả mã ảnh chụp. Chụp trước thì hỏng: bảng bị viết lại (đổi kiểu cột,
 * truncate) sau lúc chụp sẽ hiện ra rỗng trong ảnh chụp đó, Postgres không giữ dòng cũ cho nó. lister: kết nối khác để liệt
 * kê bảng, vì câu select đầu tiên trong giao dịch chính đã là chụp.
 */
async function holdTables(client, lister, { tries, waitMs, pauseMs, onLocked = null }) {
  for (let n = 1; ; n++) {
    const tables = only(await query(lister, LOCKABLE));
    try {
      await client.query('begin isolation level repeatable read read only');
      await client.query(`set local lock_timeout to ${waitMs}`);
      if (JSON.parse(tables).length) await client.query(lockSql(JSON.parse(tables)));
      onLocked?.();
      const snapshot = only((await client.query('select pg_export_snapshot()')).rows);
      // Bảng tạo xen giữa hai câu trên thì có trong ảnh chụp mà chưa bị khóa.
      if (only((await client.query(LOCKABLE)).rows) === tables) return snapshot;
    } catch (e) { if (!UPGRADING.includes(e?.code)) throw new ReleaseError(explainPg(e)); }
    await query(client, 'rollback');
    if (n >= tries) throw new ReleaseError(`không giữ được các bảng sau ${tries} lần thử, có thể đang nâng cấp cơ sở dữ liệu; chạy lại sau`);
    await new Promise((ok) => { setTimeout(ok, pauseMs); });
  }
}

/** Ghi app.dump và roles.sql vào folder bằng công cụ cùng số bản với máy nguồn. */
async function dumpTo(folder, { image, service, secrets, snapshot, onDumped }) {
  const file = path.join(secrets, 'dich-vu');
  fs.writeFileSync(file, service.text, { mode: 0o600 });
  const args = [...service.args, ...mount(file, '/bi-mat/dich-vu'), '-e', 'PGSERVICEFILE=/bi-mat/dich-vu', ...mount(folder, '/ra', { write: true })];
  const inBox = await toolBox(image, args);
  const run = (command) => mustDocker(command[0], inBox(command));
  // Bảng đã khóa sẵn; còn phải chờ là có nâng cấp đang xếp hàng sau khóa đó, nên bỏ sớm cho nó đi trước.
  await run(['pg_dump', '-Fc', `--snapshot=${snapshot}`, '--lock-wait-timeout=10s', '-f', '/ra/app.dump', '-d', 'service=harness']);
  await run(['pg_dumpall', '--roles-only', '--no-role-passwords', '--no-comments', '-f', '/ra/roles.sql', '-d', 'service=harness']);
  await onDumped?.(folder);
  await run(['pg_restore', '--list', '-f', '/dev/null', '/ra/app.dump']);
}

/** Phiếu đọc được mới nhất; null là chưa có. Phiếu hỏng thì bỏ qua: prune sẽ báo nó, còn sao lưu vẫn phải chạy. */
async function lastTicket(store, project) {
  for (const pair of pairUp(await store.snapshots(), project).valid.slice(0, 3)) {
    try { return await store.readTicket(pair); } catch (e) { if (!(e instanceof ReleaseError)) throw e; }
  }
  return null;
}

/** Trả { thư mục: { count, bytes } }. Thiếu tệp của khách thì ném lỗi, trước khi đụng tới cơ sở dữ liệu. */
async function countFolders(store, files, last) {
  const dirs = {};
  for (const f of files) {
    const { links, count, bytes } = await store.scan(f);
    if (links) throw new ReleaseError(`thư mục tệp ${f} có ${links} liên kết (symlink); nội dung chúng trỏ tới sẽ không được sao lưu nên chưa gửi gì. Thay bằng tệp thật, hoặc khai thư mục thật trong release.files`);
    if (!count && last?.files.dirs[f]?.count) {
      throw new ReleaseError(`thư mục tệp ${f} không còn tệp nào, lần trước có ${last.files.dirs[f].count}; có thể ổ đĩa chưa được gắn nên chưa gửi gì. Nếu chủ dự án cố ý bỏ hết thì bỏ ${f} khỏi release.files`);
    }
    dirs[f] = { count, bytes };
  }
  return dirs;
}

/**
 * pg: thư viện của repo. temp: { secrets, folder(tên) } do người gọi dọn. Các tham số sau now chỉ để test: free(thư mục) → số
 * byte trống; lock.onLocked, onCounted, onDumped chen vào sau lúc khóa, sau lúc đếm, sau lúc chép.
 */
export async function backup({ root, config, machine, pg, temp, now = () => new Date(), lock = LOCK, free = freeBytes, onCounted = null, onDumped = null }) {
  const { files } = config.release;
  checkFolders(files, machine.filesRoot);
  const address = fs.readFileSync(machine.databaseUrlFile, 'utf8').trim();
  const service = serviceFile(address);
  const folder = temp.folder('gui');
  for (const f of ['', ...files]) fs.mkdirSync(path.join(folder, 'files', f), { recursive: true }); // chỗ để gắn từng thư mục tệp vào
  const store = await openStore(machine, temp.secrets, { args: [...mount(folder, INSIDE), ...files.flatMap((f) => mount(path.join(machine.filesRoot, f), `${INSIDE}/files/${f}`))] });
  // Hỏi kho trước: kho không trả lời thì biết ngay, trước khi bắt máy chủ đếm và chép.
  const dirs = await countFolders(store, files, await lastTicket(store, machine.project));

  const clients = [];
  let counts;
  let database;
  let postgres;
  try {
    for (let i = 0; i < 2; i++) clients.push(await connect(pg, address));
    const [client, lister] = clients;
    postgres = Math.floor(Number(only(await query(client, 'show server_version_num'))) / 10000);
    const image = postgresImage(postgres, machine.postgresImage);
    const snapshot = await holdTables(client, lister, lock);
    const ask = async (list) => { const out = []; for (const sql of list) out.push(JSON.parse(only(await query(client, sql)))); return out; };
    database = await readDatabase(ask);
    // Hết chỗ giữa chừng thì có thể làm đứng luôn cơ sở dữ liệu cùng ổ đĩa, nên đòi đủ chỗ cho cả bản chưa nén.
    if (free(folder) < BigInt(database.bytes)) throw new ReleaseError('ổ đĩa chứa workDir không đủ chỗ cho bản tạm; dọn bớt hoặc trỏ workDir sang ổ khác');
    counts = await countAll(ask);
    if (!Object.keys(counts.tables).length) throw new ReleaseError('cơ sở dữ liệu không có bảng nào nên chưa gửi gì; có thể databaseUrlFile trỏ nhầm chỗ');
    await onCounted?.();
    await dumpTo(folder, { image, service, secrets: temp.secrets, snapshot, onDumped });
    await query(client, 'commit');
  } finally { for (const c of clients) await c.end().catch(() => {}); }

  fs.copyFileSync(path.join(root, 'harness.json'), path.join(folder, 'harness.json'));
  fs.copyFileSync(machine.file, path.join(folder, 'may-chu.json')); // chỉ có đường dẫn tới tệp bí mật
  const sent = await store.sendFolder();
  const count = sent.files - OWN_FILES;
  const ticket = {
    version: 1, project: machine.project, backup: sent.id, at: now().toISOString(), postgres, database, ...counts,
    files: { count, dirs }, diskPercent: Math.max(...[machine.workDir, machine.filesRoot].map(diskPercent)),
  };
  await store.sendJson([TAGS.ticket, TAGS.of(sent.id)], 'phieu.json', ticket);
  const rows = Object.values(counts.tables).reduce((n, t) => n + Number(t.rows), 0);
  const empty = files.filter((f) => !dirs[f].count);
  return { id: sent.id, text: [
    `Đã sao lưu, bản ${sent.id.slice(0, 8)}: ${Object.keys(counts.tables).length} bảng, ${rows} dòng, ${count} tệp.`,
    ...(empty.length ? [`Nhắc: thư mục tệp ${empty.join(', ')} chưa có tệp nào. Nếu app đã có tệp tải lên thì đang khai nhầm chỗ.`] : []),
    ...(counts.largeObjects ? [`Nhắc: có ${counts.largeObjects} large object. Chúng nằm trong bản sao lưu nhưng khôi phục thử chỉ so số lượng, không so nội dung.`] : []),
    ...(service.dropped.length ? [`Nhắc: công cụ sao lưu không dùng các tham số này trong địa chỉ cơ sở dữ liệu: ${service.dropped.join(', ')}.`] : []),
  ].join('\n') };
}
