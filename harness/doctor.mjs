// --doctor: tự thử các lớp chặn bằng vi phạm giả. Không sửa gì trong repo của người dùng.
// Luật deny do chính Claude Code khớp, script không tự thử được, nên chỉ nói "đã khai báo, chưa thử thật".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CONFIG_FILE, parseConfig } from './lib/config.mjs';
import { copyDir } from './lib/copy-dir.mjs';
import { EXIT } from './lib/report.mjs';
import { runFile } from './lib/run.mjs';

const HOOK = 'git-push-gate.mjs';
const SETTINGS = '.claude/settings.json';
const WANTED = JSON.parse(fs.readFileSync(new URL('./hooks/permissions.json', import.meta.url), 'utf8'));

const ok = (text) => ({ ok: true, text });
const bad = (text, fix) => ({ ok: false, text, fix });

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } // undefined: có tệp nhưng hỏng
}

/** Môi trường sạch: bỏ biến GIT_* để lệnh git thử không trỏ nhầm về repo thật. */
function cleanEnv(extra = {}) {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), ...extra };
}

function checkHook(root, settings, main) {
  const groups = (settings.hooks?.PreToolUse ?? []).map((g) => ({ matcher: g.matcher ?? '', hook: (g.hooks ?? []).find((h) => JSON.stringify(h).includes(HOOK)) })).filter((g) => g.hook);
  const fix = `Chạy lại init để cài lại hook trong ${SETTINGS}.`;
  const out = [];
  for (const tool of ['Bash', 'PowerShell']) {
    const group = groups.find((g) => g.matcher.split('|').includes(tool));
    if (!group) { out.push(bad(`Hook git push chưa khai cho ${tool}`, fix)); continue; }
    const { command, args, onFailure } = group.hook;
    if (onFailure !== 'block') out.push(bad(`Hook git push (${tool}) thiếu "onFailure": "block", hook hỏng thì lệnh vẫn chạy`, fix));
    if (group.hook.if) out.push(bad(`Hook git push (${tool}) có điều kiện "if", chỉ lọc gần đúng nên sót lệnh`, fix));
    if (!Array.isArray(args)) { out.push(bad(`Hook git push (${tool}) không khai "args", đường dẫn có dấu cách sẽ hỏng`, fix)); continue; }

    const call = (input) => runFile(command, args.map((a) => a.replaceAll('${CLAUDE_PROJECT_DIR}', root)), {
      cwd: root, timeoutMs: 30000, env: cleanEnv({ CLAUDE_PROJECT_DIR: root }),
      input: typeof input === 'string' ? input : JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd: root }),
    }).code;
    const cases = [
      [{ command: `git push origin HEAD:${main}` }, 2, `đẩy vào ${main}`],
      [{ command: 'git status; git push --force origin harness-doctor' }, 2, 'ép đẩy trong lệnh ghép'],
      [{ command: 'git push origin --delete harness-doctor' }, 2, 'xóa nhánh'],
      [{ command: 'git -c alias.harness-doctor=push harness-doctor --force' }, 2, 'ép đẩy qua alias'],
      [{ command: 'git commit -an -m doctor' }, 2, 'commit bỏ qua bước kiểm'],
      [{ command: 'git commit -m "bỏ cờ -n"' }, 0, 'chữ -n trong thông điệp'],
      ['không phải JSON', 2, 'đầu vào hỏng'],
      [{ command: 'git push -u origin harness-doctor' }, 0, 'đẩy nhánh riêng'],
      [{ command: `git commit -m "git push origin ${main}"` }, 0, 'chữ git push trong thông điệp'],
    ];
    const wrong = cases.filter(([input, want]) => call(input) !== want);
    out.push(wrong.length
      ? bad(`Hook git push (${tool}) sai ở: ${wrong.map(([, want, label]) => `${label} (phải ${want ? 'chặn' : 'cho qua'})`).join(', ')}`, fix)
      : ok(`Hook git push (${tool}): ${cases.length} lệnh giả, chặn và cho qua đúng`));
  }
  return out;
}

