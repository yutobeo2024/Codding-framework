// Chấm từng mục của trang ra mắt. Mỗi mục trả { id, title, part, state, reasons }: state là ok, missing (thiếu),
// unchecked (chưa kiểm được) hay skipped (chủ dự án bỏ qua). Chỗ nào không kiểm được thì nói ra, không tính là đạt.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { scan } from '../rules/secrets.mjs';
import { runTree } from './evidence-run.mjs';
import { git } from './git.mjs';
import { matchGlob } from './glob.mjs';
import { NEW_HEAVY } from './heavy.mjs';
import { parseJUnit, testProblem } from './junit.mjs';
import { maskSecrets, outputExcerpt } from './packages.mjs';
import { comparePersonalData, parsePersonalData, readSchema } from './personal-data.mjs';
import { runFile, runShell } from './run.mjs';

const TEST_ITEMS = {
  'loi-kin': 'Lỗi không lộ đường dẫn tệp hay tên bảng',
  'dau-vao-lon': 'Đầu vào quá lớn bị từ chối',
  'goi-don-dap': 'Gọi dồn dập bị chặn',
  'phien-het-han': 'Phiên hết hạn không dùng được',
  'tieu-de-bao-mat': 'Có tiêu đề bảo mật của trình duyệt',
};
const OWN_ITEMS = {
  'tran-chi-tieu': 'Trần chi tiêu tự ngắt',
  'hai-lop': 'Xác thực hai lớp cho mọi tài khoản quan trọng',
  'khoa-rieng': 'Khóa riêng cho bản thử và bản thật',
  'sao-luu': 'Đã thử khôi phục từ bản sao lưu',
  'nut-dung': 'Biết nút dừng khẩn cấp ở đâu',
};
const MACHINE_ITEMS = {
  'kiem-du': 'Mọi phép kiểm của --full',
  quyen: 'Bảng "ai thấy gì" đủ và đạt',
  'bi-mat': 'Bí mật trong toàn bộ lịch sử code',
  'lo-hong': 'Thư viện không có lỗ hổng nặng đã có bản vá',
  ghim: 'Phiên bản thư viện được ghim',
  ...TEST_ITEMS,
  'du-lieu-ca-nhan': 'Dữ liệu cá nhân đã khai và được duyệt',
};
const TITLES = { ...MACHINE_ITEMS, ...OWN_ITEMS };
export const ITEM_IDS = Object.keys(TITLES);
export const OWN_IDS = Object.keys(OWN_ITEMS);
/** Lộ bí mật và lộ dữ liệu chéo giữa hai người dùng thì không ai bỏ qua được. */
export const LOCKED = ['quyen', 'bi-mat'];

const ok = (...reasons) => ({ state: 'ok', reasons });
const missing = (...reasons) => ({ state: 'missing', reasons });
const unchecked = (...reasons) => ({ state: 'unchecked', reasons });
const sha = (value, size) => createHash('sha256').update(value).digest('hex').slice(0, size);
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const at = (f, line) => `${f}${line ? `:${line}` : ''}`;

const FIRST_LAUNCH = 'Mức Nặng (hoặc phần đo độ mạnh của test) vừa được bật, nên --full chưa xét code có sẵn. '
  + '--launch vẫn xét, vì sau bước này là người dùng thật: phần Nặng phải có test giữ và có người soát. Vì vậy lần đầu có thể đỏ nhiều chỗ, kể cả ở code mẫu vừa cài. '
  + 'Làm theo dòng "Cách sửa" của từng lỗi: thêm test, hoặc để người soát phân xử qua /sdlc:review.';

function full({ exitCode, results }) {
  const names = (status) => results.filter((r) => r.status === status).map((r) => r.title).join(', ');
  if (exitCode === 0) return ok('--full xanh');
  const stricter = results.some((r) => r.id === NEW_HEAVY) && results.some((r) => ['mutation', 'review'].includes(r.id) && ['fail', 'unchecked'].includes(r.status));
  const why = stricter ? [FIRST_LAUNCH] : [];
  return names('fail') ? missing(`đang đỏ: ${names('fail')}`, ...why) : unchecked(`chưa kiểm được: ${names('unchecked')}`, ...why);
}

function permissions({ results }) {
  const r = results.find((x) => x.id === 'permissions');
  if (r?.status === 'ok') return ok(r.reason ?? 'đã thử từng ô trên app thật');
  if (r?.status === 'unchecked') return unchecked(r.reason);
  return missing(r?.status === 'fail' ? 'bảng quyền đang đỏ, xem kết quả --full' : 'chưa khai heavy.permissions trong harness.json nên chưa ai thử người này có xem được dữ liệu của người kia không');
}

