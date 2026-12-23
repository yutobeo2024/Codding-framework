// Bảng "ai thấy gì": thử từng ô trên app thật với dữ liệu giả. Chạy ở mọi --full, không chỉ khi thay đổi là Nặng:
// rò dữ liệu có thể do sửa một tệp dùng chung nằm ngoài heavy.paths.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runTree } from '../lib/evidence-run.mjs';
import { maskSecrets, outputExcerpt } from '../lib/packages.mjs';
import { cellNotes, judgeCells, middlewareNotes, routeProblems } from '../lib/permission-judge.mjs';
import { ALLOWED_ALL, compareTables, parseTable } from '../lib/permission-table.mjs';
import { blockedHint, repoEnv } from '../lib/repo-env.mjs';

const RUNNER = fileURLToPath(new URL('../permissions/run.mjs', import.meta.url));
const TIMEOUT_MS = 10 * 60 * 1000;

function readResult(file, run) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data.run === run ? data : null;
  } catch { return null; }
}

/** Chạy bộ ghi bằng lệnh của repo. Trả { data } hoặc { problem }. */
async function record(root, { table, setup, command }, timeoutMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-quyen-'));
  const out = path.join(dir, 'ket-qua.json');
  const run = randomBytes(8).toString('hex');
  const env = {
    ...repoEnv([root]),
    HARNESS_PERMISSIONS_RUN: run, HARNESS_PERMISSIONS_OUT: out,
    HARNESS_PERMISSIONS_SETUP: path.join(root, setup), HARNESS_PERMISSIONS_TABLE: path.join(root, table),
  };
  try {
    const r = await runTree(`${command} "${RUNNER}"`, { cwd: root, env, timeoutMs });
    const data = readResult(out, run);
    if (data && r.code === 0 && !r.timedOut) return { data };
    const why = r.timedOut ? `chạy quá ${timeoutMs / 60000} phút` : `thoát mã ${r.code ?? r.error?.code}, không có kết quả của lần chạy này`;
    return { problem: [`lệnh "${maskSecrets(command)}" ${why}`, ...outputExcerpt(r.output)].join('\n') };
  } finally {
    if (fs.existsSync(out)) fs.unlinkSync(out);
    fs.rmdirSync(dir);
  }
}

/** Điều chủ dự án phải xem: bảng khác bản trước, và ô cho xem dữ liệu của người khác. */
function notesFor(ctx, file, table) {
  const change = ctx.changes.find((c) => c.path === file);
  const oldText = change?.status === 'A' ? null : ctx.readBase(change?.oldPath ?? file);
  const before = oldText === null ? null : parseTable(oldText);
  const changed = before?.errors.length ? [{ message: 'bản trước của bảng không đọc được nên không so được, phải xem cả bảng' }] : before ? compareTables(before, table) : [];
  const open = table.rows.flatMap((row) => Object.entries(row.cells).filter(([, v]) => v === ALLOWED_ALL)
    .map(([role]) => ({ line: row.line, message: `${row.what} (${row.route}): "${role}" xem được dữ liệu của người khác, đúng như bảng ghi` })));
  return [...changed, ...open].map(({ line, message }) => ({ file, line, message }));
}

export default {
  id: 'permissions',
  title: 'Ai thấy gì',
  modes: ['fast', 'full'],
  /** timeoutMs chỉ để test; lõi luôn gọi với một tham số. */
  async run(ctx, { timeoutMs = TIMEOUT_MS } = {}) {
    const permissions = ctx.config.heavy?.permissions;
    if (!permissions) return { status: 'not-applicable', reason: 'harness.json không khai heavy.permissions' };
    const file = permissions.table;
    const text = ctx.read(file);
    const fail = (findings) => ({ status: 'fail', findings: findings.map((f) => ({ file, ...f })) });
    if (text === null) return fail([{ message: 'không có tệp bảng quyền', fix: 'Khôi phục tệp này.' }]);
    const table = parseTable(text);
    if (table.errors.length) return fail(table.errors);
    const notes = notesFor(ctx, file, table);
    if (ctx.mode === 'fast') return { status: 'deferred', reason: `${table.rows.length} đường chờ thử trên app thật`, notes };

    const { data, problem } = await record(ctx.root, permissions, timeoutMs);
    const broken = problem ?? (data.errors.length ? maskSecrets(data.errors.join('; ')) : null);
    if (broken) return { ...fail([{ file: permissions.setup, message: `không thử được bảng quyền: ${broken}`, fix: `Chạy được tệp này trước: sửa ${permissions.setup} hoặc heavy.permissions.command.${blockedHint(broken, [ctx.root])}` }]), notes };
    notes.push(...[...cellNotes(table, data.calls), ...middlewareNotes(data)].map((n) => ({ file, ...n })));
    const findings = [...routeProblems(table.rows, data), ...judgeCells(table, data.calls)];
    return { ...(findings.length ? fail(findings) : { status: 'ok', reason: `${data.calls.length} ô đã thử` }), notes };
  },
};
