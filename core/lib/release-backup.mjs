// Việc backup: đếm và pg_dump trong cùng ảnh chụp, ghi ra tệp, kiểm, gửi bản dữ liệu, rồi mới gửi bản phiếu.
// Hỏng ở bất kỳ bước nào thì kho không có phiếu, và bản không phiếu là bản hỏng.
import fs from 'node:fs';
import path from 'node:path';

import { countAll, readDatabase, SESSION } from './release-count.mjs';
import { mount, mustDocker, postgresImage, serviceFile, toolBox } from './release-docker.mjs';
import { explainPg, ReleaseError } from './release-errors.mjs';
import { TAGS } from './release-judge.mjs';
import { INSIDE, openStore } from './release-store.mjs';

/** Số tệp bộ khung tự thêm cạnh files/: app.dump, roles.sql, harness.json, may-chu.json. */
const OWN_FILES = 4;

/** Phần trăm đã dùng của ổ đĩa chứa thư mục này. */
function diskPercent(dir) {
  const { blocks, bfree, bavail } = fs.statfsSync(dir);
  return Math.ceil((100 * (blocks - bfree)) / (blocks - bfree + bavail || 1));
}

const query = async (client, sql) => { try { return (await client.query(sql)).rows; } catch (e) { throw new ReleaseError(explainPg(e)); } };

function checkFolders(files, filesRoot) {
  const lacking = files.filter((f) => !fs.statSync(path.join(filesRoot, f), { throwIfNoEntry: false })?.isDirectory());
  // restic vẫn gửi phần còn lại khi thiếu một thư mục, nên phải chặn trước: thiếu tệp của khách không phải là một bản sao lưu.
  if (lacking.length) throw new ReleaseError(`thiếu thư mục tệp ${lacking.join(', ')} nên chưa gửi gì; sửa release.files hoặc filesRoot`);
}

/** Chờ hết chỗ giữa chừng thì có thể làm đứng luôn cơ sở dữ liệu cùng ổ đĩa, nên đòi đủ chỗ cho cả bản chưa nén. */
function checkRoom(dir, bytes) {
  const { bavail, bsize } = fs.statfsSync(dir);
  if (BigInt(bavail) * BigInt(bsize) < BigInt(bytes)) throw new ReleaseError('ổ đĩa chứa workDir không đủ chỗ cho bản tạm; dọn bớt hoặc trỏ workDir sang ổ khác');
}

/** Ghi app.dump và roles.sql vào folder bằng công cụ cùng số bản với máy nguồn. */
async function dumpTo(folder, { image, service, secrets, snapshot }) {
  const file = path.join(secrets, 'dich-vu');
  fs.writeFileSync(file, service.text, { mode: 0o600 });
  const args = [...service.args, ...mount(file, '/bi-mat/dich-vu'), '-e', 'PGSERVICEFILE=/bi-mat/dich-vu', ...mount(folder, '/ra', { write: true })];
  const inBox = await toolBox(image, args);
  const run = (command) => mustDocker(command[0], inBox(command));
  await run(['pg_dump', '-Fc', `--snapshot=${snapshot}`, '--lock-wait-timeout=60s', '-f', '/ra/app.dump', '-d', 'service=harness']);
  await run(['pg_dumpall', '--roles-only', '--no-role-passwords', '--no-comments', '-f', '/ra/roles.sql', '-d', 'service=harness']);
  await run(['pg_restore', '--list', '-f', '/dev/null', '/ra/app.dump']);
}

/** pg: thư viện của repo. temp: { secrets, folder(tên) } do người gọi dọn. onCounted chỉ để test chen vào giữa lúc đếm và lúc chép. */
export async function backup({ root, config, machine, pg, temp, now = () => new Date(), onCounted = null }) {
  const { files } = config.release;
  checkFolders(files, machine.filesRoot);
  const address = fs.readFileSync(machine.databaseUrlFile, 'utf8').trim();
  const service = serviceFile(address);
  const folder = temp.folder('gui');
  for (const f of ['', ...files]) fs.mkdirSync(path.join(folder, 'files', f), { recursive: true }); // chỗ để gắn từng thư mục tệp vào
  const store = await openStore(machine, temp.secrets, { args: [...mount(folder, INSIDE), ...files.flatMap((f) => mount(path.join(machine.filesRoot, f), `${INSIDE}/files/${f}`))] });
  await store.ping(); // kho không trả lời thì biết ngay, trước khi bắt máy chủ đếm và chép

  const client = new pg.Client({ connectionString: address });
  client.on('error', () => {}); // bị ngắt giữa chừng thì câu lệnh đang chạy đã báo lỗi
  let counts;
  let database;
  let postgres;
  try {
    try { await client.connect(); } catch (e) { throw new ReleaseError(explainPg(e)); }
    postgres = Math.floor(Number((await query(client, 'show server_version_num'))[0].server_version_num) / 10000);
    const image = postgresImage(postgres, machine.postgresImage);
    await query(client, 'begin isolation level repeatable read read only');
    for (const sql of SESSION) await query(client, sql);
    const [{ snapshot }] = await query(client, 'select pg_export_snapshot() snapshot');
    const ask = async (list) => { const out = []; for (const sql of list) out.push(JSON.parse(Object.values((await query(client, sql))[0])[0])); return out; };
    database = await readDatabase(ask);
    checkRoom(folder, database.bytes);
    counts = await countAll(ask);
    await onCounted?.();
    await dumpTo(folder, { image, service, secrets: temp.secrets, snapshot });
    await query(client, 'commit');
  } finally { await client.end().catch(() => {}); }

  fs.copyFileSync(path.join(root, 'harness.json'), path.join(folder, 'harness.json'));
  fs.copyFileSync(machine.file, path.join(folder, 'may-chu.json')); // chỉ có đường dẫn tới tệp bí mật
  const sent = await store.sendFolder();
  const count = sent.files - OWN_FILES;
  const ticket = {
    version: 1, project: machine.project, backup: sent.id, at: now().toISOString(), postgres, database, ...counts,
    files: { dirs: files, count }, diskPercent: Math.max(...[machine.workDir, machine.filesRoot].map(diskPercent)),
  };
  await store.sendJson([TAGS.ticket, TAGS.of(sent.id)], 'phieu.json', ticket);
  const rows = Object.values(counts.tables).reduce((n, t) => n + Number(t.rows), 0);
  return { id: sent.id, text: `Đã sao lưu, bản ${sent.id.slice(0, 8)}: ${Object.keys(counts.tables).length} bảng, ${rows} dòng, ${count} tệp.` };
}
