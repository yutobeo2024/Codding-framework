// Tệp canh gác bị đổi: luôn báo cho người xem, không bao giờ tự đỏ.
import { CONFIG_FILE, DEFAULTS, DEFAULT_MAX_LINES } from '../lib/config.mjs';
import { matchAny } from '../lib/glob.mjs';
import { GUARD_PATTERNS } from '../lib/guard-patterns.mjs';
import { declaredFiles } from '../lib/heavy.mjs';
import { RECORD_FILE, kitFileCheck } from '../lib/installed.mjs';
import { KNOWN_FILE } from '../lib/known-violations.mjs';
import { guardedParts } from '../lib/package-guard.mjs';
import { packageDir } from '../lib/packages.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => (v === undefined ? 'không có' : JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function parseObject(text) {
  try {
    const v = JSON.parse(text ?? '');
    return isObj(v) ? v : null;
  } catch { return null; }
}

/** harness.json đã điền mặc định, để 400 ngầm định đổi thành 900 cũng hiện ra. Không đọc được thì null. */
function effective(text) {
  const raw = parseObject(text);
  if (!raw) return null;
  return { ...DEFAULTS, ...raw, maxLines: { ...DEFAULT_MAX_LINES, ...(isObj(raw.maxLines) ? raw.maxLines : {}) } };
}

const exceptionText = (e) => `luật ${e?.rule}, tệp ${e?.file}, tới ${e?.expires}, lý do: ${e?.reason}, người duyệt: ${e?.approvedBy}${e?.maxDrop ? `, bớt tối đa ${e.maxDrop} test` : ''}`;

// Danh sách có phần tử là đối tượng: ghép cặp theo trường này thay vì theo thứ tự.
const LIST_KEY = { packages: 'path', migrations: 'files' };

/** Liệt kê từng chỗ khác nhau bằng lời. */
function describe(at, a, b) {
  if (same(a, b)) return [];
  if (isObj(a) && isObj(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => describe(at ? `${at}.${k}` : k, a[k], b[k]));
  }
  if (at === 'heavy' && isObj(a) && !b) return [`heavy: tắt cả mức Nặng, trước đây là ${show(a)}`];
  // Thứ tự của mainBranches có nghĩa (nhánh đầu dùng để tính mốc) nên in nguyên cả hai.
  if (!Array.isArray(a) || !Array.isArray(b) || at === 'mainBranches') return [`${at}: từ ${show(a)} thành ${show(b)}`];
  const added = b.filter((x) => !a.some((y) => same(x, y)));
  const removed = a.filter((x) => !b.some((y) => same(x, y)));
  if (at === 'exceptions') {
    return [
      ...added.map((e) => `ngoại lệ mới, CI chưa nhận cho tới khi gộp: ${exceptionText(e)}`),
      ...removed.map((e) => `bỏ ngoại lệ: ${exceptionText(e)}`),
    ];
  }
  const key = LIST_KEY[at];
  if (key) {
    const name = (x) => x?.[key];
    return [
      ...added.flatMap((x) => {
        const old = removed.find((y) => name(y) === name(x));
        return old ? describe(`${at}[${name(x)}]`, old, x) : [`${at}: thêm ${name(x)}`];
      }),
      ...removed.filter((y) => !added.some((x) => name(x) === name(y))).map((y) => `${at}: bớt ${name(y)}`),
    ];
  }
  const parts = [added.length && `thêm ${added.map(show).join(', ')}`, removed.length && `bớt ${removed.map(show).join(', ')}`].filter(Boolean);
  const effect = at === 'heavy.paths' && removed.length ? '. Code ở chỗ bớt không còn được coi là Nặng' : '';
  return [`${at}: ${parts.join('; ') || 'đổi thứ tự'}${effect}`];
}

/** Tệp JSON được so từng trường: người xem cần biết luật nào bị gỡ, không chỉ biết "bị sửa". */
const DETAILED = { [CONFIG_FILE]: effective, '.claude/settings.json': parseObject };

const outsideRoot = (config) => (Array.isArray(config.packages) ? config.packages : []).filter((p) => typeof p?.path === 'string' && packageDir(p) !== '.');

