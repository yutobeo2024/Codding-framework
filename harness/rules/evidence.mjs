// Ví dụ nghiệm thu chạy trên app thật. fast: chỉ xét phần tĩnh. full, evidence: chạy kịch bản, tự so chữ trên
// màn hình cuối, dựng trang. Không nhận ngoại lệ: trang và phép kiểm dùng chung một danh sách lỗi.
import fs from 'node:fs';
import path from 'node:path';

import { EVIDENCE_DIR } from '../lib/config.mjs';
import { FRAME, judge } from '../lib/evidence-judge.mjs';
import { indexPage, taskPage } from '../lib/evidence-page.mjs';
import { RESULT_DIR, dropPages, runScripts } from '../lib/evidence-run.mjs';
import { editedScripts, isScript, readScripts } from '../lib/evidence-scripts.mjs';
import { compareExamples, cutOff, forbiddenOutside, parseExamples } from '../lib/examples.mjs';
import { codeVersion, git } from '../lib/git.mjs';
import { declaredBefore, isSecondFile, secondFile } from '../lib/heavy.mjs';
import { maskSecrets, outputExcerpt } from '../lib/packages.mjs';
import { blockedHint } from '../lib/repo-env.mjs';
import { alarmsOf, isOutdated } from '../lib/review-alarms.mjs';
import { isMerged, readReports } from '../lib/review-report.mjs';
import { parseResult } from '../lib/second-report.mjs';
import { secondScope } from '../lib/second-scope.mjs';
import { isJs, lineAt, splitSource } from '../lib/source.mjs';

const EXAMPLES = 'vi-du.md';
const TASK_NAME = /^[a-z0-9][a-z0-9-]*$/;
const CONFIG_JS = /(?:^|\/)[^/]*\.config\.[cm]?[jt]s$/;
const SAMPLE = '"evidence": { "command": "pnpm exec playwright test", "screens": ["may-tinh", "dien-thoai"] }';
const TWO_STEPS = `Bật hai bước. PR đầu chỉ khai ${SAMPLE} trong harness.json và cài công cụ chạy. Gộp xong mới mở PR thêm việc này, vì CI dùng harness.json của nhánh gốc.`;

const taskOf = (p, dir) => (p.startsWith(`${dir}/`) ? p.slice(dir.length + 1).split('/') : []);

/** Các việc trong thư mục bằng chứng, và chỗ đặt sai tên hay sai chỗ. */
function findTasks(files, dir) {
  const findings = [];
  const names = new Set();
  for (const p of files) {
    const [name, ...rest] = taskOf(p, dir);
    if (name === undefined || name === RESULT_DIR) continue;
    const file = rest.at(-1) ?? name;
    const looksLikeExamples = /^vi[-_ ]?du\.mdx?$/i.test(file.normalize('NFD').replace(/\p{M}/gu, '')) || file === EXAMPLES;
    if (looksLikeExamples && (rest.length !== 1 || file !== EXAMPLES)) {
      findings.push({ task: rest.length ? name : null, kind: 'missing', file: p, message: `tệp ví dụ phải là ${dir}/<việc>/${EXAMPLES}, ở đây máy không đọc`, fix: `Dời hoặc đổi tên thành ${dir}/<việc>/${EXAMPLES}.` });
    } else if (looksLikeExamples || isScript(p)) names.add(rest.length ? name : '');
  }
  if (names.delete('')) findings.push({ task: null, kind: 'missing', file: dir, message: 'kịch bản nằm ngay trong thư mục bằng chứng, không thuộc việc nào', fix: `Mỗi việc một thư mục: ${dir}/<việc>/.` });
  for (const name of names) {
    if (!TASK_NAME.test(name)) findings.push({ task: name, kind: 'missing', file: `${dir}/${name}`, message: 'tên việc chỉ gồm chữ thường không dấu, số và dấu -', fix: 'Đổi tên thư mục, ví dụ muon-thiet-bi.' });
  }
  return { names: [...names].sort(), findings };
}

