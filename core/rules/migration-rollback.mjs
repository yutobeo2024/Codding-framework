// Phần chạy thật của "migration có đường lùi", trên Postgres thật: nâng cấp trên dữ liệu đã có, dữ liệu cũ còn nguyên,
// và bản code đang chạy vẫn dùng được cấu trúc mới. Đỏ ở bước cuối nghĩa là phát hành xong thì không lùi code được.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { runTree } from '../lib/evidence-run.mjs';
import { isExpired } from '../lib/exceptions.mjs';
import { listFilesAt } from '../lib/git.mjs';
import { matchAny, matchGlob } from '../lib/glob.mjs';
import { copyVersion, dropCopy, leftoverCopies, pickOldVersion } from '../lib/old-version.mjs';
import { maskSecrets, outputExcerpt, packageDir } from '../lib/packages.mjs';
import { changedRows, leftoverMessage, loadPg, readSchema, readTables, tempDatabases, urlProblem } from '../lib/pg-temp.mjs';
import { blockedHint, repoEnv } from '../lib/repo-env.mjs';
import { renamedTable, tableFates } from '../lib/sql-schema.mjs';
import { addedMigrations, byRunOrder, reviewMigrations, sqlHash } from './migration-safety.mjs';

const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_SHOWN = 6;
const CONTROL = '-doi-chung'; // bản chép còn nguyên cấu trúc cũ, chỉ dựng khi test bản cũ đỏ

/** Môi trường cho lệnh của repo: chỉ thấy cơ sở dữ liệu thử, và tìm được công cụ của repo từ trong bản chép. */
function commandEnv(root, cwd, databaseUrl) {
  const env = repoEnv([root, cwd], { database: databaseUrl, test: databaseUrl ?? 'hide' });
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = [path.join(root, 'node_modules', '.bin'), env[key]].filter(Boolean).join(path.delimiter);
  return env;
}

/** Chạy một lệnh; đạt thì null, hỏng thì mô tả kèm phần cuối output. */
async function execute({ root, command, cwd, databaseUrl, timeoutMs }) {
  const r = await runTree(command, { cwd, env: commandEnv(root, cwd, databaseUrl), timeoutMs });
  if (r.code === 0 && !r.error && !r.timedOut) return null;
  return [`lệnh "${maskSecrets(command)}" ${r.timedOut ? `chạy quá ${timeoutMs / 60000} phút` : `thoát mã ${r.code ?? r.error?.code}`}`, ...outputExcerpt(r.output)].join('\n') + blockedHint(r.output, databaseUrl ? null : [root, cwd]);
}

/**
 * Dòng cũ của mọi bảng sau khi nâng cấp: mất, đổi, hay chỉ sang tên bảng mới. Trả [{ message, approved }].
 * Lệnh coi là đã duyệt khi tệp đã gộp từ trước, hoặc có ngoại lệ đúng mã băm còn hạn. Mất cả bảng thì chỉ lệnh xóa bảng
 * đã duyệt mới giải thích được: duyệt đổi tên không phải là duyệt xóa.
 */
function rowChanges({ ctx, oldFiles, isSql, filled, after }) {
  const fresh = new Set(addedMigrations(ctx));
  const files = ctx.files().filter((f) => isSql(f) && !oldFiles.includes(f));
  const before = oldFiles.filter(isSql).sort(byRunOrder).map((f) => ctx.read(f) ?? '');
  const isApproved = ({ file, sha256 }) => !fresh.has(file) || ctx.config.exceptions.some((e) => e.rule === 'migration-safety' && matchGlob(file, e.file) && e.sha256 === sha256 && !isExpired(e, new Date()));
  const reviewed = reviewMigrations(files.map((file) => ({ file, text: ctx.read(file) ?? '' })), before).map((m) => ({ ...m, approved: isApproved(m) }));
  const names = new Set(reviewed.filter((m) => m.approved).flatMap((m) => m.risks.filter((r) => !renamedTable(r.tokens)).flatMap((r) => r.tokens.map((t) => t.value))));
  const fates = tableFates(reviewed.flatMap((m) => m.statements.map(({ tokens }) => ({ tokens, approved: m.approved }))), [...filled.keys()]);

  // Bảng bị xóa rồi dựng lại cùng tên thì so với bảng dựng lại; chỉ đổi tên thì so với tên mới.
  const place = (table, { now, dropApproved }) => (dropApproved === null ? now : table);
  const moved = new Map([...fates].map(([table, fate]) => [table, after.get(place(table, fate))]).filter(([, rows]) => rows));
  const changes = changedRows(filled, moved);
  const out = changes.map(({ table, changed, gone }) => {
    const { now, dropApproved } = fates.get(table);
    const named = `bảng "${table}"${now === table ? '' : ` (đã đổi tên thành "${now}")`}`;
    const bare = (name) => name.split('.').at(-1);
    return {
      message: gone ? `${named} mất cùng ${changed} dòng` : `${named}: ${changed} trên ${filled.get(table).rows.length} dòng cũ bị mất hoặc bị sửa nội dung`,
      approved: gone || dropApproved !== null ? dropApproved === true : names.has(bare(table)) || names.has(bare(now)),
    };
  });
  for (const [table, { now, renameApproved, dropApproved }] of fates) {
    if (now === table || dropApproved !== null || !moved.has(table)) continue;
    const intact = !changes.some((c) => c.table === table);
    out.push({ message: `bảng "${table}" đổi tên thành "${now}"${intact ? `, còn đủ ${filled.get(table).rows.length} dòng cũ` : ''}`, approved: renameApproved });
  }
  return out;
}