/** Hậu quả ở luật khác mà nhìn trường bị đổi không thấy được: có package ngoài gốc là phép thử lùi không chạy. */
function sideEffects(before, after) {
  const outside = outsideRoot(after);
  if (!after.heavy?.migrate || !outside.length || outsideRoot(before).length) return [];
  return [`packages: có package ngoài gốc repo (${outside.map((p) => p.path).join(', ')}) nên phép thử lùi cơ sở dữ liệu [migration-rollback] không chạy nữa, dù heavy.migrate vẫn khai`];
}

function jsonNotes(read, oldText, newText) {
  const before = read(oldText);
  const after = read(newText);
  if (!before || !after) return ['bị đổi nhưng một trong hai bản không đọc được, phải xem trực tiếp'];
  const details = [...describe('', before, after), ...sideEffects(before, after)];
  return details.length ? details : ['chỉ đổi cách trình bày'];
}

function packageNotes(oldText, newText) {
  try {
    return describe('', guardedParts(oldText), guardedParts(newText));
  } catch { return ['bị đổi nhưng không đọc được JSON, phải xem trực tiếp']; }
}

/**
 * Lần cài đầu thêm cả trăm tệp vào harness/. Kê từng tệp thì chìm mất tệp canh gác khác, nên gộp thành một dòng.
 * Chỉ gộp khi mốc chưa có gì trong harness/ và tệp khớp bản ghi của init; tệp lạ hay bị sửa sau khi cài vẫn kê riêng.
 * Nâng cấp thì không gộp: ở đó mỗi tệp đổi là một chỗ luật có thể bị nới.
 */
function firstInstall(ctx) {
  const added = ctx.changes.filter((c) => c.status === 'A' && c.path.startsWith('harness/'));
  if (!added.length || ctx.baseFiles().some((p) => p.startsWith('harness/'))) return { kit: new Set() };
  const isKitFile = kitFileCheck(ctx);
  // Danh sách vi phạm cũ do repo mà có, không phải máy kiểm: bản ghi có kê nó thì vẫn phải hiện riêng.
  const own = added.filter((c) => c.path !== KNOWN_FILE && isKitFile(c.path));
  if (!own.length) return { kit: new Set() };
  return {
    kit: new Set(own.map((c) => c.path)),
    note: {
      file: 'harness/',
      message: `cài lần đầu, thêm ${own.length} tệp máy kiểm, khớp mã băm trong ${RECORD_FILE}. Máy không biết chúng có đúng bản gốc không; muốn chắc thì chạy lại init từ kho bộ khung (không --apply), nó không đòi thêm, sửa hay xóa tệp nào trong harness/ là đúng`,
    },
  };
}

const ACTION = { A: 'được thêm', M: 'bị sửa', D: 'bị xóa' };

export default {
  id: 'guard-files',
  title: 'Tệp canh gác',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const notes = [];
    // Cả bản ở mốc, để gỡ khai báo rồi sửa bảng trong cùng một thay đổi vẫn hiện ra.
    const declared = [ctx.config, parseObject(ctx.readBase(CONFIG_FILE))].flatMap((c) => declaredFiles(c?.heavy));
    const guarded = (p) => matchAny(p, GUARD_PATTERNS) || declared.includes(p);
    const { kit, note } = firstInstall(ctx);
    if (note) notes.push(note);
    for (const c of ctx.changes) {
      if (kit.has(c.path)) continue;
      const oldPath = c.oldPath ?? c.path;
      const add = (file, list) => notes.push(...list.map((message) => ({ file, message })));
      if ([c.path, oldPath].some((p) => p === 'package.json' || p.endsWith('/package.json'))) {
        add(c.path, packageNotes(c.status === 'A' ? null : ctx.readBase(oldPath), c.status === 'D' ? null : ctx.read(c.path)));
      } else if (Object.hasOwn(DETAILED, c.path) && c.status === 'M') {
        add(c.path, jsonNotes(DETAILED[c.path], ctx.readBase(c.path), ctx.read(c.path)));
      } else if (guarded(c.path) || guarded(oldPath)) {
        add(oldPath, [c.status === 'R' ? `bị đổi tên thành ${c.path}` : ACTION[c.status] ?? 'bị đổi']);
      }
    }
    return { status: 'ok', notes };
  },
};
