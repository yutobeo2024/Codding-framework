// Test có đủ mạnh không: làm sai từng chỗ trên dòng Nặng vừa đổi rồi chạy test. Test vẫn xanh nghĩa là không ai giữ chỗ đó.
// Dòng máy không có cách làm sai (hằng số, câu truy vấn, dòng bị xóa) thì nêu riêng từng dòng cho người soát.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { changedLines, toLines, toRanges } from '../lib/changed-lines.mjs';
import { runTree } from '../lib/evidence-run.mjs';
import { declaredBefore } from '../lib/heavy.mjs';
import { judgeFile, reportProblem, sameSource } from '../lib/mutation-judge.mjs';
import { concurrentTestFiles, maskSecrets, outputExcerpt } from '../lib/packages.mjs';
import { blockedHint, repoEnv } from '../lib/repo-env.mjs';
import { verdictBook } from '../lib/review-report.mjs';
import { lineSite } from '../lib/site-id.mjs';
import { isJs } from '../lib/source.mjs';
import { hasTests } from '../lib/test-scan.mjs';

const MINUTES = { local: 5, ci: 15 };
const WIDTH = 120;

const quote = (text) => {
  const one = maskSecrets(text.trim().replace(/\s+/g, ' '));
  return `"${one.length > WIDTH ? `${one.slice(0, WIDTH)}…` : one}"`;
};

/** Các tệp code Nặng vừa đổi: [{ file, oldFile, after, removed }]. Migration và bảng khai báo có phép kiểm riêng. */
function heavyCode(ctx) {
  const names = new Set(ctx.level.reasons.filter((r) => r.kind === 'paths').map((r) => r.file));
  return ctx.changes.filter((c) => names.has(c.path) || names.has(c.oldPath))
    .map((c) => ({ file: c.path, oldFile: c.oldPath ?? c.path, ...changedLines(ctx, c) }))
    .filter((f) => f.after.length || f.removed.length);
}

/**
 * Các mục giao cho công cụ: "src/a.ts:3-5". StrykerJS từ chối cả lượt đo khi một tên có ký tự của mẫu đi kèm dải dòng,
 * mà Next.js, SvelteKit, Astro đều đặt tên đường như [id]. Tệp đó thì giao cả tệp, mỗi ký tự đặc biệt thay bằng "?":
 * dấu \ không dùng được để thoát ký tự trên Windows. Luật vốn chỉ chấm các dòng vừa đổi nên giao thừa chỉ tốn giờ.
 */
