// Hai việc prune (phía kho, có khóa) và watch (nơi khác, không có khóa). Giữa hai việc chỉ có tệp trạng thái.
import fs from 'node:fs';
import path from 'node:path';

import { ReleaseError } from './release-errors.mjs';
import { alarms, planPrune, shrunkSince, statusOf } from './release-judge.mjs';
import { openStore } from './release-store.mjs';

/** Ghi sang tệp cạnh nó rồi đổi tên: watch đọc đúng lúc đang ghi cũng không thấy tệp dở. */
function writeWhole(file, text) {
  const draft = path.join(path.dirname(file), `.${path.basename(file)}.moi`);
  fs.writeFileSync(draft, text);
  fs.renameSync(draft, file);
}

/** Trả { ok, text }. Ghi trạng thái cả khi ngừng dọn; hỏng giữa chừng thì không ghi, tệp cũ dần và watch báo. */
export async function prune({ config, machine, temp, now = Date.now }) {
  const store = await openStore(machine, temp.secrets, { local: true });
  const snapshots = await store.snapshots();
  const { times, diskPercent } = await store.arrivals();
  const at = now();
  const plan = planPrune({ snapshots, arrivals: times, keep: config.release.backup.keep, project: machine.project, now: at });
  const stop = (why) => Object.assign(plan, { stopped: plan.stopped ?? why, forget: [] });
  const accepted = Date.parse(machine.shrinkAcceptedAt ?? 0);
  const copies = [];
  try { for (const pair of plan.valid.filter((p) => p.arrived >= accepted)) copies.push({ arrived: pair.arrived, content: await store.readTicket(pair) }); } catch (e) {
    if (!(e instanceof ReleaseError)) throw e;
    stop(e.message);
  }
  const shrunk = shrunkSince(copies);
  if (shrunk.length) stop(`dữ liệu tụt quá nửa ở ${shrunk.join(', ')}. Chủ dự án xem lại; đúng là cố ý xóa thì tự thêm vào tệp máy ở phía kho: "shrinkAcceptedAt": "${new Date(plan.valid[0].arrived).toISOString()}"`);
  await store.forget(plan.forget);
  const status = statusOf({ plan, project: machine.project, now: at, shrunk, disk: { repository: diskPercent, server: copies[0]?.content.diskPercent ?? null } });
  writeWhole(machine.status, `${JSON.stringify(status, null, 2)}\n`);
  const text = plan.stopped ? `NGỪNG DỌN, không bỏ bản nào: ${plan.stopped}.` : `Đã dọn ${plan.forget.length} bản. Còn ${status.valid.count} bản hợp lệ, ${status.invalid} bản không hợp lệ.`;
  return { ok: !plan.stopped, text };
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
  if (out) {
    try { writeWhole(path.resolve(out), `${JSON.stringify({ at: new Date(now()).toISOString(), project: machine.project, ok: !found.length, alarms: found }, null, 2)}\n`); } catch { throw new ReleaseError('không ghi được tệp kết quả của watch'); }
  }
  return { ok: !found.length, text: found.length ? ['BÁO ĐỘNG', ...found.map((a) => `  - ${a}`)].join('\n') : 'Sao lưu ổn.' };
}
