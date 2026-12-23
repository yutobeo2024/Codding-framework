// --second-review: chỗ DUY NHẤT của bộ khung gửi code ra ngoài. Đưa phần vừa đổi cho Codex đọc, ghi kết quả vào soat/codex-<mã>.md.
// Không soát được vì bất cứ lý do gì cũng ghi là "chưa soát được", không bao giờ ghi như thể đã đọc và không thấy gì.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { callCodex, codexVersion, findCodex, judgeRun, neutralDir, versionRemark } from './lib/codex.mjs';
import { CONFIG_FILE, parseConfig } from './lib/config.mjs';
import { BaselineError, git, resolveBase } from './lib/git.mjs';
import { secondFile } from './lib/heavy.mjs';
import { maskSecrets } from './lib/packages.mjs';
import { removeTree } from './lib/remove-tree.mjs';
import { EXIT } from './lib/report.mjs';
import { isMerged } from './lib/review-report.mjs';
import { buildPacket, TEXTS } from './lib/second-packet.mjs';
import { formatResult, KEEP, NOTE, oneLine, parseResult, SEVERITY, STATE } from './lib/second-report.mjs';
import { leakLines, ScanError } from './lib/second-scan.mjs';
import { consentProblem, mergedReason, secondScope } from './lib/second-scope.mjs';

