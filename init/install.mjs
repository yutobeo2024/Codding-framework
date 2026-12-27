// Dựng kế hoạch cài: danh sách thao tác, chỗ phải dừng, lưu ý, việc phải làm tay. Không ghi gì ở đây.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MAX_LINES, EVIDENCE_DIR, parseConfig } from '../core/lib/config.mjs';
import { findTool, hopelessTypeScript } from '../core/lib/depcruise.mjs';
import { git } from '../core/lib/git.mjs';
import { RECORD_FILE } from '../core/lib/installed.mjs';
import { runFile } from '../core/lib/run.mjs';
import { VERSION, buildConfig, configDifferences } from './config.mjs';
import { InitError, detectRepo, filesOverLimit, readJson, readText, withExtraFiles } from './detect.mjs';
import { sharedHooksDir } from './git-hook.mjs';
import { KNOWN, hasScanner, measureKnown, rootsOf } from './known.mjs';
import { chooseEvidence, evidenceNotes, resultDir, sampleTask, specs, tsconfigAdvice } from './evidence.mjs';
import { HEAVY_DIRS, chooseHeavy, heavyNotes, rebuiltPaths, reportAdvice, reviewNotes, setupDir } from './heavy.mjs';
import { claudeBlock, mergeJson, printJson, putBlock, putIgnore, putReleaseAge, subtractJson } from './merge.mjs';
import { digest, forBranch, harnessState, hasHarnessFiles, recordedWorkflow, unsavedHarness, workflowPath, workflowState } from './ownership.mjs';
import { releaseNotes } from './release.mjs';

export const RECORD = RECORD_FILE;
export const SETTINGS = '.claude/settings.json';

const ADD_DEV = { npm: 'npm install -D', pnpm: 'pnpm add -D', yarn: 'yarn add -D', bun: 'bun add -d' };
const sameText = (a, b) => a?.replaceAll('\r\n', '\n') === b?.replaceAll('\r\n', '\n');

const isUtf8 = (bytes) => {
  try { return !new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).includes('\0'); } catch { return false; }
};

