// Tính đích thật của "git push": đẩy lên nhánh nào, có ép đẩy không, có xóa nhánh không.
// Không tính được đích thì ném PushError: hook chặn và chỉ cách viết rõ, không đoán.
import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_FILE, parseConfig } from './config.mjs';
import { Aliases, GIT_TIMEOUT, commitReason, configReason, nativePath, resolveGit } from './git-command.mjs';
import { runFile } from './run.mjs';
import { CURRENT_BRANCH, ENTER, LEAVE, REPO_TOP, UNKNOWN, programName, splitCommands } from './shell-words.mjs';

class PushError extends Error {}

const PUSH_WITH_VALUE = new Set(['--push-option', '--receive-pack', '--exec', '--repo', '--recurse-submodules']);
const PUSH_LONG = ['--all', '--atomic', '--branches', '--delete', '--dry-run', '--exec', '--follow-tags', '--force',
  '--force-if-includes', '--force-with-lease', '--ipv4', '--ipv6', '--mirror', '--porcelain', '--progress', '--prune',
  '--push-option', '--quiet', '--receive-pack', '--recurse-submodules', '--repo', '--set-upstream', '--signed',
  '--tags', '--thin', '--verbose', '--verify'];

/** Một repo đang được hỏi. checkedOut ghi nhánh mà lệnh đứng trước trong cùng dòng vừa chuyển sang. */
class Repo {
  constructor({ dir, dirKnown, globals }, checkedOut) {
    Object.assign(this, { dir, dirKnown, globals, checkedOut });
    const r = this.git('rev-parse', '--show-toplevel');
    if (r.code !== 0) throw new PushError(`không đọc được kho git ở ${dir}`);
    this.top = r.stdout.trim();
  }

  git(...args) {
    const r = runFile('git', [...this.globals, ...args], { cwd: this.dir, timeoutMs: GIT_TIMEOUT });
    if (r.error) throw new PushError(`không hỏi được git ở ${this.dir} (${r.error.code ?? r.error.message})`);
    return r;
  }

  has(ref) { return this.git('rev-parse', '--verify', '--quiet', ref).code === 0; }

  config(key) { return this.git('config', '--get-all', key).stdout.split('\n').filter(Boolean); }

  /** Tên nhánh đang đứng, null khi không đứng ở nhánh nào. */
  branch() {
    if (!this.dirKnown) throw new PushError('không biết lệnh chạy ở thư mục nào nên không biết đang đứng ở nhánh nào');
    if (this.checkedOut.has(this.top)) return this.checkedOut.get(this.top).name;
    const r = this.git('symbolic-ref', '--quiet', '--short', 'HEAD');
    return r.code === 0 ? r.stdout.trim() : null;
  }

  /** Nhánh trên máy chủ mà nhánh này theo dõi. */
  upstream(name) {
    const start = this.checkedOut.get(this.top);
    if (start?.name === name && start.upstream) return start.upstream;
    const merge = this.config(`branch.${name}.merge`);
    return merge.length === 1 ? shortBranch(merge[0]) : null;
  }

  /** Nhớ nhánh mới khi gặp git switch, git checkout đứng trước git push. */
  noteCheckout(sub, args) {
    if (args.includes('--')) return;
    const make = args.findIndex((a) => /^(?:-[bBcC]|--create|--force-create|--orphan)$/.test(a));
    if (make >= 0) {
      const start = args.slice(make + 2).find((a) => !a.startsWith('-')) ?? '';
      this.checkedOut.set(this.top, { name: args[make + 1], upstream: /^origin\/(.+)$/.exec(start)?.[1] });
      return;
    }
    const names = args.filter((a) => a === '-' || !a.startsWith('-'));
    if (args.includes('--detach')) this.checkedOut.set(this.top, { name: null });
    else if (names.length !== 1) return;
    else if (names[0] === '-') {
      this.checkedOut.set(this.top, { name: this.git('rev-parse', '--abbrev-ref', '@{-1}').stdout.trim() || UNKNOWN });
    } else if (names[0].includes(UNKNOWN)) this.checkedOut.set(this.top, { name: UNKNOWN });
    else if (this.has(`refs/heads/${names[0]}`) || this.has(`refs/remotes/origin/${names[0]}`)) {
      this.checkedOut.set(this.top, { name: names[0] });
    } else if (sub === 'switch' || this.has(`${names[0]}^{commit}`)) this.checkedOut.set(this.top, { name: null });
  }
}