const MAX_FINDINGS = 50;
const HIDDEN = '(đã che: nghi là bí mật)';
const HOW_TO_ALLOW = 'Bật nghĩa là cho phép gửi code vừa đổi sang OpenAI, nên chủ dự án quyết: khai nó trong một PR riêng, chủ dự án gộp vào nhánh chính, rồi thay đổi sau đó mới dùng được.';
const EMAIL = /[^\s@<>"']+@[^\s@<>"']+/g;

/** Lời của Codex đã ép về một dòng và che bí mật: [chữ] → [chữ]. */
function sealAll(dir, texts) {
  const flat = texts.map((t) => maskSecrets(oneLine(t)));
  const leaked = new Set(leakLines(dir, 'tra-loi', flat.join('\n')));
  return flat.map((t, i) => (leaked.has(i + 1) ? HIDDEN : t));
}

/** Chỗ Codex chỉ ra có nằm trong thứ đã đưa cho nó không. */
function placeOf(sent, { file, line }) {
  const name = file.replaceAll('\\', '/').replace(/^\.\//, '').normalize('NFC');
  const known = [...sent.keys()].find((f) => f.normalize('NFC') === name);
  return known && line >= 1 && line <= sent.get(known) ? `${known}:${line}` : `${file}:${line} (không có thật trong phần đã đưa)`;
}

const DETAILS = [['Ai làm được', 'attacker'], ['Đường đi', 'path'], ['Thiếu gì', 'missing_control'], ['Hướng sửa', 'fix']];

function readAnswer(dir, id, sent, { findings, not_reviewed: skipped, notes }) {
  const order = Object.keys(SEVERITY);
  const kept = [...findings].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, MAX_FINDINGS);
  const extra = [...skipped.slice(0, MAX_FINDINGS).map((s) => ['Tự nói chưa đọc hết: ', s]), ...(notes.trim() ? [[NOTE, notes]] : [])];
  const raw = [...kept.flatMap((f) => [placeOf(sent, f), f.what, ...DETAILS.map(([, key]) => f[key])]), ...extra.map(([, text]) => text)];
  const safe = raw.length ? sealAll(dir, raw) : [];
  const step = 2 + DETAILS.length;
  return {
    findings: kept.map((f, i) => {
      const [place, what, ...rest] = safe.slice(i * step, (i + 1) * step);
      const code = createHash('sha256').update(JSON.stringify([id, i, f.file, f.line, f.what])).digest('hex').slice(0, 10);
      // Chữ chỉ gồm ký tự ẩn thì ép xong còn rỗng; vẫn phải giữ nghi ngờ đó lại.
      return { code, severity: f.severity, place: place || HIDDEN, what: what || '(không có chữ đọc được)', details: DETAILS.map(([label], n) => [label, rest[n]]).concat([['Mức chắc', { high: 'cao', medium: 'vừa', low: 'thấp' }[f.confidence]]]) };
    }),
    extra: safe.slice(kept.length * step).map((text, i) => `${extra[i][0]}${text}`),
    remarks: [
      ...(findings.length > kept.length ? [`còn ${findings.length - kept.length} nghi ngờ nhẹ hơn không ghi vào đây`] : []),
      ...(skipped.length ? ['Codex tự nói có chỗ chưa đọc hết'] : []),
    ],
    reason: skipped.length && !findings.length ? 'Codex tự nói có chỗ chưa đọc hết' : null,
  };
}

/** Đã che gì trước khi gửi: tệp nào, mấy chỗ, không bao giờ kèm giá trị. Chia nhóm vì mỗi lời chỉ dài một dòng. */
function maskRemarks(masked) {
  const groups = [];
  for (let i = 0; i < masked.length; i += 8) groups.push(masked.slice(i, i + 8));
  return groups.map((g) => `đã che chỗ nghi là mật khẩu trước khi gửi, con số là mấy chỗ: ${g.map((m) => `${m.file} (${m.count})`).join(', ')}. Mật khẩu thật thì phải đổi. Máy che theo cách viết hay gặp nên vẫn có thể sót chỗ khác`);
}

/** Dựng gói, quét, gọi, đọc. Trả phần thay đổi được của kết quả; reason có chữ là chưa soát được. */
async function review(ctx, scope, dir, { env, timeoutMs, scanTimeoutMs, limit, signal }) {
  const packet = buildPacket(ctx, scope, dir, limit);
  const { unsent } = packet;
  const before = maskRemarks(packet.masked);
  const stop = (reason, more = {}) => ({ reason, unsent, remarks: before, ...more });
  if (!packet.sent.size) return stop('không có tệp nào đưa được cho Codex');
  let leaks;
  try { leaks = leakLines(dir, 'gui', packet.text, scanTimeoutMs); } catch (e) {
    if (!(e instanceof ScanError)) throw e;
    return stop(`${e.message}; chưa gửi gì`);
  }
  if (leaks.length) return stop(`gói có chỗ nghi là bí mật ở ${[...new Set(leaks.map((l) => packet.fileAt(l) ?? 'phần đầu gói'))].join(', ')}; chưa gửi gì`);

  const tool = findCodex(env, ctx.root);
  if (!tool) return stop('máy chưa cài Codex CLI, hoặc không thấy nó trong PATH');
  const version = codexVersion(tool, env);
  before.push(...versionRemark(version));
  // Bấm Ctrl+C lúc đang quét: để tín hiệu kịp tới rồi mới quyết có gửi không.
  await new Promise((resolve) => { setImmediate(resolve); });
  if (signal?.aborted) return stop('bị dừng giữa chừng; chưa gửi gì', { version });
  const place = neutralDir();
  let run;
  let dirty;
  try {
    const cwd = path.join(place, 'trong');
    fs.mkdirSync(cwd);
    run = await callCodex(tool, { packet: packet.text, cwd, schema: path.join(TEXTS, 'schema.json'), env, timeoutMs, signal });
    // Thư mục này phải còn trống: có gì trong đó là Codex đã ghi được tệp, dù sự kiện không nói.
    dirty = fs.readdirSync(cwd).length > 0;
  } finally { removeTree(place); }
  const judged = judgeRun(run);
  const facts = { version, ms: run.ms, tokens: judged.tokens ?? null };
  if (dirty) return stop('hàng rào công cụ đã hở: có tệp lạ trong thư mục trống đã giao cho Codex; đã bỏ kết quả lần này', facts);
  if (judged.problem) return stop(judged.problem, { ...facts, detail: judged.detail });
  const answer = readAnswer(dir, scope.id, packet.sent, judged.answer);
  return { unsent, ...facts, ...answer, remarks: [...before, ...answer.remarks] };
}

function show(file, result) {
  const left = result.unsent.length ? ['Chưa đưa cho Codex:', ...result.unsent.map((u) => `  - ${u}`)] : [];
  return [
    `NGƯỜI SOÁT THỨ HAI: ${result.state}${result.reason ? `, ${result.reason}` : ''}`,
    ...(result.findings.length ? ['Lời của Codex, chưa kiểm chứng:', ...result.findings.map((f) => `  - [mã ${f.code}] ${f.severity}, ${f.place}: ${f.what}`)] : []),
    ...result.notes.map((n) => `Codex ghi chú, chưa kiểm chứng: ${n}`),
    ...result.remarks.map((r) => `Lưu ý: ${r}`), ...left,
    `Đã ghi ${file}. ${KEEP}`,
  ];
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/** buildContext do check.mjs đưa vào, vì nạp ngược lại tệp đang chạy thì hai bên chờ nhau. env, limit và hai hạn giờ chỉ để test. */
export async function runSecondReview({ root, ci = false, config: configPath = null, base: explicit = null, buildContext, env = process.env, timeoutMs, scanTimeoutMs, limit, now = new Date() }) {
  const red = (text) => ({ text: `ĐỎ: ${text}`, exitCode: EXIT.red });
  const quiet = (text) => ({ text: `BỎ QUA, không gửi gì: ${text}`, exitCode: EXIT.green });
  if (ci || /^(1|true)$/i.test(env.CI ?? '') || env.GITHUB_ACTIONS) return red('--second-review chỉ chạy tại máy, không chạy trên CI. Chưa gửi gì.');
  if (configPath || explicit) return red(`--second-review không nhận ${configPath ? '--config' : '--base'}: lời cho phép gửi code chỉ đọc từ ${CONFIG_FILE} đã nằm ở nhánh chính. Chưa gửi gì.`);
  const file = path.join(root, CONFIG_FILE);
  const { config, errors } = fs.existsSync(file) ? parseConfig(fs.readFileSync(file, 'utf8')) : { errors: [`${CONFIG_FILE}: không có tệp`] };
  if (errors.length) return red(`${errors.join('\n')}\nChưa gửi gì.`);
  if (!config.secondReview) return red(`${CONFIG_FILE} không khai "secondReview": { "tool": "codex" }. ${HOW_TO_ALLOW} Chưa gửi gì.`);

  let base;
  try { base = resolveBase(root, { mode: 'full', mainBranches: config.mainBranches }); } catch (e) {
    if (!(e instanceof BaselineError)) throw e;
    return red(`${e.message} ${e.fix} Chưa gửi gì.`);
  }
  if (!base.sha) return quiet('repo chưa có mốc nên chưa có thay đổi nào để soát');
  // Có máy chủ mà nhánh chính chỉ nằm trên máy này thì nó không phải bản chủ dự án đã gộp.
  const [main] = config.mainBranches;
  const has = (...args) => git(root, args).code === 0;
  if (has('remote', 'get-url', 'origin') && !has('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}`)) {
    return red(`không thấy nhánh "${main}" trên origin nên không biết chủ dự án đã cho gửi code hay chưa. Chạy git fetch origin, hoặc xem lại mainBranches. Chưa gửi gì.`);
  }
  const ctx = buildContext({ root, mode: 'full', ci, config, base });
  const denied = consentProblem(ctx);
  if (denied) return red(`${denied.text}. ${HOW_TO_ALLOW} Chưa gửi gì.`);
  const scope = secondScope(ctx);
  if (!scope.names.length) return quiet('chỉ đổi tài liệu, test hay lockfile');
  if (isMerged({ ...ctx, level: { files: scope.names } })) return quiet(mergedReason(ctx));

  const target = secondFile(scope.id);
  const abs = path.join(root, target);
  const old = fs.existsSync(abs) ? parseResult(fs.readFileSync(abs, 'utf8')).result : null;
  // Có kết quả rồi thì không gọi lại: tốn hạn mức, và gọi tới khi ra "không thấy gì" là lách.
  if (old && old.id === scope.id && old.codeId === scope.codeId && old.state !== STATE.unread) {
    return { text: ['Đã có kết quả cho đúng bản này, không gọi lại.', ...show(target, old)].join('\n'), exitCode: EXIT.green };
  }

  // Bị dừng giữa chừng thì vẫn đi hết đường dọn: gói code không được nằm lại trong thư mục tạm.
  const stopper = new AbortController();
  const onSignal = () => stopper.abort();
  for (const s of SIGNALS) process.on(s, onSignal);
  let found;
  let kept = '';
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-soat-'));
    try { found = await review(ctx, scope, dir, { env, timeoutMs, scanTimeoutMs, limit, signal: stopper.signal }); } catch (e) {
      found = { reason: 'phép soát bị hỏng giữa chừng, xem lời in ra màn hình', detail: e.message };
    }
    try { removeTree(dir); } catch { kept = `Không dọn được thư mục tạm ${dir}, trong đó có gói code.`; }
  } finally { for (const s of SIGNALS) process.off(s, onSignal); }

  const { detail, ...rest } = found;
  const text = formatResult({ id: scope.id, codeId: scope.codeId, reason: null, version: null, at: now.toISOString(), ms: null, tokens: null, unsent: [], remarks: [], findings: [], extra: [], ...rest });
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  const { result, problem } = parseResult(text);
  if (problem) throw new Error(`vừa ghi ${target} mà không đọc lại được: ${problem}`);
  // Lời lỗi gốc chỉ in ra màn hình, không vào tệp sẽ commit: nó có thể mang địa chỉ thư của tài khoản.
  const why = detail ? [`Lời gốc: ${maskSecrets(oneLine(detail, 300)).replace(EMAIL, '***')}`] : [];
  const stale = has('rev-parse', '--verify', '--quiet', `refs/remotes/origin/${main}`)
    ? [`Lời cho phép đọc từ origin/${main} mà máy này đang có, bản đó có thể cũ. Chạy git fetch origin trước khi soát thì mới biết chủ dự án còn cho gửi không.`] : [];
  return { text: [...show(target, result), ...stale, ...why, ...(kept ? [kept] : [])].join('\n'), exitCode: result.state === STATE.unread ? EXIT.unchecked : EXIT.green };
}