/** Một thao tác ghi tệp; trả null khi nội dung đã đúng, kể cả khi chỉ khác kiểu xuống dòng. */
export function fileOp(root, file, content, reason, executable) {
  const abs = path.resolve(root, file);
  const bytes = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
  const before = bytes && bytes.toString('utf8');
  if (sameText(before, content)) return null;
  // content dựng từ chữ đã đọc: đọc sai mã chữ thì ghi lại là hỏng chữ có dấu của người dùng, không lấy lại được.
  if (bytes && !isUtf8(bytes)) {
    const inside = path.relative(root, abs);
    throw new InitError(`${inside.startsWith('..') || path.isAbsolute(inside) ? abs : inside.replaceAll('\\', '/')} không lưu bằng mã chữ UTF-8 (có thể là ANSI hay UTF-16) nên sửa vào thì chữ có dấu sẽ hỏng. Mở tệp, lưu lại bằng UTF-8 rồi chạy lại; init chưa ghi gì.`);
  }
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

const cannotScan = (why) => `${why}. Trên CI, ranh giới chưa quét được tính là đỏ, nên cài lúc này thì PR nào cũng đỏ. Xử lý xong thì chạy lại init. Chưa xử lý được thì tự viết harness.json và để trống featureRoots, browserRoots, serverRoots, rồi chạy lại: khi đó ranh giới chưa được kiểm`;

/** Chưa cài công cụ quét nhưng đã biết cài vào cũng không đọc được: nói ngay, không đợi tới CI. */
function unfitTypeScript(root, config) {
  const version = hopelessTypeScript(root, config);
  return version && `chưa bản dependency-cruiser nào đọc được TypeScript ${version}. Đổi sang TypeScript 6 (~6.0), hoặc từ 7.1`;
}

/** Đo vi phạm ranh giới có từ trước rồi đưa vào kế hoạch. Trả các thư mục đã đo, để lưu vào installed.json. */
async function knownViolations(root, kit, facts, config, plan, record) {
  const { measured, added, list, error } = await measureKnown({ root, kit, config, measured: record?.measured });
  // harness.json tự viết trước khi cài vẫn là cài lần đầu; bản cài rất cũ không có bản ghi thì đã có tệp trong harness/.
  const first = !record && !hasHarnessFiles(root);
  if (error && first && hasScanner(root, config)) {
    plan.blockers.push(cannotScan(error));
  } else if (error && hasScanner(root, config)) {
    plan.notes.push(`CHƯA đo được vi phạm ranh giới đang có: ${error}. Xử lý xong thì chạy lại init trước khi commit harness.json.`);
  } else if (error) {
    const manager = facts.manager.name;
    const declared = [...facts.packages, facts.rootPackage].some((p) => p?.deps['dependency-cruiser']);
    (first ? plan.blockers : plan.manual).push(`chưa cài dependency-cruiser nên chưa đo được vi phạm ranh giới đang có. Chạy: ${declared ? `${manager} install` : `${ADD_DEV[manager]} dependency-cruiser@18`}, rồi chạy lại init${first ? '' : ' trước khi commit harness.json'}`);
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
  const lackingIn = (file) => {
    const text = readText(root, file) ?? '';
    return [...(/(?<!\.)harness/.test(text) ? [] : ['harness']), ...(config.heavy ? HEAVY_DIRS.filter((d) => !text.includes(d)) : [])];
  };
  const why = 'không soi code của bộ khung và bản chép tạm';
  const lacking = eslint ? lackingIn(eslint) : [];
  if (lacking.length) plan.manual.push(`${eslint}: thêm { ignores: [${lacking.map((d) => `'${d}/**'`).join(', ')}] } để ESLint ${why}`);
  const oxlint = facts.files.find((f) => /^(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s)$/.test(f)) ?? (facts.rootPackage?.deps.oxlint && '.oxlintrc.json');
  const open = oxlint ? lackingIn(oxlint) : [];
  if (open.length) plan.manual.push(`${oxlint}: thêm "ignorePatterns": [${open.map((d) => `"${d}/**"`).join(', ')}] để oxlint ${why}`);
  if (config.packages.some((p) => p.format) && !readText(root, '.prettierignore')?.includes('harness')) plan.manual.push('nếu lệnh format là Prettier: thêm dòng harness/ vào .prettierignore');
}

/** Ghi máy kiểm, xóa tệp bản cũ. Tệp nào không chắc là của init và còn nguyên thì đưa vào chỗ phải dừng. */
function coreOps(root, kit, record, plan) {
  const next = new Map(kit.core.map((f) => [f.path, f.content]));
  const stale = (record?.files ?? []).filter((f) => !next.has(f));
  // Tệp sắp bị thay hay xóa; bản trên đĩa đã đúng nội dung mới thì không mất gì.
  const touched = [...next.keys(), ...stale].map((file) => ({ file, state: harnessState(root, record, file) }))
    .filter(({ file, state }) => state !== 'absent' && !sameText(readText(root, file), next.get(file)));
  const list = (...states) => touched.filter((t) => states.includes(t.state)).map((t) => t.file);
  const isUnsaved = list('unsure').length ? unsavedHarness(root) : () => false;
  if (list('edited').length) plan.blockers.push(`${list('edited').join(', ')}: đã bị sửa so với bản init ghi, cài tiếp thì mất phần sửa đó. Chép phần cần giữ ra ngoài harness/, xóa đúng các tệp này rồi chạy lại, init sẽ ghi bản mới. Nếu do Prettier hay công cụ định dạng khác thì thêm dòng harness/ vào .prettierignore, không thì lần sau lại dừng`);
  // Bản cài cũ không lưu mã: tệp chưa vào git thì ghi đè là mất hẳn, dù có thể chẳng ai sửa gì.
  const unknown = list('unsure').filter(isUnsaved);
  if (unknown.length) plan.blockers.push(`${unknown.join(', ')}: bản cài trước chưa lưu mã nên init chưa biết có ai sửa các tệp này không, mà chúng chưa nằm trong git. Lưu lại bằng "git add -f harness" rồi "git commit", sau đó chạy lại; phần sửa nếu có thì còn trong git`);
  if (list('foreign').length) plan.blockers.push(`${list('foreign').join(', ')}: trùng tên với tệp của bộ khung nhưng không có trong ${RECORD} nên không biết của ai. Đổi tên hoặc dời ra ngoài harness/ rồi chạy lại`);
  const guessed = list('unsure').filter((f) => !isUnsaved(f));
  if (guessed.length) plan.notes.push(`Bản cài trước chưa lưu mã của từng tệp nên init không biết bạn có tự sửa tệp nào trong số này không: ${guessed.join(', ')}. Xem lại bằng git diff trước khi commit.`);

  plan.ops.push(...kit.core.map((f) => fileOp(root, f.path, f.content, 'máy kiểm')));
  for (const p of stale.filter((f) => fs.existsSync(path.join(root, f)))) {
    plan.ops.push({ path: path.resolve(root, p), action: 'delete', reason: 'tệp của bản bộ khung cũ, bản này không còn dùng' });
  }
}

/** Ghi CI của bộ khung. Trả [{ name, hash }] để lưu: hash là của bản init ghi, kể cả khi người dùng đã sửa tệp sau đó. */
function workflowOps(root, kit, record, plan) {
  const [branch] = plan.config.mainBranches;
  plan.ownWorkflows = [];
  return kit.workflows.map((w) => {
    const file = workflowPath(w.name);
    const content = forBranch(w.content, branch);
    const state = workflowState(root, record, w.name, branch);
    const written = { name: w.name, hash: digest(content) };
    if (['ours', 'edited'].includes(state)) plan.ownWorkflows.push(file);
    if (['absent', 'ours'].includes(state) || sameText(readText(root, file), content)) {
      plan.ops.push(fileOp(root, file, content, 'CI của bộ khung'));
      return written;
    }
    if (state === 'edited') {
      const hash = recordedWorkflow(record, w.name);
      if (hash === written.hash) plan.notes.push(`${file}: bạn đã sửa tệp này, init giữ nguyên.`);
      else plan.manual.push(`${file}: bạn đã sửa tệp này nên init giữ nguyên và CHƯA đưa bản mới vào. Muốn nhận bản mới: đổi tên tệp, chạy lại init, rồi chép phần sửa của bạn sang`);
      return { name: w.name, hash };
    }
    plan.blockers.push(`${file}: repo đã có tệp trùng tên mà init không nhận ra là bản mình ghi. Tệp của bạn thì đổi tên; tệp của bộ khung mà bạn đã sửa thì chép phần sửa ra chỗ khác rồi xóa nó. Sau đó chạy lại`);
    return written;
  });
}

export async function planInstall(root, kit) {
  let facts = detectRepo(root);
  const plan = { facts, ops: [], blockers: [], notes: [...facts.manager.notes], manual: [], config: null };
  const currentText = readText(root, 'harness.json');
  const record = readJson(root, RECORD);
  if (currentText === null && !record && hasHarnessFiles(root)) {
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
    // Nhưng công cụ đã cài mà không hợp phiên bản thì vẫn phải dừng. Chưa cài thì đã có dòng nhắc cài ở trên.
    if (!example.reason) {
      measured = rootsOf(plan.config);
      const { reason } = hasScanner(root, plan.config) ? findTool(root, plan.config) : { reason: unfitTypeScript(root, plan.config) };
      if (reason) plan.blockers.push(`${cannotScan(reason)}. Khi đó tính năng mẫu cũng không được chép, nên bỏ luôn các mục exampleFeature, evidence, heavy, migrations trong bản in kèm theo`);
    } else if (!plan.blockers.length) measured = await knownViolations(root, kit, facts, plan.config, plan, null);
  } else {
    const { config, errors } = parseConfig(currentText);
    if (errors.length) {
      plan.blockers.push(...errors.map((e) => `${e}. Sửa harness.json rồi chạy lại`));
      return plan;
    }
    plan.config = config;
    plan.notes.push(...configDifferences(config, buildConfig(facts).config));
    measured = await knownViolations(root, kit, facts, config, plan, record);
  }

  coreOps(root, kit, record, plan);
  const settings = settingsOps(root, kit, record, plan);
  const workflows = workflowOps(root, kit, record, plan);
  // hashes đi song song với files. Không ghi mã ngay sau tên tệp: "secrets.mjs": "<mã>" thì gitleaks tưởng là khóa.
  const written = { version: VERSION, files: kit.core.map((f) => f.path), hashes: kit.core.map((f) => digest(f.content)), workflows, settings, measured };
  plan.ops.push(fileOp(root, RECORD, `${JSON.stringify(written, null, 2)}\n`, 'ghi lại phần đã thêm và thư mục đã đo, để gỡ ra hay chạy lại không đụng phần của bạn'));
  plan.ops.push(fileOp(root, 'CLAUDE.md', putBlock(readText(root, 'CLAUDE.md'), claudeBlock(plan.config.exampleFeature, sampleTask(plan.config, facts.files, kit))), 'cách chạy check và chỗ có tính năng mẫu, nằm giữa hai dấu mốc'));
  const rebuilt = [...(plan.config.evidence ? [resultDir(plan.config)] : []), ...rebuiltPaths(plan.config)];
  const ignore = putIgnore(readText(root, '.gitignore'), rebuilt);
  if (ignore) plan.ops.push(fileOp(root, '.gitignore', ignore, 'không commit thứ máy dựng lại mỗi lần kiểm'));
  const common = { config: plan.config, upgradeFrom: record, addDev: ADD_DEV[facts.manager.name] };
  plan.notes.push(...evidenceNotes({ ...common, evidence: kit.evidence, reason: evidence.reason }));
  plan.notes.push(...heavyNotes({ ...common, root, facts, heavy: kit.heavy, reason: heavy.reason }));
  plan.notes.push(...releaseNotes({ facts, config: plan.config }));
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
