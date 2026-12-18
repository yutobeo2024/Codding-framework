// Hiểu một lệnh git: tham số chung, alias, và các cách bỏ qua bước kiểm khi commit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { runFile } from './run.mjs';
import { REPO_TOP, UNKNOWN } from './shell-words.mjs';

export const GIT_TIMEOUT = 5000;
const MAX_ALIAS_DEPTH = 10;
const GLOBAL_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source']);

// Lệnh có sẵn của git thì alias trùng tên không có tác dụng, nên khỏi tốn một lần hỏi git.
// Thiếu tên nào ở đây chỉ làm lệnh đó chậm thêm một lần hỏi, không sót.
const BUILTINS = new Set(`add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore checkout
  cherry cherry-pick clean clone commit commit-tree config count-objects describe diff diff-files diff-index diff-tree difftool
  fast-export fast-import fetch for-each-ref format-patch fsck gc grep hash-object help init log ls-files ls-remote ls-tree
  maintenance merge merge-base merge-file merge-tree mv name-rev notes prune pull push range-diff read-tree rebase reflog remote
  repack replace rerere reset restore rev-list rev-parse revert rm send-pack shortlog show show-branch show-ref sparse-checkout
  stash status submodule switch symbolic-ref tag update-index update-ref var verify-commit verify-tag version worktree write-tree`.split(/\s+/));

/** Đường dẫn kiểu Git Bash (/d/app, ~) thành đường dẫn Node hiểu được. */
export function nativePath(dir, p) {
  let target = p.replace(/^~(?=$|[\\/])/, os.homedir());
  if (process.platform === 'win32') target = target.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:/');
  return path.resolve(dir, target);
}

/** Tách phần tham số chung của git: git -C x -c a=b push … */
function parseGit(words, state) {
  let { dir, dirKnown } = state;
  let hooksPath = false; // có đổi core.hooksPath ngay trong lệnh không
  const globals = [];
  let i = 1;
  for (; i < words.length && words[i].startsWith('-'); i++) {
    const option = words[i];
    const value = GLOBAL_WITH_VALUE.has(option) ? words[++i] ?? '' : null;
    const setting = option === '-c' || option === '--config-env' ? value : /^--config-env=(.*)$/s.exec(option)?.[1];
    if (setting?.split('=')[0].toLowerCase() === 'core.hookspath') hooksPath = true;
    if (option === '-C') {
      if (value.includes(UNKNOWN)) dirKnown = false;
      else if (value !== REPO_TOP) dir = nativePath(dir, value);
    } else if (!`${option}${value}`.includes(UNKNOWN)) globals.push(option, ...(value === null ? [] : [value]));
  }
  return { dir, dirKnown, globals, hooksPath, prefix: words.slice(0, i), sub: words[i], args: words.slice(i + 1) };
}

/** Tách từ trong alias theo cách của git: chỉ có dấu nháy và "\", không có biến hay dấu ";". */
function splitAlias(text) {
  return [...text.matchAll(/(?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s'"\\])+/g)].map(([word]) => (
    word.replace(/\\([\s\S])|'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"/g, (_, escaped, single, double) => escaped ?? single ?? double.replace(/\\([\s\S])/g, '$1'))));
}

/** Alias của từng kho, hỏi git một lần cho mỗi nơi. */
export class Aliases {
  constructor(cwd) {
    this.cwd = cwd;
    this.seen = new Map();
  }

  get({ dir, globals, sub }) {
    // Thư mục chưa có (git clone … && cd …) thì chỉ còn alias chung của máy.
    const cwd = fs.existsSync(dir) ? dir : this.cwd;
    const key = [cwd, ...globals].join('\n');
    if (!this.seen.has(key)) {
      const r = runFile('git', [...globals, 'config', '-z', '--get-regexp', '^alias\\.'], { cwd, timeoutMs: GIT_TIMEOUT });
      if (r.error) throw new Error(`không hỏi được alias của git ở ${cwd} (${r.error.code ?? r.error.message})`);
      this.seen.set(key, new Map(r.code === 0 ? r.stdout.split('\0').filter((row) => row.includes('\n')).map((row) => {
        const at = row.indexOf('\n');
        // Hai cách khai: alias.ten = …, và [alias "ten"] command = …
        return [row.slice(0, at).replace(/^alias\./, '').replace(/\.command$/, ''), row.slice(at + 1)];
      }) : []));
    }
    const found = this.seen.get(key);
    return found.get(sub) ?? found.get(sub.toLowerCase()) ?? null;
  }
}

const quote = (word) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * Bung alias. Trả { call, script, via }: call là lệnh git thật; script là dòng lệnh shell khi alias
 * bắt đầu bằng "!"; via là câu giải thích alias, rỗng khi không có. Alias lặp vòng thì git tự báo lỗi: call = null.
 */
export function resolveGit(words, state, aliases) {
  let call = parseGit(words, state);
  let via = '';
  for (let depth = 0; call.sub && !BUILTINS.has(call.sub) && !call.sub.includes(UNKNOWN); depth++) {
    const value = depth < MAX_ALIAS_DEPTH ? aliases.get(call) : null;
    if (value === null) return { call: null, script: null, via };
    via ||= `"git ${call.sub}" là alias của "${value}"; `;
    if (value.startsWith('!')) return { call: null, script: [value.slice(1), ...call.args.map(quote)].join(' '), via };
    call = parseGit([...call.prefix, ...splitAlias(value), ...call.args], state);
  }
  return { call, script: null, via };
}

const COMMIT_WITH_VALUE = ['--author', '--cleanup', '--date', '--file', '--fixup', '--inter-hunk-context', '--message', '--pathspec-from-file',
  '--reedit-message', '--reuse-message', '--squash', '--template', '--trailer', '--unified'];

/** Có cờ -n, --no-verify không, kể cả gộp cờ (-an) và viết tắt (--no-verif). Giá trị của cờ khác thì không tính. */
function hasNoVerify(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') return false;
    if (a.startsWith('--')) {
      if (/^--no-veri(?:f|fy)?$/.test(a)) return true;
      if (!a.includes('=') && COMMIT_WITH_VALUE.some((o) => o.startsWith(a))) i++;
    } else if (a.startsWith('-')) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'n') return true;
        if ('mFCctU'.includes(a[k])) { if (k === a.length - 1) i++; break; }
        if ('uS'.includes(a[k])) break; // giá trị của -u, -S chỉ viết liền
      }
    }
  }
  return false;
}

