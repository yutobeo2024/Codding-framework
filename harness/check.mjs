#!/usr/bin/env node
// Một lệnh kiểm, chạy giống nhau ở máy và CI. Không dùng thư viện ngoài.
//   node harness/check.mjs --fast      tệp đổi, kể cả chưa git add; không build, không chạy test Postgres
//   node harness/check.mjs --fast --staged   như trên nhưng chỉ bản đã git add, dành cho git hook
//   node harness/check.mjs --full      mọi thứ
//   node harness/check.mjs --evidence [việc]   chỉ chạy ví dụ nghiệm thu trên app thật và dựng trang bằng chứng
//   node harness/check.mjs --launch    chạy --full rồi chấm từng mục trước khi ra mắt, dựng ra-mat.html
//   node harness/check.mjs --second-review   gửi code vừa đổi cho Codex đọc, ghi soat/codex-<mã>.md; chỉ chạy khi có khai secondReview
//   node harness/check.mjs --doctor   tự thử các lớp chặn
//   node harness/check.mjs --validate  chỉ kiểm harness.json
// Cho CI: --ci, --root <repo cần kiểm>, --config <harness.json của nhánh gốc>, --base <commit mốc>
// Mã thoát: 0 xanh, 1 đỏ, 3 chưa kiểm đủ (trên CI là 1).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CONFIG_FILE, EVIDENCE_DIR, parseConfig } from './lib/config.mjs';
import { checkConfigPaths } from './lib/config-paths.mjs';
import { dropPages } from './lib/evidence-run.mjs';
import { BaselineError, folderVersion, git, listChanges, listFiles, listFilesAt, resolveBase, showFile } from './lib/git.mjs';
import { applyExceptions, expiredNotes } from './lib/exceptions.mjs';
import { contentId, declaredBefore, heavyLevel, levelLines, NEW_HEAVY, wholeLines } from './lib/heavy.mjs';
import { EXIT, formatReport, LABEL, NEEDS_REASON, overall } from './lib/report.mjs';
import { EXPECTED_RULES } from './rules/expected.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODES = ['--fast', '--full', '--evidence', '--launch', '--second-review', '--doctor', '--validate'];