function checkRules(settings) {
  const missing = (kind) => WANTED[kind].filter((r) => !(settings.permissions?.[kind] ?? []).includes(r));
  const deny = missing('deny');
  const ask = missing('ask');
  return [
    deny.length
      ? bad(`Thiếu ${deny.length} luật deny: ${deny.join(', ')}`, `Chạy lại init để bổ sung ${SETTINGS}.`)
      : ok(`Luật deny: đủ ${WANTED.deny.length} luật, đã khai báo, chưa thử thật`),
    ask.length
      ? bad(`Thiếu ${ask.length} luật ask: ${ask.join(', ')}`, `Chạy lại init để bổ sung ${SETTINGS}.`)
      : ok(`Luật ask: đủ ${WANTED.ask.length} luật, đã khai báo, chưa thử thật`),
  ];
}

/** Chế độ quyền và công tắc tắt hook, đọc từ ba nơi khai. Chỉ lấy đúng hai trường này. */
function checkMode(root, home) {
  const out = [];
  const modes = [];
  for (const [label, file] of [[SETTINGS, path.join(root, SETTINGS)], ['.claude/settings.local.json', path.join(root, '.claude/settings.local.json')],
    ['settings.json của người dùng', path.join(home, '.claude', 'settings.json')]]) {
    const s = readJson(file);
    if (s === undefined) out.push(bad(`${label} không phải JSON hợp lệ`, 'Sửa lại tệp này.'));
    if (s?.permissions?.defaultMode) modes.push(`${s.permissions.defaultMode} (${label})`);
    if (s?.disableAllHooks) out.push(bad(`${label} đặt disableAllHooks, mọi hook bị tắt`, 'Bỏ dòng disableAllHooks.'));
  }
  out.push(ok(`Chế độ quyền khai trong settings: ${modes.join('; ') || 'không khai, tức là hỏi trước khi làm'}. Cờ lúc mở Claude Code có thể đổi chế độ, script không thấy được`));
  return out;
}

/**
 * Xóa cả cây thư mục. Không dùng fs.rmSync đệ quy: đã gặp trên Windows, Node 25.3, đường dẫn có dấu
 * tiếng Việt thì nó không xóa gì mà cũng không báo lỗi. Tệp trong .git là chỉ đọc nên phải mở quyền ghi rồi mới xóa được.
 */
function removeTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { removeTree(p); continue; } // lối tắt (symlink, junction) không tính là thư mục nên không đi vào
    try { fs.unlinkSync(p); } catch { fs.chmodSync(p, 0o666); fs.unlinkSync(p); }
  }
  fs.rmdirSync(dir);
}