/** Đọc một việc: ví dụ, lỗi tĩnh, chỗ khác mốc, ghi chú cho trang. */
function readTask(ctx, files, dir, name) {
  const folder = `${dir}/${name}`;
  const file = `${folder}/${EXAMPLES}`;
  const text = files.includes(file) ? ctx.read(file) : null;
  const { title, examples, errors } = text === null ? { title: name, examples: [], errors: [] } : parseExamples(text);
  const scripts = readScripts({ dir: folder, files, read: ctx.read, examples });
  const found = text === null
    ? [{ file: folder, message: `việc này có kịch bản nhưng không có ${EXAMPLES}`, fix: `Viết ${file}: người duyệt đọc tệp đó, không đọc kịch bản.` }]
    : [...errors.map((e) => ({ file, ...e })), ...scripts.findings];

  const change = ctx.changes.find((c) => c.path === file);
  const oldText = change?.status === 'A' || !ctx.base.sha ? null : ctx.readBase(change?.oldPath ?? file);
  const changes = oldText === null ? [] : compareExamples(oldText, text ?? '');
  // Lời ví dụ giữ nguyên mà thao tác khác đi: có thể là sửa cho khớp giao diện, cũng có thể là né chỗ hỏng.
  const touched = ctx.changes.filter((c) => c.path.startsWith(`${folder}/`) && isScript(c.path));
  const edited = oldText === null ? [] : editedScripts(
    touched.filter((c) => c.status !== 'A').map((c) => ctx.readBase(c.oldPath ?? c.path) ?? ''),
    touched.filter((c) => c.status !== 'D').map((c) => ctx.read(c.path) ?? ''),
  ).filter((id) => !changes.some((c) => c.id === id));
  const [oldName, ...oldRest] = taskOf(change?.oldPath ?? '', dir);
  return {
    name, file, examples, title: title ?? name,
    findings: found.map((f) => ({ task: name, example: null, kind: 'missing', ...f })),
    notes: scripts.notes,
    isNew: oldText === null,
    oldName: oldRest.length && oldName !== name ? oldName : null,
    changes,
    edited: edited.map((id) => ({ id, file: touched.find((c) => c.status !== 'D').path, message: `${id}: kịch bản bị sửa so với bản trước, lời ví dụ giữ nguyên` })),
  };
}

/** Việc có ở mốc mà nay không còn vi-du.md, hoặc tệp đó bị dời đi chỗ máy không đọc: mọi ví dụ của nó đã mất. */
function removedTasks(ctx, dir) {
  const isExamples = (p) => taskOf(p ?? '', dir).length === 2 && p.endsWith(`/${EXAMPLES}`);
  return ctx.changes.filter((c) => (c.status === 'D' ? isExamples(c.path) : isExamples(c.oldPath) && !isExamples(c.path)))
    .map((c) => c.oldPath ?? c.path)
    .map((file) => ({ file, message: `cả việc bị xóa cùng ${parseExamples(ctx.readBase(file) ?? '').examples.length} ví dụ đã có ở mốc` }));
}

/** Tệp ví dụ có trên đĩa mà git không thấy. Đọc tên thật trong thư mục: trên Windows thì Vi-Du.md cũng "tồn tại" dưới tên vi-du.md. */
function hiddenExamples(root, dir, files) {
  const top = path.join(root, dir);
  const names = fs.existsSync(top) ? fs.readdirSync(top, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== RESULT_DIR).map((d) => d.name) : [];
  return names.filter((name) => fs.readdirSync(path.join(top, name)).includes(EXAMPLES) && !files.includes(`${dir}/${name}/${EXAMPLES}`)).map((name) => ({
    task: name, kind: 'missing', file: `${dir}/${name}/${EXAMPLES}`, message: 'tệp ví dụ đang bị .gitignore nên không vào kho và CI không thấy', fix: 'Sửa .gitignore: chỉ bỏ qua thư mục ket-qua/.',
  }));
}