function secrets({ root, words }) {
  if (runFile('gitleaks', ['version']).missing) return unchecked('máy chưa có gitleaks');
  if (git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).code !== 0) return unchecked('repo chưa có commit nào');
  if (git(root, ['rev-parse', '--is-shallow-repository']).stdout.trim() === 'true') return unchecked('bản tải nông, không có đủ lịch sử; chạy git fetch --unshallow');
  let leaks;
  // Lời lỗi của gitleaks do scan cắt ngắn; vẫn không đưa ra trang, để chắc chắn không có giá trị nào lọt theo.
  try { leaks = scan(root, ['git', '--log-opts=--full-history --all']); } catch { return unchecked('gitleaks bị lỗi khi đọc lịch sử, chạy riêng "gitleaks git" để xem'); }
  const own = ['.gitleaks.toml', '.gitleaksignore'].filter((f) => fs.existsSync(path.join(root, f)));
  const loose = own.length ? [`Repo có ${own.join(', ')}: chỗ được miễn ở đó không hiện ở đây, người phải xem`] : [];
  const byCode = new Map();
  for (const l of leaks) {
    const code = sha(JSON.stringify([l.commit, l.file, l.line, l.type]), 10);
    byCode.set(code, { ...l, count: (byCode.get(code)?.count ?? 0) + 1 });
  }
  const open = [...byCode].filter(([code]) => !words.rotated.has(code));
  if (open.length) {
    return missing('Coi như đã lộ: đổi khóa mới và hủy khóa cũ ở nơi cấp, rồi chủ dự án ghi mã chỗ lộ kèm ngày vào ra-mat.md. Chắc chắn là khóa giả thì miễn đúng chỗ đó trong .gitleaks.toml, tệp canh gác nên người sẽ xem.',
      ...open.map(([code, l]) => `${at(l.file, l.line)}, loại ${l.type}, commit ${l.commit.slice(0, 8)}${l.count > 1 ? `, ${l.count} khóa trên dòng này, đổi hết rồi mới ghi` : ''} [mã ${code}]`), ...loose);
  }
  return ok(byCode.size ? `${byCode.size} chỗ từng lộ đều đã đổi khóa` : 'không thấy bí mật nào ở mọi nhánh', ...loose);
}

const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies'];
const LOCKS = { 'pnpm-lock.yaml': 'pnpm', 'package-lock.json': 'npm', 'npm-shrinkwrap.json': 'npm', 'yarn.lock': 'yarn' };
const dirOf = (f) => path.posix.dirname(f);
const packageFiles = (files) => files.filter((f) => path.posix.basename(f) === 'package.json');
const dependenciesOf = (text) => DEPENDENCIES.flatMap((k) => Object.entries(parse(text)?.[k] ?? {}));

/** Đọc kết quả audit. Trả { fixable, unfixed } gồm các gói mức cao trở lên; null khi không phải một kết quả đủ. */
export function readAudit(tool, stdout) {
  const data = parse(stdout);
  const list = tool === 'pnpm' ? data?.advisories : data?.vulnerabilities;
  if (!list || typeof list !== 'object' || data.error) return null;
  const serious = Object.values(list).filter((v) => ['high', 'critical'].includes(v.severity));
  const isFixable = (v) => (tool === 'pnpm' ? Boolean(v.patched_versions) && v.patched_versions !== '<0.0.0' : Boolean(v.fixAvailable));
  const names = (items) => [...new Set(items.map((v) => `${v.module_name ?? v.name} (${v.severity})`))];
  return { fixable: names(serious.filter(isFixable)), unfixed: names(serious.filter((v) => !isFixable(v))) };
}

const runAudit = (tool, cwd) => runShell(`${tool} audit --json`, { cwd, timeoutMs: 2 * 60 * 1000 });

