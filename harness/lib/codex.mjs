// Tìm và gọi Codex CLI với mọi công cụ bị tắt, rồi đọc lại các sự kiện của nó. Bộ cờ này đã đo với codex-cli 0.178.0:
// không đọc được tệp, không chạy được lệnh, không ra mạng. Vẫn xem lại sự kiện, vì bản sau có thể đổi.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { killTree } from './evidence-run.mjs';
import { runFile } from './run.mjs';
import { SEVERITY } from './second-report.mjs';

const OFF = ['shell_tool', 'apps', 'plugins', 'hooks', 'multi_agent', 'view_image', 'image_generation', 'goals', 'browser_use', 'browser_use_external', 'computer_use', 'tool_suggest', 'remote_plugin'];
const TIMEOUT_MS = 5 * 60 * 1000;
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

/** Codex không cần mật khẩu của dự án. Giữ biến của chính nó, vì có người đăng nhập bằng khóa. */
const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => /^(OPENAI|CODEX)_/i.test(k)
  || !/^GIT_|DATABASE|SECRET|PASSWORD|PASSWD|TOKEN|CREDENTIAL|_KEY$/i.test(k)));

export function codexVersion(tool, env) {
  const r = runFile(tool.file, [...tool.args, '--version'], { env: cleanEnv(env), timeoutMs: 30_000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

/** Gửi gói chữ qua stdin. cwd là thư mục trống. Trả { code, stdout, stderr, timedOut, tooLong, error, ms }. */
export function callCodex(tool, { packet, cwd, schema, env, timeoutMs = TIMEOUT_MS }) {
  const args = [...tool.args, 'exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '--strict-config', '-s', 'read-only',
    '-c', 'approval_policy=never', '-c', 'web_search=disabled', '-c', 'project_doc_max_bytes=0', ...OFF.flatMap((f) => ['--disable', f]),
    '-C', cwd, '--output-schema', schema, '--json', '-'];
  return new Promise((resolve) => {
    const started = Date.now();
    const out = { code: null, stdout: '', stderr: '', timedOut: false, tooLong: false, error: null };
    const child = spawn(tool.file, args, { cwd, env: cleanEnv(env), windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { out.timedOut = true; killTree(child); }, timeoutMs);
    const onSignal = () => { killTree(child); process.exit(1); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    const done = (more) => {
      clearTimeout(timer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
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
const HARMLESS = ['agent_message', 'reasoning', 'todo_list', 'error', 'tool_call'];

/** Việc Codex không được phép làm, hoặc null. Nhìn cả việc mới bắt đầu: bị dừng giữa chừng thì có thể đã làm rồi. */
function breach(events) {
  const last = new Map();
  events.filter((e) => typeof e.type === 'string' && e.type.startsWith('item.')).forEach((e, i) => last.set(e.item?.id ?? `?${i}`, e.item ?? {}));
  for (const { type, status, server } of last.values()) {
    if (HARMLESS.includes(type) || (type === 'mcp_tool_call' && server === 'codex')) continue;
    // Sửa tệp bị từ chối là hàng rào còn đứng.
    if (type === 'file_change' && ['failed', 'declined'].includes(status)) continue;
    return String(type).replace(/\W/g, '').slice(0, 40) || 'không rõ';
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
export function judgeRun({ code, stdout, stderr, timedOut, tooLong, error }) {
  let garbled = false;
  const events = stdout.split('\n').filter((l) => l.trim()).flatMap((l) => {
    try { const e = JSON.parse(l); if (e !== null && typeof e === 'object') return [e]; } catch { /* đếm ở dưới */ }
    garbled = true;
    return [];
  });
  const opened = breach(events);
  if (opened) return { problem: `hàng rào công cụ đã hở: Codex đã làm việc "${opened}" trong khi mọi công cụ phải tắt; đã bỏ kết quả lần này` };
  if (error) return { problem: `không bật được Codex (${error.code ?? 'lỗi lạ'})` };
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