/** Điều người phải tự xem trên màn hình cuối: chữ bị che mắt, điều cấm ở cửa sổ khác hay hộp thoại. */
function screenNotes(tasks, items) {
  return tasks.flatMap((t) => items.filter((i) => i.task === t.name).flatMap((item) => {
    const example = t.examples.find((e) => e.id === item.id);
    if (!example) return [];
    const cut = cutOff(example, item.final);
    const messages = forbiddenOutside(example, item.final).filter((o) => o.where !== FRAME).map((o) => `điều không được thấy có ở ${o.where}: "${o.text}"`);
    if (cut.length) messages.push(`chữ bị cắt hoặc bị ẩn, người dùng có thể không đọc được: ${cut.map((s) => `"${s}"`).join(', ')}`);
    return messages.map((m) => ({ file: t.file, line: example.line, message: `${item.id}, ${item.screen}: ${m}` }));
  }));
}

/** reuseExistingServer là lời khuyên của chính Playwright khi cổng bận; làm theo là dùng nhầm máy chủ của bản code khác. */
function reuseFindings(files, read, dir) {
  return files.filter((p) => isJs(p) && !/^harness\//.test(p) && (CONFIG_JS.test(p) || p.startsWith(`${dir}/`))).flatMap((file) => {
    const text = read(file) ?? '';
    return [...splitSource(text).code.matchAll(/\breuseExistingServer\b/g)].slice(0, 1).map((m) => ({
      task: null, example: null, kind: 'missing', file, line: lineAt(text, m.index),
      message: 'cấu hình có reuseExistingServer: có thể xem nhầm máy chủ cũ của bản code khác',
      fix: 'Bỏ hẳn dòng này. Cổng bận thì dùng cổng trong HARNESS_EVIDENCE_PORT mà check truyền vào.',
    }));
  });
}

/** Lỗi của cả lần chạy, không thuộc ví dụ nào. */
function runFindings(root, { data, problem, result, command }) {
  const tail = outputExcerpt(result.output).join('\n');
  const shown = maskSecrets(command);
  const finding = (message, fix) => [{ task: null, example: null, kind: 'missing', file: 'harness.json', message, fix: fix + blockedHint(result.output, [root]) }];
  if (result.timedOut) return finding(`lệnh chạy quá lâu nên đã bị dừng: ${shown}\n${tail}`, 'Chạy lại lệnh này để xem nó kẹt ở đâu.');
  if (problem) {
    return finding(`${problem}. Lệnh "${shown}" thoát mã ${result.code ?? result.error?.code}\n${tail}`,
      'Cấu hình của công cụ chạy phải khai bộ ghi mà check chỉ định: reporter: process.env.HARNESS_EVIDENCE_REPORTER. Nếu output ở trên báo lỗi khác thì sửa lỗi đó trước.');
  }
  if (data.errors.length) return finding(`app không bật được hoặc kịch bản không nạp được: ${data.errors.map((e) => maskSecrets(e)).join('; ')}\n${tail}`, 'Sửa lỗi ở trên. Chạy riêng lệnh mở bản chạy thử để xem đủ log.');
  return [];
}

/** Báo cáo soát để hiện trên trang: { heavyId, reviews: [{ file, text, old, alarms }] }. Việc Nặng dùng soat/<tên>.md có mã; việc thường dùng soat.md trong thư mục việc. */
function reviewsOf(ctx, own) {
  const { heavyId, reviews } = findReviews(ctx, own);
  return { heavyId, reviews: reviews.map((r) => ({ ...r, alarms: r.old ? [] : alarmsOf(r.text) })) };
}

function findReviews(ctx, own) {
  if (ctx.level.heavy && ctx.base.sha) {
    const { id, reports, active } = readReports(ctx);
    // Đã gộp, hay vừa bật mức Nặng, thì luật review không đòi báo cáo, trang cũng không được đòi.
    const exempt = !ctx.launch && (isMerged(ctx) || !declaredBefore(ctx));
    return { heavyId: exempt ? null : id, reviews: reports.map((r) => ({ file: r.file, text: r.text, old: !active.includes(r) })) };
  }
  const text = ctx.read(own);
  return { heavyId: null, reviews: text ? [{ file: own, text, old: isOutdated(ctx, own) }] : [] };
}

