// Hai việc prune (phía kho, có khóa) và watch (nơi khác, không có khóa). Giữa hai việc chỉ có tệp trạng thái.
import fs from 'node:fs';
import path from 'node:path';

import { acceptFile, acceptLine, parseAccepted } from './release-config.mjs';
import { ReleaseError } from './release-errors.mjs';
import { alarms, beforeDrops, pairUp, planPrune, reminders, sayChanges, shrinkage, statusOf } from './release-judge.mjs';
import { openStore } from './release-store.mjs';

/** Ghi sang tệp cạnh nó rồi đổi tên: watch đọc đúng lúc đang ghi cũng không thấy tệp dở. */
function writeWhole(file, text) {
  const draft = path.join(path.dirname(file), `.${path.basename(file)}.moi`);
  fs.writeFileSync(draft, text);
  fs.renameSync(draft, file);
}

/** Đọc phiếu của mọi cặp. Trả { copies, broken }: phiếu nào hỏng thì ghi lý do rồi đọc tiếp. */
async function readTickets(store, pairs) {
  const copies = [];
  const broken = new Map();
  for (const pair of pairs) {
    try { copies.push({ id: pair.data.id, arrived: pair.arrived, content: await store.readTicket(pair) }); } catch (e) {
      if (!(e instanceof ReleaseError)) throw e;
      broken.set(pair.data.id, e.message);
    }
  }
  return { copies, broken };
}

/** Lối ra cho chủ dự án: mỗi chỗ một dòng, chép nguyên văn vào tệp là xong. */
const howToAccept = (lost, file, newest) => [
  `Dữ liệu mất gần hết hoặc biến mất ở: ${sayChanges(lost)}.`,
  `Chủ dự án xem lại từng chỗ. Chỗ nào đúng là cố ý thì chép nguyên dòng của nó dưới đây vào tệp ${file} (chưa có thì tạo), rồi chạy lại prune:`,
  ...lost.map(({ name }) => acceptLine(name, newest)),
];

/** Trả { ok, text }. Ghi trạng thái cả khi ngừng dọn; hỏng giữa chừng thì không ghi, tệp cũ dần và watch báo. */
export async function prune({ config, machine, temp, now = Date.now }) {
  const file = acceptFile(machine.file);
  const { accepted, errors } = parseAccepted(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', now());
  if (errors.length) throw new ReleaseError(`tệp ${file}: ${errors.join('; ')}`);
  const { project } = machine;
  const store = await openStore(machine, temp.secrets, { local: true });
  const snapshots = await store.snapshots();
  const { times, diskPercent } = await store.arrivals();
  const at = now();
  const { copies, broken } = await readTickets(store, pairUp(snapshots, project, times).valid);
  const plan = planPrune({ snapshots, arrivals: times, keep: config.release.backup.keep, project, now: at, broken, spare: beforeDrops(copies, at) });
  const { lost, dipped } = shrinkage(copies, accepted);
  if (lost.length) Object.assign(plan, { stopped: plan.stopped ?? `dữ liệu mất gần hết hoặc biến mất ở ${lost.length} chỗ`, forget: [] });
  await store.forget(plan.forget);
  const status = statusOf({ plan, project, now: at, lost, dipped, disk: { repository: diskPercent, server: copies[0]?.content.diskPercent ?? null } });
  writeWhole(machine.status, `${JSON.stringify(status, null, 2)}\n`);
  return { ok: !plan.stopped, text: [
    plan.stopped ? `NGỪNG DỌN, không bỏ bản nào: ${plan.stopped}.` : `Đã dọn ${plan.forget.length} bản. Còn ${status.valid.count} bản hợp lệ, ${status.invalid} bản không hợp lệ.`,
    ...(lost.length ? howToAccept(lost, file, copies[0].arrived) : []),
    ...reminders(status).map((r) => `Nhắc: ${r}`),
  ].join('\n') };
}

async function readStatus(where) {
  if (!/^https:/i.test(where)) return JSON.parse(fs.readFileSync(where, 'utf8'));
  const res = await fetch(where, { signal: AbortSignal.timeout(30_000), redirect: 'error' });
  if (!res.ok) throw new Error(`mã ${res.status}`);
  return res.json();
}

/** Trả { ok, text }. out: tệp ghi kết quả. */
export async function watch({ config, machine, out = null, now = Date.now }) {
  let status = null;
  let found;
  try { status = await readStatus(machine.status); } catch { found = ['Không hỏi được kho: không đọc được tệp trạng thái, nên không biết sao lưu còn chạy không.']; }
  found ??= alarms(status, { limits: config.release.backup, project: machine.project, now: now() });
  const notes = status?.project === machine.project ? reminders(status) : [];
  if (out) {
    try { writeWhole(path.resolve(out), `${JSON.stringify({ at: new Date(now()).toISOString(), project: machine.project, ok: !found.length, alarms: found, reminders: notes }, null, 2)}\n`); } catch { throw new ReleaseError('không ghi được tệp kết quả của watch'); }
  }
  return { ok: !found.length, text: [...(found.length ? ['BÁO ĐỘNG', ...found.map((a) => `  - ${a}`)] : ['Sao lưu ổn.']), ...notes.map((n) => `Nhắc: ${n}`)].join('\n') };
}