function shortBranch(ref) { return ref.replace(/^(?:refs\/)?heads\//, ''); }

function readMainBranches(repo, projectDir) {
  // Kho được đẩy chưa cài bộ khung (nhánh cũ, kho khác) thì theo khai báo của dự án đang mở.
  const file = [repo.top, projectDir].filter(Boolean).map((d) => path.join(d, CONFIG_FILE)).find((f) => fs.existsSync(f));
  if (!file) throw new PushError(`không thấy ${CONFIG_FILE} nên không biết nhánh nào là nhánh chính`);
  const { config, errors } = parseConfig(fs.readFileSync(file, 'utf8'));
  if (errors.length) throw new PushError(`${CONFIG_FILE} đang sai nên không biết nhánh nào là nhánh chính: ${errors[0]}`);
  return config.mainBranches;
}

function parsePushArgs(args) {
  const flags = new Set();
  const positional = [];
  let repoOption = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { positional.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const [name, inline] = a.split(/=(.*)/s);
      // git nhận cả tên viết tắt, ví dụ --del, --mir.
      const full = PUSH_LONG.includes(name) ? name : PUSH_LONG.find((o) => o.startsWith(name)) ?? name;
      const value = inline ?? (PUSH_WITH_VALUE.has(full) ? args[++i] : undefined);
      if (full === '--repo') repoOption = value;
      flags.add(full);
    } else if (/^-./.test(a)) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'o') { if (k === a.length - 1) i++; break; }
        flags.add({ f: '--force', d: '--delete' }[a[k]] ?? `-${a[k]}`);
      }
    } else positional.push(a);
  }
  return { flags, remote: positional[0] ?? repoOption, refspecs: positional.slice(1) };
}

/** So tên nhánh với nhánh chính; "*" và phần chưa biết được coi là khớp mọi thứ. */
function findMain(dst, mains) {
  const pattern = new RegExp(`^${dst.split(/[*\u0000]/).map((p) => p.replace(/[.+^$()|[\]\\{}?]/g, '\\$&')).join('.*')}$`);
  return mains.find((m) => pattern.test(m));
}

function pushAllReason(repo, mains, how) {
  const main = mains.find((m) => repo.has(`refs/heads/${m}`));
  return main ? `${how} nên đẩy cả nhánh chính "${main}"` : null;
}

function refspecReason(spec, { repo, mains, upstreamMode, implicit = false }) {
  if (spec.startsWith('^')) return null;
  if (spec.startsWith('+')) return `dấu "+" trong "${show(spec)}" là ép đẩy, ghi đè lịch sử trên máy chủ`;
  if (spec === ':') return pushAllReason(repo, mains, 'dấu ":" đẩy mọi nhánh trùng tên');
  const colon = spec.indexOf(':');
  const src = colon < 0 ? spec : spec.slice(0, colon);
  let dst = colon < 0 ? spec : spec.slice(colon + 1);
  if (colon === 0) return dst.startsWith('refs/tags/') ? null : `"${show(spec)}" xóa nhánh trên máy chủ`;

  const isHead = colon < 0 && (src === 'HEAD' || src === '@');
  if (isHead || dst.includes(CURRENT_BRANCH)) {
    const current = repo.branch();
    if (current === null) return null; // không đứng ở nhánh nào thì git tự báo lỗi
    dst = isHead ? current : dst.replaceAll(CURRENT_BRANCH, current);
  }
  if (colon < 0 && !implicit && !isHead) {
    // "git push origin feat/x" vẫn có thể đi tới nhánh khác do push.default=upstream.
    const mapped = upstreamMode && !dst.includes(UNKNOWN) ? repo.upstream(shortBranch(dst)) : null;
    if (mapped) dst = mapped;
  }
  if (dst.startsWith('refs/') && !dst.startsWith('refs/heads/') && !/^refs\/?[*\u0000]/.test(dst)) return null;
  const main = findMain(shortBranch(dst.replace(/^refs\/?(?=[*\u0000])/, '')), mains);
  if (!main) return null;
  if (dst.includes(UNKNOWN)) {
    throw new PushError(`không tính được nhánh đích từ "${show(spec)}"; hãy viết thẳng tên nhánh thay cho biến`);
  }
  return `đích là nhánh chính "${main}"`;
}

const show = (text) => text.replaceAll(UNKNOWN, '…').replaceAll(CURRENT_BRANCH, '<nhánh hiện tại>');