const HOOKS_KEY = 'core.hookspath';
const CONFIG_WITH_VALUE = new Set(['-f', '--file', '--blob', '--type', '--default', '--comment', '--value', '--url']);
const CONFIG_SUBCOMMANDS = new Set(['get', 'set', 'unset', 'list', 'edit', 'rename-section', 'remove-section']);
const CONFIG_READ = /^--(?:get|get-all|get-regexp|get-urlmatch|get-color|get-colorbool|list|show-origin|show-scope|name-only|null|includes|no-includes)$|^-[lz]$/;
const CONFIG_WRITE = /^--(?:unset|unset-all|add|replace-all)$/;

/**
 * Lý do phải chặn một lệnh git config, hoặc null. Chặn mọi cách ghi, gỡ khóa core.hooksPath
 * (git so tên khóa không phân biệt hoa thường), vì khóa này quyết định bước kiểm trước khi commit có chạy không.
 */
export function configReason({ args }) {
  const positional = [];
  let read = false;
  let write = false;
  for (let i = 0; i < args.length; i++) {
    const [name] = args[i].split('=');
    if (CONFIG_WITH_VALUE.has(args[i])) i++;
    else if (/^--(?:remove|rename)-section$/.test(name)) {
      if (args[i + 1]?.toLowerCase() === 'core') return 'gỡ hoặc đổi tên mục core của git config là bỏ cả core.hooksPath, bước kiểm trước khi commit có thể không chạy';
      i++;
    } else if (CONFIG_WRITE.test(name)) write = true;
    else if (CONFIG_READ.test(name)) read = true;
    else if (!args[i].startsWith('-')) positional.push(args[i]);
  }
  let rest = positional;
  if (CONFIG_SUBCOMMANDS.has(positional[0])) {
    const sub = positional[0];
    rest = positional.slice(1);
    if (sub === 'set' || sub === 'unset') write = true;
    else if (sub === 'remove-section' || sub === 'rename-section') {
      return rest[0]?.toLowerCase() === 'core' ? 'gỡ hoặc đổi tên mục core của git config là bỏ cả core.hooksPath, bước kiểm trước khi commit có thể không chạy' : null;
    } else read = true;
  }
  if (rest[0]?.toLowerCase() !== HOOKS_KEY) return null;
  if (write || (!read && rest.length >= 2)) return 'đổi core.hooksPath làm git chạy hook ở thư mục khác, bước kiểm trước khi commit có thể không chạy';
  return null;
}

/** Lý do phải chặn một lệnh git commit, hoặc null. */
export function commitReason({ hooksPath, args }) {
  if (hooksPath) return 'đổi core.hooksPath ngay trong lệnh là bỏ qua bước kiểm trước khi commit';
  return hasNoVerify(args) ? 'cờ -n (--no-verify) bỏ qua bước kiểm trước khi commit' : null;
}
