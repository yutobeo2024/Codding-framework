// Hai việc restore-drill và restore: cùng một cách dựng lại và đối chiếu, chỉ khác cụm Postgres đích.
import fs from 'node:fs';
import path from 'node:path';

import { compareCounts, countAll, createDatabaseSql, ident, literal, missingRoles, readRoles, SESSION, settingsSql } from './release-count.mjs';
import { box, docker, mount, mustDocker, pipeDocker, postgresImage, serviceFile, toolBox } from './release-docker.mjs';
import { ReleaseError } from './release-errors.mjs';
import { TAGS } from './release-judge.mjs';
import { openStore, pickPair } from './release-store.mjs';

/** [tạm] Trần RAM của Postgres khôi phục thử, và chỗ trống phải có so với cỡ cơ sở dữ liệu. */
const DRILL_MEMORY = '1g';
const DRILL_ROOM = 2;

/** cluster: { command(lệnh) → tham số docker, conn(tên cơ sở dữ liệu) → chuỗi nối }. */
const quoteConn = (v) => `'${v.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const psql = (cluster, database, input) => mustDocker('psql', cluster.command(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', cluster.conn(database)]), { input });
/** Chạy các câu trong một phiên, mỗi câu trả một dòng JSON. */
const asker = (cluster, database) => async (list) => {
  const lines = (await psql(cluster, database, `${[...SESSION, ...list].join(';\n')};\n`)).trim().split('\n');
  if (lines.length !== list.length) throw new ReleaseError('đếm lại bản khôi phục không ra đủ kết quả');
  return lines.map((l) => JSON.parse(l));
};

/** Dựng bản này thành cơ sở dữ liệu name (chưa có) rồi đối chiếu. Trả các chỗ lệch. */
async function rebuild({ cluster, store, pair, ticket, name, admin }) {
  const roles = await store.readText(pair.data.id, 'roles.sql');
  await psql(cluster, admin, missingRoles(roles, await readRoles(asker(cluster, admin))));
  await psql(cluster, admin, `${createDatabaseSql(name, ticket.database)};\n`);
  await pipeDocker(
    { tool: 'restic', args: store.dumpArgs(pair.data.id, 'app.dump') },
    { tool: 'pg_restore', args: cluster.command(['pg_restore', '--exit-on-error', '--no-tablespaces', '-d', cluster.conn(name)]) },
  );
  const settings = settingsSql(name, ticket.database); // sau cùng: có thiết lập làm chính việc khôi phục không ghi được
  if (settings.length) await psql(cluster, admin, `${settings.join(';\n')};\n`);
  return compareCounts(ticket, await countAll(asker(cluster, name)));
}

async function blankCluster(image) {
  // Không mạng nên không cần mật khẩu, và bản sao dữ liệu khách không có đường ra ngoài.
  const command = await box(image, { args: ['--network', 'none', '--memory', DRILL_MEMORY, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust'] });
  const cluster = { command, conn: (db) => `host=127.0.0.1 user=postgres dbname=${quoteConn(db)}` };
  // Lúc khởi tạo, ảnh này bật một máy chủ tạm chỉ nghe ở socket; hỏi qua 127.0.0.1 thì chỉ máy chủ thật mới trả lời.
  for (const end = Date.now() + 60_000; ;) {
    if ((await docker(cluster.command(['psql', '-XqAt', '-d', cluster.conn('postgres'), '-c', 'select 1']))).code === 0) return cluster;
    if (Date.now() > end) throw new ReleaseError('Postgres dùng để khôi phục thử không khởi động được trong 60 giây');
    await new Promise((ok) => { setTimeout(ok, 300); });
  }
}

async function checkRoom(cluster, bytes) {
  const line = (await mustDocker('docker', cluster.command(['df', '-Pk', '/var/lib/postgresql/data']))).trim().split('\n').at(-1).split(/\s+/);
  if (Number(line[3]) * 1024 < Number(bytes) * DRILL_ROOM) throw new ReleaseError(`không đủ chỗ trống để khôi phục thử, cần ${DRILL_ROOM} lần cỡ cơ sở dữ liệu`);
}

/** Trả { ok, text }. Bản sao lưu không dựng lại được thì kết quả "không đạt" cũng vào kho; máy này thiếu điều kiện thì chỉ ném lỗi. */
export async function restoreDrill({ config, machine, temp, now = Date.now }) {
  const store = await openStore(machine, temp.secrets);
  const pair = pickPair(await store.snapshots(), machine.project);
  const started = now();
  const ticket = await store.readTicket(pair);
  const cluster = await blankCluster(postgresImage(ticket.postgres, machine.postgresImage));
  await checkRoom(cluster, ticket.database.bytes);
  let problems;
  try {
    problems = await rebuild({ cluster, store, pair, ticket, name: 'khoi_phuc_thu', admin: 'postgres' });
    const files = await store.countFiles(pair.data.id);
    if (files !== ticket.files.count) problems.push(`tệp tải lên: ${files}, phiếu ghi ${ticket.files.count}`);
  } catch (e) {
    if (!(e instanceof ReleaseError)) throw e;
    problems = [e.message];
  }
  const seconds = Math.round((now() - started) / 1000);
  const ok = problems.length === 0;
  await store.sendJson([TAGS.drill, ok ? TAGS.passed : TAGS.failed], 'ket-qua.json', { version: 1, backup: pair.data.id, ok, seconds, problems });
  const head = `Khôi phục thử bản ${pair.data.id.slice(0, 8)} trên Postgres ${ticket.postgres} trắng: ${ok ? 'ĐẠT' : 'KHÔNG ĐẠT'}, ${seconds} giây (hạn ngừng ${config.release.backup.maxDownHours} giờ).`;
  const tables = Object.entries(ticket.tables).map(([name, t]) => `  ${problems.some((p) => p.startsWith(`bảng ${name}:`)) ? 'lệch' : 'khớp'}: ${name}, ${t.rows} dòng`);
  return { ok, text: [head, ...(ok ? tables : problems.map((p) => `  - ${p}`))].join('\n') };
}

const stampOf = (date) => date.toISOString().replace(/\D/g, '').slice(0, 14);

/** Đổi tên trong một giao dịch: hoặc xong cả hai, hoặc không đổi gì. Bản đang có chỉ đổi tên, không mất. */
function swapSql(current, fresh, stamp, exists) {
  const old = `${current.slice(0, 40)}_cu_${stamp}`;
  return { old, sql: `begin;\n${exists ? `alter database ${ident(current)} rename to ${ident(old)};\n` : ''}alter database ${ident(fresh)} rename to ${ident(current)};\ncommit;\n` };
}

/**
 * Chỉ chủ dự án chạy. ask(câu hỏi) → chữ họ gõ; say(chữ) in ra. Luôn tạo tên mới, không đè, không xóa gì, kể cả khi hỏng giữa chừng.
 * Trả { ok, text }.
 */
export async function restore({ machine, temp, ask, say, wanted = null, now = () => new Date() }) {
  if ((await ask(`Việc này dựng lại dữ liệu khách từ bản sao lưu. Gõ tên dự án để tiếp tục: `)).trim() !== machine.project) throw new ReleaseError('tên dự án không khớp, chưa làm gì');
  const store = await openStore(machine, temp.secrets);
  const pair = pickPair(await store.snapshots(), machine.project, wanted);
  const ticket = await store.readTicket(pair);
  const service = serviceFile(fs.readFileSync(machine.databaseUrlFile, 'utf8'));
  const file = path.join(temp.secrets, 'dich-vu');
  fs.writeFileSync(file, service.text, { mode: 0o600 });
  const args = [...service.args, ...mount(file, '/bi-mat/dich-vu'), '-e', 'PGSERVICEFILE=/bi-mat/dich-vu'];
  const image = postgresImage(ticket.postgres, machine.postgresImage);
  const cluster = { command: await toolBox(image, args), conn: (db) => `service=harness dbname=${quoteConn(db)}` };

  const stamp = stampOf(now());
  const current = service.dbname;
  const fresh = `${current.slice(0, 40)}_kp_${stamp}`;
  say(`Khôi phục bản ${pair.data.id.slice(0, 8)}, sao lưu lúc ${ticket.at}, vào cơ sở dữ liệu mới "${fresh}". Cái đang chạy không bị đụng tới.`);
  let problems;
  try { problems = await rebuild({ cluster, store, pair, ticket, name: fresh, admin: 'postgres' }); } catch (e) {
    if (e instanceof ReleaseError) throw new ReleaseError(`${e.message}. Nếu "${fresh}" đã được tạo thì nó còn nguyên đó, anh tự quyết bỏ hay giữ`);
    throw e;
  }
  const done = [];
  if (ticket.files.dirs.length) {
    const target = path.join(machine.filesRoot, `khoi-phuc-${stamp}`);
    fs.mkdirSync(target); // có sẵn thì báo lỗi, không ghi chồng
    const out = await openStore(machine, temp.secrets, { args: mount(target, '/ra', { write: true }) });
    await out.restoreFiles(pair.data.id, '/ra');
    done.push(`Tệp tải lên nằm ở ${target}, anh tự chuyển vào chỗ app dùng.`);
  }
  if (problems.length) return { ok: false, text: [`KHÔNG KHỚP PHIẾU, chưa đổi chỗ. "${fresh}" còn nguyên để xem:`, ...problems.map((p) => `  - ${p}`), ...done].join('\n') };
  say(`Khớp phiếu: ${Object.keys(ticket.tables).length} bảng, đủ ràng buộc, chỉ mục, sequence, vai trò.`);
  done.push('Vai trò vừa tạo chưa có mật khẩu: đặt lại trước khi bật app.');
  while ((await ask(`Tắt app, rồi gõ DOI CHO để "${fresh}" thành "${current}". Bỏ trống là dừng ở đây: `)).trim().toUpperCase() === 'DOI CHO') {
    const [exists] = await asker(cluster, 'postgres')([`select to_jsonb(exists(select 1 from pg_database where datname = ${literal(current)}))::text`]);
    const { old, sql } = swapSql(current, fresh, stamp, exists);
    try {
      await psql(cluster, 'postgres', sql);
      return { ok: true, text: [`Đã đổi chỗ. App nối vào "${current}" như cũ.${exists ? ` Cơ sở dữ liệu trước đó còn nguyên với tên "${old}".` : ''}`, ...done].join('\n') };
    } catch (e) {
      if (!(e instanceof ReleaseError)) throw e;
      say(`Chưa đổi được, chưa có gì thay đổi: ${e.message}.`);
    }
  }
  return { ok: true, text: [`Chưa đổi chỗ. Dữ liệu khôi phục nằm ở "${fresh}".`, ...done].join('\n') };
}
