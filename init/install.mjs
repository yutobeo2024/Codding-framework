// Dựng kế hoạch cài: danh sách thao tác, chỗ phải dừng, lưu ý, việc phải làm tay. Không ghi gì ở đây.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MAX_LINES, EVIDENCE_DIR, parseConfig } from '../core/lib/config.mjs';
import { git } from '../core/lib/git.mjs';
import { runFile } from '../core/lib/run.mjs';
import { VERSION, buildConfig, configDifferences } from './config.mjs';
import { detectRepo, filesOverLimit, readJson, readText, withExtraFiles } from './detect.mjs';
import { sharedHooksDir } from './git-hook.mjs';
import { KNOWN, hasScanner, measureKnown, rootsOf } from './known.mjs';
import { chooseEvidence, evidenceNotes, resultDir, sampleTask, specs, tsconfigAdvice } from './evidence.mjs';
import { HEAVY_DIRS, chooseHeavy, heavyNotes, rebuiltPaths, reportAdvice, reviewNotes, setupDir } from './heavy.mjs';
import { claudeBlock, mergeJson, printJson, putBlock, putIgnore, putReleaseAge, subtractJson } from './merge.mjs';

export const RECORD = 'harness/installed.json';
export const SETTINGS = '.claude/settings.json';

const ADD_DEV = { npm: 'npm install -D', pnpm: 'pnpm add -D', yarn: 'yarn add -D', bun: 'bun add -d' };
const sameText = (a, b) => a?.replaceAll('\r\n', '\n') === b?.replaceAll('\r\n', '\n');

/** Một thao tác ghi tệp; trả null khi nội dung đã đúng, kể cả khi chỉ khác kiểu xuống dòng. */
export function fileOp(root, file, content, reason, executable) {
  const abs = path.resolve(root, file);
  const before = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
  if (sameText(before, content)) return null;
  return { path: abs, action: before === null ? 'create' : 'update', content, reason, ...(executable ? { executable } : {}) };
}

const place = (dir) => (dir === '.' ? 'gốc repo' : dir);

/** Tính năng mẫu chỉ dành cho repo mới đã có đủ gói. Trả { files, reason }. */
function chooseExample(root, facts, kit) {
  const { example } = kit;
  if (!facts.isNew) return { files: [], reason: `repo đang chạy (${facts.sourceCount} tệp nguồn) nên không chèn code mẫu` };
  if (facts.packages.length !== 1 || facts.packages[0].dir !== '.') return { files: [], reason: 'repo không phải dạng một package ở gốc nên không chép tính năng mẫu' };
  const lacking = example.requires.filter((n) => !facts.packages[0].deps[n]);
  if (lacking.length) return { files: [], reason: `không chép tính năng mẫu vì repo chưa có ${lacking.join(', ')}` };
  const clash = example.files.filter((f) => fs.existsSync(path.join(root, f.path)));
  if (clash.length) return { files: [], reason: `không chép tính năng mẫu vì repo đã có ${clash.map((f) => f.path).join(', ')}, mà mẫu phải chép đủ mới chạy` };
  if (!facts.packages[0].tsconfigReal) return { files: [], reason: 'không chép tính năng mẫu vì tsconfig của repo chưa có compilerOptions dùng được' };
  return { files: example.files, reason: null };
}