/** Kết quả của người soát thứ hai cho đúng bản này để hiện trên trang, hoặc null. Trang chỉ đọc tệp, không bao giờ gọi Codex. */
function secondOf(ctx) {
  const present = ctx.changes.filter((c) => c.status !== 'D' && isSecondFile(c.path)).map((c) => c.path);
  if (!ctx.base.sha || !present.length) return null;
  const { id, codeId } = secondScope(ctx);
  const file = secondFile(id);
  if (!present.includes(file)) return null;
  const { result, problem } = parseResult(ctx.read(file) ?? '');
  if (problem) return { file, problem };
  return result.id === id ? { file, ...result, stale: result.codeId !== codeId } : { file, problem: 'mã ghi trong tệp khác tên tệp' };
}

function writePages({ ctx, tasks, all, dir, findings, outcome, removed }) {
  const out = path.join(ctx.root, dir, RESULT_DIR);
  fs.mkdirSync(out, { recursive: true });
  const at = new Date().toISOString();
  const version = codeVersion(ctx.root);
  const items = outcome?.data?.items ?? [];
  const second = secondOf(ctx);
  const done = new Map(tasks.map((t) => {
    const own = items.filter((i) => i.task === t.name);
    const { html, verdict, passed, alarms } = taskPage({
      ...t, out, screens: ctx.config.evidence.screens, items: own,
      problems: findings.filter((f) => !f.task || f.task === t.name),
      ...reviewsOf(ctx, `${dir}/${t.name}/soat.md`), second,
      run: { at, ...version, command: outcome && maskSecrets(outcome.command), ms: own.length ? own.reduce((n, i) => n + i.ms, 0) : null, tool: outcome?.data?.tool ?? null },
    });
    fs.writeFileSync(path.join(out, `${t.name}.html`), html);
    return [t.name, { verdict, passed, alarms, total: t.examples.length, title: t.title }];
  }));
  const rows = all.filter((name) => done.has(name) || fs.existsSync(path.join(out, `${name}.html`))).map((name) => ({ name, title: name, verdict: null, ...done.get(name) }));
  fs.writeFileSync(path.join(out, 'index.html'), indexPage(rows, { at, removed }));
}

const toReport = (findings) => findings.map(({ file, line, message, fix }) => ({ file, line, message, fix }));
const seconds = (ms) => `${(ms / 1000).toFixed(1)} giây`;