/** Lý do phải chặn một lệnh git push, hoặc null khi được qua. */
function pushReason(repo, args, projectDir) {
  const { flags, remote: given, refspecs } = parsePushArgs(args);
  if (flags.has('--dry-run') || flags.has('-n')) return null; // chạy thử, không đẩy gì lên máy chủ
  if (flags.has('--force') || flags.has('--force-with-lease')) return 'lệnh ép đẩy, ghi đè lịch sử trên máy chủ';
  if (flags.has('--mirror')) return '--mirror ghi đè và xóa nhánh trên máy chủ cho giống hệt máy này';
  if (flags.has('--prune')) return '--prune xóa nhánh trên máy chủ';
  const specs = [];
  for (let i = 0; i < refspecs.length; i++) {
    if (refspecs[i] === 'tag' && refspecs[i + 1]) specs.push(`refs/tags/${refspecs[++i]}`);
    else specs.push(refspecs[i]);
  }
  if (flags.has('--delete')) {
    return specs.length && specs.every((s) => s.startsWith('refs/tags/')) ? null : 'lệnh xóa nhánh trên máy chủ (xóa thẻ thì viết rõ refs/tags/<tên>)';
  }

  const mains = readMainBranches(repo, projectDir);
  if (flags.has('--all') || flags.has('--branches')) return pushAllReason(repo, mains, '--all đẩy mọi nhánh');
  const mode = repo.config('push.default').pop() ?? 'simple';
  const upstreamMode = mode === 'upstream' || mode === 'tracking';
  const first = (list) => list.map((s) => refspecReason(s, { repo, mains, upstreamMode })).find(Boolean) ?? null;

  const current = specs.length && given ? null : repo.branch();
  const remote = given ?? (current && repo.config(`branch.${current}.pushRemote`).pop())
    ?? repo.config('remote.pushDefault').pop() ?? (current && repo.config(`branch.${current}.remote`).pop()) ?? 'origin';
  const configured = remote.includes(UNKNOWN) ? [] : repo.config(`remote.${remote}.push`);
  if (specs.length) {
    // Cấu hình remote.<tên>.push có thể đổi đích của refspec không có dấu ":".
    const mapped = specs.flatMap((s) => (s.includes(':') ? [] : configured.filter((c) => shortBranch(c.replace(/^\+/, '').split(':')[0]) === shortBranch(s))));
    return first([...specs, ...mapped]);
  }
  if (repo.config(`remote.${remote}.mirror`).pop() === 'true') return `remote "${remote}" đặt mirror, ghi đè mọi nhánh trên máy chủ`;
  if (flags.has('--tags')) return null; // chỉ đẩy thẻ
  if (configured.length) return first(configured);
  if (mode === 'matching') return pushAllReason(repo, mains, 'push.default=matching đẩy mọi nhánh trùng tên');
  if (mode === 'nothing' || current === null) return null; // git tự báo lỗi
  const target = upstreamMode ? repo.upstream(current) : current;
  return target && refspecReason(target, { repo, mains, upstreamMode, implicit: true });
}

const CD = new Set(['cd', 'chdir', 'pushd', 'set-location', 'push-location', 'sl']);

/**
 * Xét cả dòng lệnh. Trả { action, reason }: việc bị chặn ('git push' hoặc 'git commit') và lý do; reason null là được qua.
 * Theo dõi cd và git switch đứng trước trong cùng dòng, vì chúng đổi đích của lệnh push đứng sau.
 */
export function judgeCommand(text, { cwd, powershell = false, projectDir = null }) {
  const run = { projectDir, aliases: new Aliases(cwd), checkouts: [] };
  return walk(splitCommands(text, { powershell }), { dir: cwd, dirKnown: true }, run, 0) ?? { action: null, reason: null };
}

/** Lệnh git switch đứng trước chỉ được xét khi gặp push, để dòng lệnh không có push khỏi phải hỏi git. */
function judgePush(call, { projectDir, checkouts }) {
  try {
    const checkedOut = new Map();
    for (const c of checkouts) new Repo(c, checkedOut).noteCheckout(c.sub, c.args);
    return pushReason(new Repo(call, checkedOut), call.args, projectDir);
  } catch (e) {
    if (!(e instanceof PushError)) throw e;
    return e.message;
  }
}

/** Alias chạy shell: có push thì chặn luôn vì tham số lồng trong hàm khó tính đúng; còn lại xét như dòng lệnh thường. */
function judgeScript(script, state, run, depth) {
  if (/\bpush\b/.test(script.replace(/\bstash\s+push\b/g, ''))) {
    return { action: 'git push', reason: 'alias này chạy shell và có push bên trong nên không tính được đích; hãy gõ thẳng lệnh git push' };
  }
  return depth < 5 ? walk(splitCommands(script), state, run, depth + 1) : null;
}

function walk(commands, start, run, depth) {
  const stack = [];
  let state = start;
  for (const command of commands) {
    if (command === ENTER) stack.push({ ...state });
    else if (command === LEAVE) state = stack.pop();
    else if (CD.has(programName(command[0]))) {
      const target = command.slice(1).find((w) => !/^-(?:-|P|L|Path|LiteralPath)?$/i.test(w));
      if (!target || target === '-' || target.includes(UNKNOWN)) state = { ...state, dirKnown: false };
      else if (target !== REPO_TOP) state = { ...state, dir: nativePath(state.dir, target) };
    } else if (programName(command[0]) === 'git') {
      const { call, script, via } = resolveGit(command, state, run.aliases);
      let verdict = null;
      if (script !== null) verdict = judgeScript(script, state, run, depth);
      else if (call?.sub === 'push') verdict = { action: 'git push', reason: judgePush(call, run) };
      else if (call?.sub === 'commit') verdict = { action: 'git commit', reason: commitReason(call) };
      else if (call?.sub === 'config') verdict = { action: 'git config', reason: configReason(call) };
      else if (call?.sub === 'switch' || call?.sub === 'checkout') run.checkouts.push(call);
      if (verdict?.reason) return { action: verdict.action, reason: via + verdict.reason };
    }
  }
  return null;
}