/** Đo vi phạm ranh giới có từ trước rồi đưa vào kế hoạch. Trả các thư mục đã đo, để lưu vào installed.json. */
async function knownViolations(root, kit, facts, config, plan, record) {
  const { measured, added, list, error } = await measureKnown({ root, kit, config, measured: record?.measured });
  if (error && hasScanner(root, config)) {
    plan.notes.push(`CHƯA đo được vi phạm ranh giới đang có: ${error}. Xử lý xong thì chạy lại init trước khi commit harness.json.`);
  } else if (error) {
    const manager = facts.manager.name;
    const declared = [...facts.packages, facts.rootPackage].some((p) => p?.deps['dependency-cruiser']);
    (record ? plan.manual : plan.blockers).push(`chưa cài dependency-cruiser nên chưa đo được vi phạm ranh giới đang có. Chạy: ${declared ? `${manager} install` : `${ADD_DEV[manager]} dependency-cruiser`}, rồi chạy lại init${record ? ' trước khi commit harness.json' : ''}`);
  } else if (list) {
    plan.notes.push(`Ranh giới trong code: ${added} vi phạm có từ trước, ghi vào danh sách, chỉ chặn vi phạm mới.`);
    plan.ops.push(fileOp(root, KNOWN, `${JSON.stringify(list, null, 2)}\n`, `${added} vi phạm ranh giới có từ trước`));
  } else if (added === 0 && (config.featureRoots.length || config.browserRoots.length)) {
    plan.notes.push('Ranh giới trong code: 0 vi phạm có từ trước.'); // chỉ khai serverRoots thì chưa luật nào quét, không nói gì
  }
  return measured;
}

function settingsOps(root, kit, record, plan) {
  const before = readText(root, SETTINGS);
  // Mục bản cũ của bộ khung đã thêm mà bản này không còn thì bỏ; mục người dùng tự có không nằm trong record.
  const stale = subtractJson(record?.settings, kit.settings);
  const cleaned = subtractJson(readJson(root, SETTINGS) ?? undefined, stale);
  const { value, added, conflicts } = mergeJson(cleaned, kit.settings);
  const owned = mergeJson(subtractJson(record?.settings, stale), added ?? {}).value;
  for (const c of conflicts) plan.notes.push(`${SETTINGS}: giữ ${c} của bạn, khác với bản của bộ khung.`);
  const changed = added !== undefined || stale !== undefined;
  if (changed || before === null) plan.ops.push(fileOp(root, SETTINGS, printJson(value, before), 'luật quyền và hook của bộ khung, mục sẵn có giữ nguyên'));
  return owned;
}

function pnpmOps(root, facts, plan) {
  const { name, version } = facts.manager;
  const file = 'pnpm-workspace.yaml';
  const hint = {
    npm: 'npm từ 11.10: thêm "min-release-age=7" vào .npmrc',
    yarn: 'yarn từ 4.10: đặt npmMinimalAgeGate: "7d" trong .yarnrc.yml',
    bun: 'bun từ 1.3: đặt minimumReleaseAge = 604800 ở mục [install] của bunfig.toml',
    pnpm: 'pnpm từ 10.16: đặt minimumReleaseAge: 10080 trong pnpm-workspace.yaml',
  }[name];
  const text = readText(root, file);
  const [major, minor] = (version ?? '').split('.').map(Number);
  // Bản pnpm cũ báo lỗi khi tệp này không có mục packages, nên chỉ tạo mới khi biết chắc phiên bản.
  if (name !== 'pnpm' || (text === null && !(major > 10 || (major === 10 && minor >= 16)))) {
    plan.notes.push(`Nên chờ 7 ngày mới nhận bản mới của gói. ${hint}.`);
    return;
  }
  const next = putReleaseAge(text);
  if (next !== null) plan.ops.push(fileOp(root, file, next, 'chờ 7 ngày mới nhận bản mới của gói'));
}

/** Công cụ soi cả gốc repo sẽ soi luôn harness/ theo luật của repo và đỏ oan. Không tự sửa cấu hình của người dùng. */
function lintAdvice(root, facts, config, plan) {
  if (!config.packages.some((p) => p.path === '.')) return;
  const eslint = facts.files.find((f) => /^eslint\.config\.[cm]?[jt]s$/.test(f));
  const text = eslint && (readText(root, eslint) ?? '');
  const lacking = eslint ? [...(/(?<!\.)harness/.test(text) ? [] : ['harness']), ...(config.heavy ? HEAVY_DIRS.filter((d) => !text.includes(d)) : [])] : [];
  if (lacking.length) plan.manual.push(`${eslint}: thêm { ignores: [${lacking.map((d) => `'${d}/**'`).join(', ')}] } để ESLint không soi code của bộ khung và bản chép tạm`);
  if (config.packages.some((p) => p.format) && !readText(root, '.prettierignore')?.includes('harness')) plan.manual.push('nếu lệnh format là Prettier: thêm dòng harness/ vào .prettierignore');
}