const shortList = (list) => [...list.slice(0, MAX_SHOWN), ...(list.length > MAX_SHOWN ? [`… còn ${list.length - MAX_SHOWN} chỗ nữa`] : [])].map((l) => `    ${l}`).join('\n');

async function trial({ ctx, pg, old, id, databases, add, note, timeoutMs }) {
  const { root, config } = ctx;
  const run = (command, cwd, databaseUrl) => execute({ root, command, cwd, databaseUrl, timeoutMs });
  const { apply } = config.heavy.migrate;
  const before = old.config.heavy.migrate;
  const isSql = (p) => matchAny(p, config.migrations.map((m) => m.files));
  const isMigrationFile = (p) => isSql(p) || matchAny(p, config.migrations.map((m) => m.journal).filter(Boolean));
  const copy = copyVersion(root, old.sha, id);

  // Cơ sở dữ liệu thứ nhất: cấu trúc và dữ liệu của bản cũ, rồi nâng cấp bằng bản mới.
  const used = await databases.create('cu');
  let broken = await run(before.apply, copy, used);
  if (broken) return add(`không dựng được cấu trúc của ${old.name}: ${broken}`, 'Sửa lệnh heavy.migrate.apply, hoặc môi trường. Phép kiểm chưa thử được gì.');
  const empty = await readTables(pg, used);
  broken = await run(before.seed, copy, used);
  if (broken) return add(`không ghi được dữ liệu giả vào ${old.name}: ${broken}`, 'Sửa lệnh heavy.migrate.seed.');
  const filled = await readTables(pg, used);
  const seeded = [...filled].filter(([t, { rows }]) => rows.length > (empty.get(t)?.rows.length ?? 0));
  if (!seeded.length) return 'lệnh heavy.migrate.seed không ghi dòng nào nên chưa thử được trên dữ liệu cũ';
  const bare = [...filled].filter(([, { rows }]) => !rows.length).map(([t]) => t);
  if (bare.length) note(`bảng chưa có dữ liệu giả nên ràng buộc mới trên đó chưa được thử: ${bare.join(', ')}`);

  const upgrade = await run(apply, root, used);
  if (upgrade) add(`migration không chạy được trên bảng đã có dữ liệu: ${upgrade}`, 'Thêm cột trống được hoặc có mặc định, dọn dữ liệu cũ vi phạm trước rồi mới thêm ràng buộc.');
  else {
    for (const { message, approved } of rowChanges({ ctx, oldFiles: listFilesAt(root, old.sha), isSql, filled, after: await readTables(pg, used) })) {
      if (approved) note(`${message}, do lệnh đã được duyệt`);
      else add(`${message} sau khi nâng cấp`, 'Giữ nguyên bảng và dữ liệu cũ: ghi vào chỗ mới, lần phát hành sau mới bỏ chỗ cũ.');
    }
  }

  // Cơ sở dữ liệu thứ hai: mọi migration chạy từ trắng.
  const fresh = await databases.create('trang');
  broken = await run(apply, root, fresh);
  if (broken) return add(`chạy toàn bộ migration từ đầu bị hỏng: ${broken}`, 'Sửa migration mới thêm.');
  if (!upgrade) {
    const [a, b] = [await readSchema(pg, used), await readSchema(pg, fresh)];
    const missing = b.filter((l) => !a.includes(l));
    const extra = a.filter((l) => !b.includes(l));
    if (missing.length || extra.length) {
      add(`nâng cấp từ bản cũ và dựng từ đầu ra hai cấu trúc khác nhau, có migration bị bỏ qua:\n${shortList([...missing.map((l) => `thiếu ở bản nâng cấp: ${l}`), ...extra.map((l) => `chỉ có ở bản nâng cấp: ${l}`)])}`,
        'Hay gặp khi gộp hai nhánh cùng thêm migration: migration mới ghi thời điểm cũ hơn cái đã chạy. Xóa migration mới rồi tạo lại để nó đứng sau.');
    }
  }

  // Code cũ trên cấu trúc mới. Test nhanh tự dựng cấu trúc từ thư mục migration đi kèm nên phải thay thư mục đó.
  for (const file of ctx.files().filter(isMigrationFile)) {
    fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(copy, file));
  }
  const LATE = `Phát hành xong sẽ KHÔNG lùi code về ${old.name} được. Lần này chỉ thêm cái mới và giữ cái cũ dùng được; lần phát hành sau mới xóa hay siết.`;
  const pkg = old.config.packages[0];
  const fast = pkg?.testFast ?? pkg?.test;
  // Đỏ thì chạy đối chứng: đúng lệnh đó, đúng bản cũ, trên cấu trúc cũ. Vẫn đỏ là hỏng sẵn (thiếu tệp sinh ra, thư viện
  // vừa nâng, test phụ thuộc ngày), không phải tại migration, và cũng chưa biết gì về việc lùi code.
  const untested = [];
  const wayOut = old.tag
    ? 'Lối ra: phát hành riêng bản vá test trước (gộp vào nhánh chính, gắn thẻ mới), rồi mới thêm migration.'
    : 'Lối ra: gộp riêng bản vá test vào nhánh chính trước, rồi mới thêm migration.';
  const judge = async (kind, brokenNow, control) => {
    if (!brokenNow) return;
    const brokenBefore = await control();
    if (!brokenBefore) { add(`${old.name} chạy sai trên cấu trúc mới (${kind} của nó): ${brokenNow}`, LATE); return; }
    untested.push(`${kind} của ${old.name} hỏng sẵn trên cấu trúc cũ nên chưa biết có lùi code được không`);
    note(`${untested.at(-1)}. ${wayOut} Máy chạy test của bản cũ, nên sửa test ở nhánh này không có tác dụng. Lệnh đó phải tự chạy được từ một bản chép sạch của git, kể cả bước sinh mã nếu có: ${brokenBefore}`);
  };
  let plain = null;
  const plainCopy = () => (plain ??= copyVersion(root, old.sha, `${id}${CONTROL}`));
  if (fast) await judge('test nhanh', await run(fast, copy, null), () => run(fast, plainCopy(), null));
  else note(`${old.name} không khai testFast hay test nên chỉ chạy được test Postgres của nó`);
  await judge('test Postgres', await run(before.pgTest, copy, fresh), async () => {
    const oldStructure = await databases.create('doi_chung');
    return (await run(before.apply, plainCopy(), oldStructure)) ?? run(before.pgTest, plainCopy(), oldStructure);
  });
  return untested.length ? `${untested.join('; ')}. ${wayOut}` : null;
}