export function parseArgs(argv) {
  const opts = { mode: null, task: null, root: process.cwd(), config: null, base: null, ci: false, staged: false };
  const value = (i, name) => {
    if (argv[i + 1] === undefined) throw new Error(`thiếu giá trị cho ${name}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (MODES.includes(a)) {
      if (opts.mode) throw new Error(`chỉ chọn một trong ${MODES.join(', ')}`);
      opts.mode = a.slice(2);
      if (a === '--evidence' && argv[i + 1] && !argv[i + 1].startsWith('--')) opts.task = argv[++i];
    } else if (a === '--ci') opts.ci = true;
    else if (a === '--staged') opts.staged = true;
    else if (a === '--root') opts.root = path.resolve(value(i++, a));
    else if (a === '--config') opts.config = path.resolve(value(i++, a));
    else if (a === '--base') opts.base = value(i++, a);
    else throw new Error(`tham số lạ: ${a}`);
  }
  if (!opts.mode) throw new Error(`cần một trong ${MODES.join(', ')}`);
  if (opts.staged && opts.mode !== 'fast') throw new Error('--staged chỉ đi với --fast');
  return opts;
}

/**
 * Chỉ kiểm harness.json: hình dạng, rồi đường dẫn và nhánh đã khai có thật không (khi root là kho git).
 * CI dùng để báo sớm bản của PR bị hỏng, vì phần kiem đọc bản của nhánh gốc.
 */
export function runValidate({ root, config }) {
  const file = config ?? path.join(root, CONFIG_FILE);
  const parsed = fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : { errors: [`${CONFIG_FILE}: không có tệp`] };
  const errors = [...parsed.errors];
  const notes = [];
  if (!errors.length && isWorkTree(root)) {
    const found = checkConfigPaths({ root, config: parsed.config, files: listFiles(root) });
    errors.push(...found.findings.map((f) => `${f.message}. Cách sửa: ${f.fix}`));
    notes.push(...found.notes.map((n) => n.message));
  }
  const extra = notes.length ? `\nGhi chú:\n${notes.map((n) => `  - ${n}`).join('\n')}` : '';
  return errors.length
    ? { text: `harness.json SAI:\n${errors.map((e) => `  - ${e}`).join('\n')}${extra}`, exitCode: EXIT.red }
    : { text: `harness.json hợp lệ${extra}`, exitCode: EXIT.green };
}

const isWorkTree = (root) => git(root, ['rev-parse', '--is-inside-work-tree']).code === 0;

/** Kết quả kiểm đường dẫn trong harness.json, đứng đầu báo cáo như mục cấu hình. */
function configPathsResult(ctx) {
  let inChange = null;
  try { inChange = JSON.parse(ctx.read(CONFIG_FILE)); } catch { /* không có hoặc hỏng: --validate của thay đổi đó sẽ báo */ }
  const { findings, notes } = checkConfigPaths({
    root: ctx.root, config: ctx.config, files: ctx.files(), baseFiles: ctx.base.sha ? ctx.baseFiles() : [], inChange,
  });
  return { id: 'config', title: 'Đường dẫn trong harness.json', status: findings.length ? 'fail' : 'ok', findings, notes, ms: 0 };
}

/** Nạp mọi tệp trong rules/. Thiếu luật nào so với danh sách mong đợi thì trả vào missing. */
export async function loadRules(dir = path.join(HERE, 'rules')) {
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.mjs') && n !== 'expected.mjs').sort();
  const rules = [];
  for (const n of names) rules.push((await import(pathToFileURL(path.join(dir, n)).href)).default);
  const have = new Set(rules.map((r) => r.id));
  rules.sort((a, b) => EXPECTED_RULES.indexOf(a.id) - EXPECTED_RULES.indexOf(b.id));
  return { rules, missing: EXPECTED_RULES.filter((id) => !have.has(id)) };
}

const problem = (id, title, finding) => ({ id, title, status: 'fail', findings: [finding], notes: [], ms: 0 });

/** staged: chỉ xét bản đã git add. Không có thì xét bản trên đĩa, gồm cả tệp chưa theo dõi. */
export function buildContext({ root, mode, task = null, staged = false, launch = false, ci, config, base }) {
  const changes = listChanges(root, base, staged);
  const readDisk = (p) => {
    // git kể cả kho con và liên kết tới thư mục như một tệp; chúng không có nội dung để đọc, mã nội dung hỏi readFolder.
    const abs = path.join(root, p);
    return fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory() === false ? fs.readFileSync(abs, 'utf8') : null;
  };
  const read = memo((p) => (staged ? showFile(root, '', p) : readDisk(p)));
  return {
    root, mode, task, staged, launch, ci, config, base, changes, read,
    readFolder: memo((p) => folderVersion(root, p)),
    level: heavyLevel({ changes, config, read }),
    files: () => listFiles(root, staged),
    baseFiles: () => listFilesAt(root, base.sha),
    readBase: memo((p) => (base.sha ? showFile(root, base.sha, p) : null)),
  };
}

/** Nhiều luật cùng đọc một tệp; mỗi lần đọc qua git tốn vài chục mili giây nên nhớ lại. */
function memo(fn) {
  const seen = new Map();
  return (key) => {
    if (!seen.has(key)) seen.set(key, fn(key));
    return seen.get(key);
  };
}

/** Luật trả kết quả không hiểu được thì phải đỏ, vì trạng thái lạ mà bỏ qua sẽ thành xanh giả. */
function resultProblem({ status, reason, findings }, mode) {
  if (!Object.hasOwn(LABEL, status ?? '')) return `luật trả trạng thái lạ: ${status}`;
  if ((status === 'fail') !== findings.length > 0) return status === 'fail' ? 'luật ghi là lỗi nhưng không nói lỗi gì' : `luật trả lỗi nhưng lại ghi là ${status}`;
  if (NEEDS_REASON.includes(status) && !reason) return `luật trả ${status} mà không nói lý do`;
  if (status === 'deferred' && mode !== 'fast') return `luật để dành việc cho --full, nhưng đây đã là --${mode}`;
  return null;
}

async function runRule(rule, ctx, shared) {
  const started = Date.now();
  let result;
  if (!rule.modes.includes(ctx.mode)) return null;
  try {
    result = { findings: [], notes: [], ...(await rule.run(ctx)), id: rule.id, title: rule.title };
    const wrong = resultProblem(result, ctx.mode);
    if (wrong) throw new Error(wrong);
  } catch (e) {
    result = problem(rule.id, rule.title, { message: `phép kiểm không chạy được: ${e.message}`, fix: 'Đây là lỗi của bộ khung hoặc của môi trường, không được bỏ qua.' });
  }
  return { ...applyExceptions(result, shared), ms: Date.now() - started };
}

/** Trả { results, text, exitCode }. launch: --full do --launch gọi. now đổi được để test. */
export async function runCheck({ root, mode, task = null, staged = false, launch = false, ci = false, config: configPath = null, base: explicit = null, now = new Date(), rulesDir }) {
  const done = (results, header = []) => {
    const kind = overall(results);
    const exitCode = kind === 'unchecked' && ci ? EXIT.red : EXIT[kind];
    return { results, text: [...header, formatReport(results, { ci })].join('\n'), exitCode };
  };

  // Dừng trước khi chạy được luật nào: trang bằng chứng của lần trước không còn nói đúng về lần này.
  const stop = (results, dir = EVIDENCE_DIR) => {
    if (mode !== 'fast') dropPages(root, dir);
    return done(results);
  };

  const file = configPath ?? path.join(root, CONFIG_FILE);
  if (!fs.existsSync(file)) {
    return stop([problem('config', 'Cấu hình', { file: CONFIG_FILE, message: 'không có tệp cấu hình', fix: 'Chạy init để cài bộ khung.' })]);
  }
  const { config, errors } = parseConfig(fs.readFileSync(file, 'utf8'));
  if (errors.length) {
    return stop([{ ...problem('config', 'Cấu hình', null), findings: errors.map((message) => ({ message })) }]);
  }

  let base;
  try {
    base = resolveBase(root, { mode, mainBranches: config.mainBranches, explicit });
  } catch (e) {
    if (!(e instanceof BaselineError)) throw e;
    return stop([problem('baseline', 'Mốc so sánh', { message: e.message, fix: e.fix })], config.evidence?.dir);
  }

  const { rules, missing } = await loadRules(rulesDir);
  const results = missing.map((id) => problem(id, id, { message: 'thiếu tệp của phép kiểm này trong harness/rules', fix: 'Cài lại bộ khung bằng init.' }));
  const ctx = buildContext({ root, mode, task, staged, launch, ci, config, base });
  results.push(configPathsResult(ctx));
  ctx.results = results; // kết quả các luật đã chạy trước, để luật review biết còn chỗ nào chờ phân xử
  const shared = { exceptions: config.exceptions, touched: new Set(ctx.changes.flatMap((c) => [c.path, c.oldPath]).filter(Boolean)), now };
  for (const rule of rules) {
    const r = await runRule(rule, ctx, shared);
    if (r) results.push(r);
  }
  const expired = expiredNotes(config.exceptions, now);
  if (expired.length) results.push({ id: 'exceptions', title: 'Ngoại lệ', status: 'ok', findings: [], notes: expired, ms: 0 });
  const baseReason = {
    initial: 'repo chưa có mốc, lần này được lấy làm mốc đầu tiên',
    'head-fallback': 'không tính được điểm rẽ khỏi nhánh chính nên chỉ so với commit trước; CI sẽ so đủ',
  }[base.kind];
  if (baseReason) results.push({ id: 'baseline', title: 'Mốc so sánh', status: 'ok', reason: baseReason, findings: [], notes: [], ms: 0 });
  if (launch && base.sha && ctx.level.heavy && !declaredBefore(ctx, config.heavy.mutation ? 'mutation' : null)) {
    results.push({ id: NEW_HEAVY, title: 'Mức Nặng vừa bật', status: 'ok', reason: 'chỉ --launch xét phần này', findings: [], notes: [], ms: 0 });
  }
  return done(results, launch ? [...levelLines(ctx.level, null), ...wholeLines(ctx)] : levelLines(ctx.level, mode === 'full' ? contentId(ctx) : null));
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`Lỗi tham số: ${e.message}`); process.exit(EXIT.red); }
  try {
    const runners = {
      doctor: async () => (await import('./doctor.mjs')).runDoctor(opts),
      launch: async () => (await import('./launch.mjs')).runLaunch({ ...opts, runCheck }),
      'second-review': async () => (await import('./second-review.mjs')).runSecondReview({ ...opts, buildContext }),
      validate: async () => runValidate(opts),
    };
    const { text, exitCode } = await (runners[opts.mode] ?? (() => runCheck(opts)))();
    console.log(text);
    process.exitCode = exitCode;
  } catch (e) {
    console.error(`ĐỎ: phép kiểm bị hỏng giữa chừng: ${e.stack ?? e.message}`);
    process.exitCode = EXIT.red;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