function vulnerabilities({ root, tracked, read, audit = runAudit }) {
  const locks = tracked.filter((f) => LOCKS[path.posix.basename(f)]);
  if (!locks.length) {
    if (!packageFiles(tracked).length) return unchecked('repo không có package.json, máy chưa biết tra thư viện của loại repo này');
    return packageFiles(tracked).some((f) => dependenciesOf(read(f)).length) ? unchecked('không có lockfile trong git nên không biết bản nào đang dùng') : ok('repo không dùng thư viện nào');
  }
  const bad = [];
  const unknown = [];
  const notes = [];
  for (const file of locks) {
    const tool = LOCKS[path.posix.basename(file)];
    if (tool === 'yarn') { unknown.push(`${file}: máy chưa biết tra lockfile của yarn`); continue; }
    const found = readAudit(tool, audit(tool, path.join(root, dirOf(file))).stdout);
    if (!found) { unknown.push(`${file}: ${tool} audit không trả kết quả, có thể do không có mạng`); continue; }
    if (found.fixable.length) bad.push(`${file}: đã có bản vá mà chưa nâng: ${found.fixable.join(', ')}`);
    if (found.unfixed.length) notes.push(`${file}: chưa có bản vá: ${found.unfixed.join(', ')}`);
  }
  if (bad.length) return missing(...bad, ...unknown, ...notes);
  return unknown.length ? unchecked(...unknown, ...notes) : ok('không có lỗ hổng mức cao trở lên đã có bản vá', ...notes);
}