function toMutate({ file, after }) {
  if (/[*?[\]{}]|[!+@]\(/.test(file)) return [file.replace(/[*?[\]{}()!+@]/g, '?')];
  return toRanges(after).map(([a, b]) => `${file}:${a}-${b}`);
}

/** Chạy công cụ của repo. Trả { report }, { timedOut } hoặc { problem }. */
async function runTool(root, command, mutate, timeoutMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-test-'));
  const out = path.join(dir, 'ket-qua.json');
  // Nhiều lượt test chạy song song nên không đưa Postgres dùng chung vào: chúng sẽ giẫm lên nhau.
  const env = { ...repoEnv([root], { test: 'hide' }), HARNESS_MUTATE: mutate.join('\n'), HARNESS_MUTATION_OUT: out };
  try {
    const r = await runTree(command, { cwd: root, env, timeoutMs });
    if (r.timedOut) return { timedOut: true };
    if (!fs.existsSync(out)) return { problem: [`lệnh "${maskSecrets(command)}" thoát mã ${r.code ?? r.error?.code} mà không ghi báo cáo`, ...outputExcerpt(r.output)].join('\n') };
    let report;
    try { report = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return { problem: 'báo cáo không phải JSON' }; }
    const problem = reportProblem(report);
    return problem ? { problem } : { report };
  } finally {
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    fs.rmdirSync(dir);
  }
}

export default {
  id: 'mutation',
  title: 'Test có giữ được dòng Nặng vừa đổi',
  modes: ['fast', 'full'],
  /** timeoutMs chỉ để test; lõi luôn gọi với một tham số. */
  async run(ctx, { timeoutMs } = {}) {
    const mutation = ctx.config.heavy?.mutation;
    if (!mutation) return { status: 'not-applicable', reason: 'harness.json không khai heavy.mutation' };
    if (!ctx.base.sha) return { status: 'not-applicable', reason: 'repo chưa có mốc nên chưa có dòng nào là vừa đổi' };
    if (!ctx.launch && !declaredBefore(ctx, 'mutation')) return { status: 'not-applicable', reason: 'bản trước chưa khai heavy.mutation; đo từ thay đổi kế tiếp' };
    const targets = heavyCode(ctx);
    if (!targets.length) return { status: 'ok', reason: 'không có dòng code Nặng nào đổi' };
    const count = targets.reduce((n, t) => n + t.after.length + t.removed.length, 0);
    if (ctx.mode === 'fast') return { status: 'deferred', reason: `${count} dòng Nặng chờ thử độ mạnh của test` };

    const findings = [];
    const notes = [];
    const verdictOf = verdictBook(ctx);
    let settled = 0;
    // Ghi chú còn mang site là chỗ còn chờ: luật review đọc chúng rồi chặn.
    const ask = (file, line, site, why) => {
      const verdict = verdictOf(site);
      if (verdict?.ok) { settled++; notes.push({ file, line, message: `${why}. ${verdict.text} [mã ${site}]` }); return; }
      notes.push({ file, line, site, message: `${why}. Người soát phân xử [mã ${site}]${verdict ? `. ${verdict.text}` : ''}` });
    };
    const askLine = (t, n, kind, why) => ask(t.file, n, lineSite(t.file, ctx.read(t.file), n, kind), `${why}: ${quote(toLines(ctx.read(t.file))[n - 1])}`);
    for (const t of targets) {
      for (const n of t.removed) ask(t.oldFile, n, lineSite(t.oldFile, ctx.readBase(t.oldFile), n, 'deleted'), `dòng bị xóa (số dòng ở bản trước): ${quote(toLines(ctx.readBase(t.oldFile))[n - 1])}`);
    }

    const code = targets.filter((t) => isJs(t.file) && t.after.length);
    const minutes = ctx.ci ? MINUTES.ci : MINUTES.local;
    const mutate = code.flatMap(toMutate);
    const { report, timedOut, problem } = code.length ? await runTool(ctx.root, mutation.command, mutate, timeoutMs ?? minutes * 60_000) : { report: { files: {} } };
    const broken = (file, message) => ({ status: 'fail', notes, findings: [{ file, message, fix: `Chạy được lệnh heavy.mutation.command trước; test phải xanh khi chưa làm sai gì.${blockedHint(message, [ctx.root])}` }] });
    if (problem) return broken(code[0].file, `không thử được độ mạnh của test: ${problem}`);
    if (timedOut) {
      // Cùng loại mã với dòng không có cách làm sai, để lời phân xử ở máy còn dùng được khi CI chạy đủ giờ.
      for (const t of targets) for (const n of t.after) askLine(t, n, 'no-mutant', 'chưa thử vì hết giờ');
      if (!notes.some((n) => n.site)) return { status: 'ok', reason: `chạy quá ${minutes} phút, nhưng người soát đã ghi vô hại cho cả ${settled} dòng`, notes };
      return { status: 'unchecked', reason: `chạy quá ${minutes} phút; chia nhỏ thay đổi, hoặc người soát phân xử từng dòng`, notes };
    }

    const entries = new Map(Object.entries(report.files).map(([f, e]) => [f.replaceAll('\\', '/'), e]));
    // Tệp không có test nào thì không giữ được gì: thêm một tệp như vậy không được là cách khỏi viết test.
    const slowTests = concurrentTestFiles(ctx).some((f) => hasTests(ctx.read(f) ?? ''));
    let caught = 0;
    for (const t of targets) {
      const source = ctx.read(t.file);
      if (source === null) continue;
      const entry = entries.get(t.file);
      if (entry && !sameSource(entry, source)) return broken(t.file, 'báo cáo nói về một nội dung khác của tệp này');
      const r = judgeFile({ file: t.file, source, lines: t.after, entry, errorClasses: mutation.errorClasses });
      caught += r.caught;
      for (const m of r.weak) {
        // Test Postgres không chạy trong lượt đo này, nên "không test nào chạy qua" có thể là oan: để người soát phân xử.
        if (m.status === 'NoCoverage' && slowTests) { ask(t.file, m.line, m.site, `không test nhanh nào chạy qua chỗ này: đổi ${quote(m.from)} thành ${quote(m.to)} thì chưa biết test nào bắt được`); continue; }
        const what = m.status === 'NoCoverage' ? 'không test nào chạy qua chỗ này' : `đổi ${quote(m.from)} thành ${quote(m.to)} mà test vẫn xanh`;
        // Không test nào chạy qua thì chưa có gì để phân xử: phải có test.
        const verdict = m.status === 'Survived' ? verdictOf(m.site) : null;
        if (verdict?.ok) { settled++; notes.push({ file: t.file, line: m.line, message: `${what}. ${verdict.text} [mã ${m.site}]` }); continue; }
        findings.push({ file: t.file, line: m.line, site: m.site, message: `${what} [mã ${m.site}]${verdict ? `. ${verdict.text}` : ''}`, fix: 'Thêm một test đỏ khi chỗ này sai. Không sửa code chỉ để né phép kiểm.' });
      }
      for (const m of r.untried) ask(t.file, m.line, m.site, `công cụ bỏ qua chỗ này (${m.status}): ${quote(m.from)}`);
      for (const n of r.silent) askLine(t, n, 'no-mutant', 'máy không có cách làm sai dòng này');
    }
    const waiting = notes.filter((n) => n.site).length;
    const parts = [`test bắt được ${caught} chỗ làm sai`, settled && `${settled} chỗ người soát ghi vô hại`, waiting && `${waiting} chỗ chờ người soát`];
    return { status: findings.length ? 'fail' : 'ok', reason: parts.filter(Boolean).join(', '), findings, notes };
  },
};