const forBranch = (text, branch) => text.replace(/^(\s*branches:\s*)\[\s*["']?main["']?\s*\]/gm, (_, head) => `${head}[${/^[\w./-]+$/.test(branch) ? branch : JSON.stringify(branch)}]`);

export async function planInstall(root, kit) {
  let facts = detectRepo(root);
  const plan = { facts, ops: [], blockers: [], notes: [...facts.manager.notes], manual: [], config: null };
  const currentText = readText(root, 'harness.json');
  const record = readJson(root, RECORD);
  if (currentText === null && !record && facts.files.some((f) => f.startsWith('harness/'))) {
    plan.blockers.push('repo đã có thư mục harness/ không phải của bộ khung; đổi tên thư mục đó rồi chạy lại');
    return plan;
  }

  let measured;
  let evidence = { files: [], config: null, reason: null };
  let heavy = evidence;
  if (currentText === null) {
    const example = chooseExample(root, facts, kit);
    if (example.reason) plan.notes.push(`Tính năng mẫu: ${example.reason}. Khi có tính năng viết tốt thì điền đường dẫn vào exampleFeature rồi chạy lại init.`);
    else {
      evidence = chooseEvidence(root, facts, kit);
      heavy = chooseHeavy(root, facts, kit);
      facts = withExtraFiles(facts, root, [...example.files, ...evidence.files, ...heavy.files]);
      plan.ops.push(...example.files.map((f) => fileOp(root, f.path, f.content, 'tính năng mẫu')));
      plan.ops.push(...evidence.files.map((f) => fileOp(root, f.path, f.content, 'bằng chứng mẫu')));
      plan.ops.push(...heavy.files.map((f) => fileOp(root, f.path, f.content, 'mẫu của mức Nặng')));
      const tools = [...kit.example.devDependencies, ...(evidence.config ? kit.evidence.devDependencies : []), ...(heavy.config ? kit.heavy.devDependencies : [])];
      const lacking = tools.filter((d) => !facts.packages[0].deps[d.name]);
      if (lacking.length) plan.manual.push(`cài công cụ cho tính năng mẫu: ${ADD_DEV[facts.manager.name]} ${specs(lacking)}`);
      const advice = tsconfigAdvice(root, facts, [...(evidence.config ? [EVIDENCE_DIR] : []), ...(heavy.config ? [setupDir(heavy.config)] : [])]);
      if (advice) plan.manual.push(advice);
    }
    const built = buildConfig(facts, example.reason ? {} : { exampleFeature: kit.example.feature, evidence: evidence.config, heavy: heavy.config });
    plan.config = built.config;
    plan.notes.push(...built.notes, ...facts.rootNotes);
    if (!facts.mainBranch.sure) plan.notes.push(`Chưa chắc nhánh chính, tạm ghi "${facts.mainBranch.name}" vào mainBranches; kiểm lại.`);
    for (const m of built.missing) {
      plan.blockers.push(`thiếu lệnh ${m.kind} ở ${place(m.dir)}${m.rejected.length ? ` (script ${m.rejected.join(', ')})` : ''}. Đề xuất thêm vào scripts của package.json: ${m.proposal}`);
    }
    if (!built.missing.length) {
      const { errors } = parseConfig(JSON.stringify(built.config));
      plan.blockers.push(...errors.map((e) => `chưa dựng được harness.json hợp lệ: ${e}`));
    }
    plan.ops.push(fileOp(root, 'harness.json', `${JSON.stringify(built.config, null, 2)}\n`, 'repo tự khai'));
    // Vừa chép mẫu thì chưa có gì để đo: mẫu đã sạch, và tệp của nó chưa nằm trên đĩa.
    if (!example.reason) measured = rootsOf(plan.config);
    else if (!plan.blockers.length) measured = await knownViolations(root, kit, facts, plan.config, plan, null);
  } else {
    const { config, errors } = parseConfig(currentText);
    if (errors.length) {
      plan.blockers.push(...errors.map((e) => `${e}. Sửa harness.json rồi chạy lại`));
      return plan;
    }
    plan.config = config;
    plan.notes.push(...configDifferences(config, buildConfig(facts).config));
    measured = await knownViolations(root, kit, facts, config, plan, record ?? {});
  }

  plan.ops.push(...kit.core.map((f) => fileOp(root, f.path, f.content, 'máy kiểm')));
  const current = new Set(kit.core.map((f) => f.path));
  for (const p of (record?.files ?? []).filter((f) => !current.has(f) && fs.existsSync(path.join(root, f)))) {
    plan.ops.push({ path: path.resolve(root, p), action: 'delete', reason: 'tệp của bản bộ khung cũ, bản này không còn dùng' });
  }
  const settings = settingsOps(root, kit, record, plan);
  plan.ops.push(fileOp(root, RECORD, `${JSON.stringify({ version: VERSION, files: [...current], settings, measured }, null, 2)}\n`, 'ghi lại phần đã thêm và thư mục đã đo, để gỡ ra hay chạy lại không đụng phần của bạn'));
  plan.ops.push(...kit.workflows.map((w) => fileOp(root, `.github/workflows/${w.name}`, forBranch(w.content, plan.config.mainBranches[0]), 'CI của bộ khung')));
  plan.ops.push(fileOp(root, 'CLAUDE.md', putBlock(readText(root, 'CLAUDE.md'), claudeBlock(plan.config.exampleFeature, sampleTask(plan.config, facts.files, kit))), 'cách chạy check và chỗ có tính năng mẫu, nằm giữa hai dấu mốc'));
  const rebuilt = [...(plan.config.evidence ? [resultDir(plan.config)] : []), ...rebuiltPaths(plan.config)];
  const ignore = putIgnore(readText(root, '.gitignore'), rebuilt);
  if (ignore) plan.ops.push(fileOp(root, '.gitignore', ignore, 'không commit thứ máy dựng lại mỗi lần kiểm'));
  const common = { config: plan.config, upgradeFrom: record, addDev: ADD_DEV[facts.manager.name] };
  plan.notes.push(...evidenceNotes({ ...common, evidence: kit.evidence, reason: evidence.reason }));
  plan.notes.push(...heavyNotes({ ...common, root, facts, heavy: kit.heavy, reason: heavy.reason }));
  plan.notes.push(...reviewNotes(plan.config));
  pnpmOps(root, facts, plan);
  plan.ops.push(...kit.gitHookOperations(root).map((o) => fileOp(root, o.path, o.content, 'chạy check --fast --staged trước khi commit', o.executable)));
  plan.ops = plan.ops.filter(Boolean);
  const shared = sharedHooksDir(root);
  if (shared) {
    plan.manual.push(`git ở đây đang dùng thư mục hook chung cho nhiều repo (${shared}), init không sửa chỗ đó nên repo này CHƯA được kiểm trước khi commit. Muốn kiểm: chạy "git config core.hooksPath .git/hooks" trong repo này rồi chạy lại init; khi đó hook chung không còn chạy ở repo này`);
  }

  lintAdvice(root, facts, plan.config, plan);
  plan.manual.push(...reportAdvice(root, plan.config));
  const maxLines = { ...DEFAULT_MAX_LINES, ...plan.config.maxLines };
  plan.tooLong = { limit: maxLines.limit, files: filesOverLimit(root, facts.files, maxLines) };
  if (runFile('gitleaks', ['version']).missing) plan.manual.push('cài gitleaks để dò bí mật ngay tại máy (Windows: winget install Gitleaks.Gitleaks). Chưa cài thì mục này là "CHƯA KIỂM", chờ CI');
  const ignored = git(root, ['check-ignore', '-z', '--stdin'], { input: plan.ops.map((o) => path.relative(root, o.path).replaceAll('\\', '/')).filter((p) => !p.startsWith('..') && !p.startsWith('.git/')).join('\0') });
  for (const p of ignored.stdout.split('\0').filter(Boolean)) plan.notes.push(`${p} đang bị .gitignore nên sẽ không vào kho và CI không thấy; sửa .gitignore.`);
  return plan;
}