/** Vì sao một phiên bản khai như vậy là chưa ghim; null là được. */
function looseSpec(raw) {
  let spec = String(raw).trim();
  if (spec.startsWith('npm:')) { const i = spec.lastIndexOf('@'); spec = i > 4 ? spec.slice(i + 1) : ''; }
  const isGit = /^(?:git[+:@]|github:|gitlab:|bitbucket:|gist:|https?:\/\/(?:www\.)?(?:github|gitlab|bitbucket)\.)|\.git(?:#|$)|^[\w-][\w.-]*\/[\w.-]+(?:#|$)/i.test(spec);
  if (isGit) return /#[0-9a-f]{7,40}$/i.test(spec) || /\/[0-9a-f]{40}(?:\.tar\.gz|\.zip)?$/i.test(spec) ? null : 'là địa chỉ git không kèm mã commit';
  return spec.split('||').some((s) => /^(?:|\*|x|[a-z][\w-]*)$/i.test(s.trim())) ? 'nhận bất cứ bản nào' : null;
}

/** Lockfile ở thư mục cha có gồm package này không. */
function covers(lock, text, dir) {
  const from = path.posix.relative(dirOf(lock), dir) || '.';
  if (from === '.') return true;
  if (LOCKS[path.posix.basename(lock)] === 'npm') return Object.hasOwn(parse(text)?.packages ?? {}, from);
  if (LOCKS[path.posix.basename(lock)] === 'pnpm') return text.split(/\r?\n/).some((l) => l.trim().replace(/^'(.*)':$/, '$1:') === `${from}:` && /^ {2}\S/.test(l));
  return true;
}

/** files: tệp đang có trong git. Trả danh sách câu, rỗng là đã ghim hết. */
export function pinProblems(files, read) {
  const out = [];
  const locks = files.filter((f) => LOCKS[path.posix.basename(f)]);
  for (const file of packageFiles(files)) {
    if (!parse(read(file))) { out.push(`${file}: không đọc được`); continue; }
    const list = dependenciesOf(read(file));
    if (!list.length) continue;
    const dir = dirOf(file);
    const above = locks.filter((l) => dirOf(l) === '.' || dir === dirOf(l) || dir.startsWith(`${dirOf(l)}/`));
    if (!above.some((l) => covers(l, read(l) ?? '', dir))) out.push(`${file}: không có lockfile nào trong git gồm package này`);
    for (const [name, spec] of list) if (looseSpec(spec)) out.push(`${file}: ${name} ghi "${maskSecrets(String(spec))}", ${looseSpec(spec)}`);
  }
  const catalog = files.includes('pnpm-workspace.yaml') ? read('pnpm-workspace.yaml') ?? '' : '';
  for (const m of catalog.matchAll(/^\s+(['"]?)([@\w./-]+)\1:\s*(['"]?)(\*|latest)\3\s*$/gm)) out.push(`pnpm-workspace.yaml: ${m[2]} ghi "${m[4]}", nhận bất cứ bản nào`);
  return out;
}

function pinned({ tracked, read }) {
  if (!packageFiles(tracked).length) return unchecked('repo không có package.json, máy chưa biết xem ghim phiên bản của loại repo này');
  const problems = pinProblems(tracked, read);
  return problems.length ? missing(...problems) : ok('có lockfile trong git, không có phiên bản thả nổi');
}

/** Chạy lệnh test đã khai một lần. Trả { tests } hoặc { problem }. */
async function runTests({ root, launch }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-ra-mat-'));
  const out = path.join(dir, 'junit.xml');
  const quoted = `"${out.replaceAll('\\', '/')}"`;
  const command = launch.command.replaceAll('"{out}"', quoted).replaceAll('{out}', quoted);
  // Không đưa địa chỉ cơ sở dữ liệu thật cho test.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DATABASE_URL|GIT_(DIR|INDEX_FILE|WORK_TREE|PREFIX))$/i.test(k)));
  try {
    const r = await runTree(command, { cwd: root, env, timeoutMs: 15 * 60 * 1000 });
    const shown = maskSecrets(launch.command);
    if (r.timedOut) return { problem: `lệnh "${shown}" chạy quá 15 phút` };
    if (!fs.existsSync(out)) return { problem: [`lệnh "${shown}" thoát mã ${r.code ?? r.error?.code} mà không ghi báo cáo`, ...outputExcerpt(r.output)].join('\n') };
    const tests = parseJUnit(fs.readFileSync(out, 'utf8'));
    return tests ? { tests } : { problem: `lệnh "${shown}" ghi báo cáo không phải JUnit` };
  } finally {
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
    fs.rmdirSync(dir);
  }
}

async function provenByTests({ root, config: { launch } }) {
  const declared = Object.keys(TEST_ITEMS).filter((id) => launch?.tests[id]);
  const outcome = declared.length ? await runTests({ root, launch }) : null;
  return Object.fromEntries(Object.keys(TEST_ITEMS).map((id) => {
    if (!declared.includes(id)) return [id, missing(`chưa khai test chứng minh: thêm launch.tests["${id}"] trong harness.json`)];
    if (outcome.problem) return [id, missing(outcome.problem)];
    const problem = testProblem(outcome.tests, launch.tests[id]);
    return [id, problem ? missing(problem) : ok(`test "${launch.tests[id]}" xanh`)];
  }));
}

function personalData({ config, files, read, words }) {
  const file = config.heavy?.personalData;
  if (!file) return missing('chưa khai heavy.personalData trong harness.json, nên chưa biết app giữ dữ liệu gì của khách');
  const text = read(file);
  if (text === null) return missing(`không có tệp ${file}`);
  const { rows, errors } = parsePersonalData(text);
  if (errors.length) return missing(...errors.map((e) => `${at(file, e.line)}: ${e.message}`));
  if (!config.migrations.length) return unchecked('harness.json không khai migrations nên máy không biết app có những bảng nào');
  const byName = (a, b) => a.localeCompare(b, 'en', { numeric: true });
  const sql = config.migrations.flatMap((m) => files.filter((f) => matchGlob(f, m.files)).sort(byName));
  const { tables, unknown } = readSchema([...new Set(sql)].map((f) => ({ file: f, text: read(f) ?? '' })));
  const problems = comparePersonalData(rows, tables);
  const id = sha(text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').normalize('NFC'), 16);
  const blind = unknown.map((u) => `${at(u.file, u.line)}: ${u.message}`);
  if (problems.length) return missing(...problems, ...blind);
  if (blind.length) return unchecked(...blind);
  if (!tables.size) return unchecked('không đọc được bảng nào từ các tệp migration');
  return words.approved.has(id) ? ok(`${tables.size} bảng đã khai đủ, chủ dự án duyệt ngày ${words.approved.get(id)}`)
    : missing(`đã khai đủ ${tables.size} bảng nhưng bản này chưa được duyệt. Chủ dự án đọc ${file}, thấy đúng thì ghi mã nội dung ${id} kèm ngày vào ra-mat.md`);
}

/** input: { root, config, results, exitCode, words, files, tracked, read, audit }. */
export async function launchItems(input) {
  const { words } = input;
  const found = {
    'kiem-du': full(input), quyen: permissions(input), 'bi-mat': secrets(input), 'lo-hong': vulnerabilities(input), ghim: pinned(input),
    ...(await provenByTests(input)),
    'du-lieu-ca-nhan': personalData(input),
    ...Object.fromEntries(OWN_IDS.map((id) => [id, words.done.has(id) ? ok(`chủ dự án ghi đã làm ngày ${words.done.get(id)}`) : missing('chủ dự án chưa ghi ngày vào ra-mat.md')])),
  };
  return ITEM_IDS.map((id) => {
    const item = { id, title: TITLES[id], part: OWN_IDS.includes(id) ? 'own' : 'machine', ...found[id] };
    const skip = words.skipped.get(id);
    if (!skip || item.state === 'ok') return item;
    return { ...item, state: 'skipped', reasons: [`chủ dự án bỏ qua ngày ${skip.date}: ${skip.reason}`, ...item.reasons] };
  });
}