export default {
  id: 'evidence',
  title: 'Bằng chứng chạy thật',
  modes: ['fast', 'full', 'evidence'],
  async run(ctx) {
    const { config: { evidence }, mode, root, task: only } = ctx;
    const files = ctx.files();
    const inDefault = files.filter((p) => taskOf(p, EVIDENCE_DIR).length === 2 && p.endsWith(`/${EXAMPLES}`));
    if (!evidence) {
      if (mode !== 'fast') dropPages(root, EVIDENCE_DIR);
      if (inDefault.length) {
        return { status: 'fail', findings: inDefault.map((file) => ({ file, message: 'có ví dụ nghiệm thu nhưng harness.json chưa khai evidence nên không ví dụ nào được chạy', fix: TWO_STEPS })) };
      }
      if (only) return { status: 'fail', findings: [{ file: 'harness.json', message: `không có việc "${only}": repo này chưa khai evidence`, fix: TWO_STEPS }] };
      return { status: 'not-applicable', reason: 'bằng chứng chạy thật: harness.json không khai evidence' };
    }

    const { dir } = evidence;
    const found = findTasks(files, dir);
    if (mode !== 'fast') dropPages(root, dir, found.names);
    const removed = removedTasks(ctx, dir);
    const notes = [...removed];
    const misplaced = dir === EVIDENCE_DIR ? [] : inDefault.map((file) => ({ task: null, kind: 'missing', file, message: `ví dụ nằm ngoài thư mục đã khai (${dir}) nên không được chạy`, fix: `Dời vào ${dir}/, hoặc sửa evidence.dir.` }));
    const hidden = ctx.staged ? [] : hiddenExamples(root, dir, files);
    if (only && !found.names.includes(only)) {
      return { status: 'fail', notes, findings: [{ file: dir, message: `không có việc "${only}"; đang có: ${found.names.join(', ') || 'chưa có việc nào'}`, fix: 'Gõ đúng tên thư mục của việc.' }] };
    }
    if (!found.names.length && !found.findings.length && !misplaced.length && !hidden.length) {
      return { status: 'not-applicable', notes, reason: `bằng chứng chạy thật: đã khai evidence nhưng chưa có việc nào trong ${dir}` };
    }

    const tasks = (only ? [only] : found.names).map((name) => readTask(ctx, files, dir, name));
    const mine = (f) => !only || !f.task || f.task === only;
    const findings = [...found.findings, ...misplaced, ...hidden, ...reuseFindings(files, ctx.read, dir), ...tasks.flatMap((t) => t.findings)].filter(mine);
    notes.push(...tasks.filter((t) => t.oldName).map((t) => ({ file: t.file, message: `việc này trước đây tên là ${t.oldName}` })));
    notes.push(...tasks.flatMap((t) => t.changes.map((c) => ({ file: t.file, line: c.line, message: `${c.id}: ${c.what}` }))));
    notes.push(...tasks.flatMap((t) => t.edited.map(({ file, message }) => ({ file, message }))));
    if (mode === 'fast') {
      return findings.length ? { status: 'fail', findings: toReport(findings), notes } : { status: 'deferred', reason: `${tasks.length} việc chờ chạy trên app thật`, notes };
    }
    if (git(root, ['check-ignore', '-q', `${dir}/${RESULT_DIR}/x.html`]).code !== 0) {
      notes.push({ file: '.gitignore', message: `thêm dòng ${dir}/${RESULT_DIR}/ để ảnh và trang không vào kho` });
    }

    let outcome = null;
    if (!findings.length) {
      outcome = await runScripts({ root, evidence, tasks: tasks.map((t) => t.name), only });
      const general = runFindings(root, outcome);
      const out = path.join(root, dir, RESULT_DIR);
      if (outcome.data?.unavailable) {
        findings.push({ task: null, example: null, kind: 'missing', message: `Chưa kiểm được: ${outcome.data.unavailable}` });
      } else {
        findings.push(...general);
        if (outcome.data?.items.length || !general.length) findings.push(...judge({ tasks, screens: evidence.screens, data: outcome.data, run: outcome.run, out }));
        if (!findings.length && outcome.result.code !== 0) {
          findings.push({ task: null, example: null, kind: 'missing', file: 'harness.json', message: `mọi ví dụ đạt nhưng lệnh thoát mã ${outcome.result.code}\n${outputExcerpt(outcome.result.output).join('\n')}`, fix: 'Xem output ở trên: có kịch bản hay project khác bị hỏng.' });
        }
      }
    }
    writePages({ ctx, tasks, all: found.names, dir, findings, outcome, removed });
    notes.push(...screenNotes(tasks, outcome?.data?.items ?? []));

    const time = (t) => (outcome?.data?.items ?? []).filter((i) => i.task === t.name).reduce((n, i) => n + i.ms, 0);
    const page = `trang: ${dir}/${RESULT_DIR}/${only ?? 'index'}.html`;
    if (outcome?.data?.unavailable) return { status: 'unchecked', reason: `${outcome.data.unavailable}; ${page}`, notes };
    const reason = [outcome && tasks.map((t) => `${t.name} ${seconds(time(t))}`).join(', '), page].filter(Boolean).join('; ');
    return { status: findings.length ? 'fail' : 'ok', reason, findings: toReport(findings), notes };
  },
};
