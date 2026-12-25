// Tìm và gọi Codex CLI với mọi công cụ bị tắt, rồi đọc lại các sự kiện của nó. Bộ cờ này đã đo với codex-cli 0.178.0:
// không đọc được tệp, không chạy được lệnh, không ra mạng. Vẫn xem lại sự kiện, vì bản sau có thể đổi.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { killTree } from './evidence-run.mjs';
import { runFile } from './run.mjs';
import { SEVERITY } from './second-report.mjs';

const OFF = ['shell_tool', 'apps', 'plugins', 'hooks', 'multi_agent', 'view_image', 'image_generation', 'goals', 'browser_use', 'browser_use_external', 'computer_use', 'tool_suggest', 'remote_plugin'];
/** Bản đã đo bộ cờ ở trên. Đo lại với bản mới rồi mới đổi số này. */
const MEASURED = '0.178.0';
const TIMEOUT_MS =5 * 60 * 1000;
const MAX_OUTPUT = 8 * 1024 * 1024;
const SCRIPT = 'node_modules/@openai/codex/bin/codex.js';

const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
const canRun = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return isFile(f); } catch { return false; } };
const real = (f) => { try { return fs.realpathSync(f); } catch { return f; } };
/** Tính theo chỗ thật, để một lối tắt trong PATH không dẫn về codex nằm trong repo. */
function isInside(root, p) {
  const rel = path.relative(real(root), real(p));
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`);
}
const valueOf = (env, name) => Object.entries(env).find(([k]) => k.toUpperCase() === name)?.[1] ?? '';

/**
 * Tìm codex trong PATH: { file, args }, null khi không có. Bỏ mục tương đối và mục nằm trong repo: codex do chính code đang soát
 * mang theo thì không tin được. Trên Windows lệnh npm là tệp .cmd, phải qua shell mới chạy, nên lấy codex.js cạnh nó.
 */
export function findCodex(env, root, platform = process.platform) {
  for (const raw of valueOf(env, 'PATH').split(path.delimiter)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!path.isAbsolute(dir) || isInside(root, dir)) continue;
    const [plain, exe, script] = ['codex', 'codex.exe', SCRIPT].map((name) => path.join(dir, name));
    if (platform !== 'win32') {
      if (canRun(plain) && !isInside(root, plain)) return { file: plain, args: [] };
    } else if (isFile(exe) && !isInside(root, exe)) return { file: exe, args: [] };
    else if (isFile(path.join(dir, 'codex.cmd')) && isFile(script) && !isInside(root, script)) return { file: process.execPath, args: [script] };
  }
  return null;
}

// Codex không cần gì của dự án. Chỉ đưa biến nó cần để chạy, ra mạng và đăng nhập: kể tên thứ được đưa thì không sót kiểu tên lạ như DB_PASS.
const NEEDED = /^(?:OPENAI_.*|CODEX_.*|PATH|PATHEXT|HOME|HOMEDRIVE|HOMEPATH|USER|USERNAME|LOGNAME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|ALLUSERSPROFILE|PUBLIC|PROGRAMFILES.*|COMMONPROGRAM.*|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|OS|NUMBER_OF_PROCESSORS|PROCESSOR_.*|TEMP|TMP|TMPDIR|SHELL|TERM|LANG|LANGUAGE|LC_.*|TZ|XDG_.*|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_(?:FILE|DIR)|NODE_EXTRA_CA_CERTS)$/i;
const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => NEEDED.test(k)));

/**
 * Tạo một thư mục trống có đường dẫn không mang tên người: Codex gửi kèm đường dẫn thư mục làm việc, mà thư mục tạm của Windows nằm
 * trong thư mục tài khoản. Trong đó không bao giờ có gói code. Không tạo được ở đâu thì đành dùng thư mục tạm.
 */
export function neutralDir() {
  const { username } = os.userInfo();
  const isPersonal = (dir) => {
    const at = real(dir).toLowerCase();
    return at.split(/[\\/]/).includes(username.toLowerCase()) || isInside(os.homedir(), dir);
  };
  const shared = process.platform === 'win32' ? [process.env.ProgramData, `${process.env.SystemDrive ?? 'C:'}\\`] : ['/tmp', '/var/tmp'];
  for (const dir of [os.tmpdir(), ...shared].filter((d) => d && !isPersonal(d))) {
    try { return fs.mkdtempSync(path.join(dir, 'harness-soat-')); } catch { /* không có quyền ghi: thử chỗ kế */ }
  }
  return fs.mkdtempSync(path.join(os.tmpdir(), 'harness-soat-'));
}

export function codexVersion(tool, env) {
  const r = runFile(tool.file, [...tool.args, '--version'], { env: cleanEnv(env), timeoutMs: 30_000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

/** Bản khác bản đã đo có thể có công cụ mới mà bộ cờ này không tắt. Vẫn chạy, vì sự kiện còn được xét, nhưng phải nói ra. */
export const versionRemark = (version) => (/^codex-cli (\S+)$/.exec(version ?? '')?.[1] === MEASURED ? []
  : [`bản Codex trên máy chưa đo với bộ khung này (đã đo ${MEASURED}): có thể có công cụ mới chưa bị tắt`]);

/** Gửi gói chữ qua stdin. cwd là thư mục trống. signal: người dùng bấm dừng. Trả { code, stdout, stderr, timedOut, tooLong, interrupted, error, ms }. */
export function callCodex(tool, { packet, cwd, schema, env, timeoutMs = TIMEOUT_MS, signal = new AbortController().signal }) {
  const args = [...tool.args, 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '--strict-config', '-s', 'read-only',
    '-c', 'approval_policy=never', '-c', 'web_search=disabled', '-c', 'project_doc_max_bytes=0', ...OFF.flatMap((f) => ['--disable', f]),
    '-C', cwd, '--output-schema', schema, '--json', '-'];
  return new Promise((resolve) => {
    const started = Date.now();
    const out = { code: null, stdout: '', stderr: '', timedOut: false, tooLong: false, interrupted: false, error: null };
    const child = spawn(tool.file, args, { cwd, env: cleanEnv(env), windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { out.timedOut = true; killTree(child); }, timeoutMs);
    const onStop = () => { out.interrupted = true; killTree(child); };
    signal.addEventListener('abort', onStop, { once: true });
    const done = (more) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onStop);
      resolve({ ...out, ...more, ms: Date.now() - started });
    };
    for (const name of ['stdout', 'stderr']) {
      child[name].setEncoding('utf8');
      child[name].on('data', (s) => {
        if (out.tooLong) return;
        out[name] += s;
        if (out[name].length > MAX_OUTPUT) { out.tooLong = true; killTree(child); }
      });
    }
    child.stdin.on('error', () => { /* codex thoát sớm: mã thoát sẽ nói */ });
    child.stdin.end(packet);
    child.on('error', (error) => done({ error }));
    child.on('close', (code) => done({ code }));
  });
}

// Loại việc biết chắc là không chạm gì bên ngoài. Loại lạ thì coi là hở: thà báo chưa soát được.
const HARMLESS = ['agent_message', 'reasoning', 'todo_list', 'error'];
// tool_call là loại chung cho mọi công cụ không có loại riêng, kể cả công cụ mới của bản sau, nên phải xem tên.
const HARMLESS_TOOLS = ['wait', 'sleep', 'update_plan'];
const REFUSED = ['failed', 'declined'];

/** Việc Codex không được phép làm, hoặc null. Xét mọi sự kiện, kể cả việc mới bắt đầu: bị dừng giữa chừng thì có thể đã làm rồi. */
function breach(events) {
  const items = events.filter((e) => typeof e.type === 'string' && e.type.startsWith('item.')).map((e) => e.item ?? {});
  for (const { id, type, status, tool } of items) {
    if (HARMLESS.includes(type) || (type === 'tool_call' && HARMLESS_TOOLS.includes(tool))) continue;
    // Sửa tệp bị từ chối là hàng rào còn đứng. Lúc mới bắt đầu thì chưa biết, phải có sự kiện sau của chính nó nói là bị từ chối.
    const refused = REFUSED.includes(status) || (status === 'in_progress' && REFUSED.includes(items.findLast((x) => x.id === id && x.type === type)?.status));
    if (type === 'file_change' && refused) continue;
    const name = type === 'tool_call' && typeof tool === 'string' ? `${type} ${tool}` : String(type);
    return name.replace(/[^\w. -]/g, '').slice(0, 60).trim() || 'không rõ';
  }
  return null;
}

const isText = (v) => typeof v === 'string';
const TEXT_FIELDS = ['file', 'what', 'attacker', 'path', 'missing_control', 'fix'];
const FIELDS = [...TEXT_FIELDS, 'line', 'severity', 'confidence'];
const hasOnly = (v, keys) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

/** Đọc lời cuối; không đúng hẳn lược đồ thì trả null, không nhặt phần dùng được. */
function parseAnswer(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!hasOnly(v, ['findings', 'not_reviewed', 'notes']) || !Array.isArray(v.findings) || !Array.isArray(v.not_reviewed)) return null;
  const good = (f) => hasOnly(f, FIELDS) && TEXT_FIELDS.every((k) => isText(f[k])) && f.what.trim() && f.file.trim()
    && Number.isInteger(f.line) && Object.hasOwn(SEVERITY, f.severity) && ['high', 'medium', 'low'].includes(f.confidence);
  return v.findings.every(good) && v.not_reviewed.every(isText) && isText(v.notes) ? v : null;
}

const CAUSES = [
  [/usage limit|rate limit|quota|too many requests|\b429\b|insufficient credits/i, 'Codex hết hạn mức'],
  [/not logged in|log ?in|sign in|unauthori[sz]ed|authenticat|\b401\b|\b403\b/i, 'Codex chưa đăng nhập hoặc phiên đăng nhập đã hết hạn'],
  [/network|connect|dns|resolve|timed? ?out|offline|\b50[0-4]\b/i, 'Codex mất mạng hoặc máy chủ của nó không trả lời'],
];

/** Trả { answer, tokens } hoặc { problem, detail }. detail là lời gốc của Codex, chỉ để in ra màn hình sau khi che. */
export function judgeRun({ code, stdout, stderr, timedOut, tooLong, interrupted, error }) {
  let garbled = false;
  const events = stdout.split('\n').filter((l) => l.trim()).flatMap((l) => {
    try { const e = JSON.parse(l); if (e !== null && typeof e === 'object') return [e]; } catch { /* đếm ở dưới */ }
    garbled = true;
    return [];
  });
  const opened = breach(events);
  if (opened) return { problem: `hàng rào công cụ đã hở: Codex đã làm việc "${opened}" trong khi mọi công cụ phải tắt; đã bỏ kết quả lần này` };
  if (error) return { problem: `không bật được Codex (${error.code ?? 'lỗi lạ'})` };
  if (interrupted) return { problem: 'Codex bị dừng giữa chừng theo lệnh của người dùng; gói đã được gửi đi' };
  if (timedOut) return { problem: 'Codex chạy quá thời gian cho phép nên đã bị dừng' };
  if (tooLong) return { problem: 'Codex trả lời quá dài nên đã bị dừng' };
  const failed = events.findLast((e) => e.type === 'turn.failed' || e.type === 'error');
  const ended = events.findLast((e) => e.type === 'turn.completed');
  if (code !== 0 || !ended || events.some((e) => e.type === 'turn.failed')) {
    const detail = String(failed?.error?.message ?? failed?.message ?? stderr.trim().split('\n').at(-1) ?? '');
    const known = CAUSES.find(([pattern]) => pattern.test(detail))?.[1];
    return { problem: known ?? (code !== 0 ? `Codex thoát mã ${code}` : 'Codex dừng giữa chừng, không có kết quả'), detail };
  }
  const last = events.findLast((e) => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text;
  const answer = garbled ? null : parseAnswer(last);
  if (!answer) return { problem: 'Codex trả kết quả không đọc được' };
  const tokens = ended.usage?.input_tokens;
  return { answer, tokens: Number.isInteger(tokens) ? tokens : null };
}