export default {
  id: 'migration-rollback',
  title: 'Nâng cấp cơ sở dữ liệu xong vẫn lùi được',
  modes: ['fast', 'full'],
  /** timeoutMs chỉ để test; lõi luôn gọi với một tham số. */
  async run(ctx, { timeoutMs = TIMEOUT_MS } = {}) {
    const { root, config, base } = ctx;
    const none = (reason) => ({ status: 'not-applicable', reason });
    if (!config.heavy?.migrate) return none('harness.json không khai heavy.migrate');
    const added = addedMigrations(ctx);
    if (!added.length) return { status: 'ok', reason: 'không có migration mới' };
    if (config.packages.some((p) => packageDir(p) !== '.')) return none('chưa hỗ trợ repo có package nằm ngoài gốc: bản chép không thấy thư viện của package đó; phần đọc tệp SQL vẫn chạy');
    if (ctx.mode === 'fast') return { status: 'deferred', reason: `${added.length} migration mới chờ chạy thử trên Postgres` };
    const old = pickOldVersion(root, base.sha, config.heavy.migrate.released, added);
    if (old.reason) return none(`${old.reason}; phần đọc tệp SQL vẫn chạy`);

    const url = process.env.DATABASE_URL_TEST;
    if (!url) return { status: 'unchecked', reason: 'chưa đặt DATABASE_URL_TEST' };
    const findings = [];
    const notes = [];
    const sha256 = sqlHash(added.map((f) => ctx.read(f) ?? '').join('\n'));
    const add = (message, fix) => { findings.push({ file: added[0], sha256, message: maskSecrets(message), fix: `${fix} Chủ dự án vẫn muốn làm thì duyệt bằng ngoại lệ: rule "migration-rollback", file "${added[0]}", sha256 "${sha256}".` }); };
    const note = (message) => { notes.push({ file: added[0], message }); };
    const bad = urlProblem(url);
    if (bad) { add(bad, 'Trỏ DATABASE_URL_TEST về Postgres dành riêng cho test ở máy này.'); return { status: 'fail', findings }; }
    const pg = loadPg(root);
    if (!pg) return { status: 'unchecked', reason: 'repo không cài thư viện pg nên không nối được tới Postgres' };

    const id = randomBytes(4).toString('hex');
    const databases = tempDatabases(pg, url, id);
    const stale = [...leftoverCopies(root), ...(await databases.leftovers()).map((n) => `cơ sở dữ liệu ${n}`)];
    if (stale.length) note(leftoverMessage(stale));
    if (old.note) note(old.note);
    let unchecked;
    try { unchecked = await trial({ ctx, pg, old, id, databases, add, note, timeoutMs }); } finally {
      const left = [...(await databases.drop()).map((n) => `cơ sở dữ liệu ${n}`), dropCopy(root, id), dropCopy(root, `${id}${CONTROL}`)].filter(Boolean);
      if (left.length) note(`không xóa được đồ thử của chính lần này: ${left.join(', ')}`);
    }
    if (findings.length) return { status: 'fail', findings, notes };
    if (unchecked) return { status: 'unchecked', reason: unchecked, notes };
    return { status: 'ok', reason: `so với ${old.name}`, notes };
  },
};