/** Commit thử trên bản clone tạm: một commit lành phải qua, một commit có tệp quá dài phải bị chặn. */
function checkPreCommit(root, config) {
  const fix = 'Chạy lại init để cài pre-commit. Hook của git không đi theo khi clone.';
  const env = cleanEnv({ GIT_LFS_SKIP_SMUDGE: '1' });
  const run = (cwd, ...args) => runFile('git', args, { cwd, env });
  const must = (cwd, ...args) => {
    const r = run(cwd, ...args);
    if (r.code !== 0) throw new Error(`git ${args[0]}: ${r.stderr.trim().split('\n').pop()}`);
    return r.stdout.trim();
  };
  const hooks = path.resolve(root, must(root, 'rev-parse', '--git-path', 'hooks'));
  if (!fs.existsSync(path.join(hooks, 'pre-commit'))) return [bad(`Chưa có pre-commit ở ${hooks}`, fix)];

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-doctor-'));
  const clone = path.join(temp, 'repo');
  must(temp, 'clone', '-q', root, clone);
  // Chép phần bộ khung và hook đang ở đĩa, vì có thể chưa commit. Hook nằm trong repo (husky) thì giữ đúng chỗ.
  const top = fs.realpathSync.native(must(root, 'rev-parse', '--show-toplevel'));
  const inside = path.relative(top, fs.realpathSync.native(hooks));
  const tracked = inside && !inside.startsWith('..') && !path.isAbsolute(inside) && !inside.startsWith('.git');
  const hooksCopy = path.join(clone, tracked ? inside : path.join('.git', 'hooks'));
  copyDir(hooks, hooksCopy);
  for (const name of ['harness', '.husky']) {
    if (fs.existsSync(path.join(root, name))) copyDir(path.join(root, name), path.join(clone, name));
  }
  // Chỉ thử dây nối và luật dựa trên git: bản clone không có node_modules nên bỏ lệnh kiểu, lint, test.
  const trial = { version: config.version, profile: 'none', packages: [], mainBranches: config.mainBranches, maxLines: config.maxLines };
  fs.writeFileSync(path.join(clone, CONFIG_FILE), JSON.stringify(trial, null, 2));
  for (const [k, v] of [['user.name', 'harness doctor'], ['user.email', 'doctor@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) must(clone, 'config', k, v);
  must(clone, 'checkout', '-q', '-B', config.mainBranches[0]);
  must(clone, 'add', '-A', '-f', 'harness', CONFIG_FILE);
  must(clone, '-c', `core.hooksPath=${path.join(temp, 'khong-co-hook')}`, 'commit', '-q', '--allow-empty', '-m', 'doctor');
  must(clone, 'config', 'core.hooksPath', hooksCopy);

  const tryCommit = (file, content) => {
    fs.writeFileSync(path.join(clone, file), content);
    must(clone, 'add', '-f', file);
    const r = run(clone, 'commit', '-q', '-m', 'doctor');
    return { passed: r.code === 0, out: r.stdout + r.stderr };
  };
  const good = tryCommit('harness-doctor.md', 'một tệp lành\n');
  const long = tryCommit('harness-doctor.ts', 'export {};\n'.repeat(config.maxLines.limit + 1));
  const where = `Bản clone thử ở ${temp}, xem xong thì xóa được`;
  if (!good.passed) return [bad(`pre-commit chặn cả commit lành: ${good.out.trim().split('\n').slice(0, 3).join(' / ')}. ${where}`, 'Chạy "node harness/check.mjs --fast" để xem lỗi đầy đủ.')];
  if (long.passed) return [bad(`pre-commit cho qua một tệp quá dài (${config.maxLines.limit + 1} dòng). ${where}`, fix)];
  if (!long.out.includes('harness-doctor.ts')) return [bad(`pre-commit chặn nhưng không phải vì tệp vi phạm. ${where}`, 'Chạy "node harness/check.mjs --fast" để xem lỗi đầy đủ.')];
  // Đạt thì dọn bản clone, hỏng thì giữ để người xem. Thư mục do mkdtemp vừa tạo nên xóa không đụng gì của người dùng.
  let kept = '';
  try { removeTree(temp); } catch { kept = `. Không dọn được bản clone thử ở ${temp}`; }
  return [ok(`pre-commit: commit lành qua, commit vi phạm bị chặn${kept}`)];
}

/** home đổi được để test. */
export async function runDoctor({ root, home = os.homedir() }) {
  const file = path.join(root, CONFIG_FILE);
  const { config, errors } = fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : { config: null, errors: ['không có tệp'] };
  const settings = readJson(path.join(root, SETTINGS));
  const results = [];
  const step = (label, fn) => { try { results.push(...fn()); } catch (e) { results.push(bad(`${label}: không thử được (${e.message})`, 'Sửa lỗi này rồi chạy lại --doctor.')); } };

  results.push(errors.length ? bad(`${CONFIG_FILE}: ${errors[0]}`, 'Chạy "node harness/check.mjs --validate" để xem đủ lỗi.') : ok(`${CONFIG_FILE} hợp lệ`));
  if (!settings) results.push(bad(`${SETTINGS} ${settings === null ? 'không có' : 'không phải JSON hợp lệ'}`, 'Chạy lại init.'));
  else {
    if (config) step('Hook git push', () => checkHook(root, settings, config.mainBranches[0]));
    results.push(...checkRules(settings));
  }
  step('Chế độ quyền', () => checkMode(root, home));
  if (config) step('pre-commit', () => checkPreCommit(root, config));

  const failed = results.filter((r) => !r.ok).length;
  const lines = results.flatMap((r) => [`  ${r.ok ? 'đạt' : 'LỖI'}: ${r.text}`, ...(r.fix ? [`    Cách sửa: ${r.fix}`] : [])]);
  return {
    text: ['Tự thử các lớp chặn:', ...lines, '  ghi chú: hook cần Claude Code từ 2.1.295 để "onFailure" có tác dụng', '',
      `KẾT QUẢ: ${failed ? `ĐỎ, ${failed} chỗ hỏng` : 'XANH'}`].join('\n'),
    exitCode: failed ? EXIT.red : EXIT.green,
  };
}
