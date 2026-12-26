// Test không bị bớt, không bị bỏ qua. Phần máy không phân biệt được đúng sai thì ghi chú cho người xem.
import { addedOccurrences, bothSides, minus } from '../lib/added.mjs';
import { matchAny } from '../lib/glob.mjs';
import { kitFileCheck } from '../lib/installed.mjs';
import { isJs, isSource, lineAt, splitSource } from '../lib/source.mjs';
import { readTests, waitsForPostgres } from '../lib/test-scan.mjs';

const MAX_NOTES_PER_FILE = 5;
const NO_TESTS_FLAG = /pass-?with-?no-?tests(?!["']?\s*[:=]\s*false)/gi;
const FLAG_FILES = ['package.json', 'harness.json', '{vitest,vite,jest}.config.*', 'vitest.workspace.*', '.github/**', '.husky/**'];
const EMPTY_BODY = /\{\s*\}/g;
const EMPTY_TABLE = /^\(\s*\[\s*\]\s*\)$/;
const NOT_A_FUNCTION = /(?:^|[^\w$.])(?:if|for|while|switch|catch|with|constructor)\s*$/;

const quote = (s) => `"${s.length > 80 ? `${s.slice(0, 80)}…` : s}"`;
const lineText = (text, line) => text.split('\n')[line - 1].trim();

function findFlags(text, path) {
  const code = isJs(path) ? splitSource(text).code : text;
  return [...code.matchAll(NO_TESTS_FLAG)].map((m) => {
    const line = lineAt(text, m.index);
    return { line, kind: 'passWithNoTests', key: lineText(text, line) };
  });
}

/** Thân hàm trống hẳn, không có cả chú thích. Bỏ qua if {}, catch {} và constructor của TypeScript. */
function isEmptyFunction(code, at) {
  const head = code.slice(Math.max(0, at - 2000), at).replace(/\)\s*:\s*[\w$<>[\]|&.,\s]+$/, ')').trimEnd();
  if (head.endsWith('=>')) return true;
  if (!head.endsWith(')')) return false;
  let depth = 0;
  let i = head.length - 1;
  for (; i >= 0; i--) {
    if (head[i] === ')') depth++;
    else if (head[i] === '(' && --depth === 0) break;
  }
  return !NOT_A_FUNCTION.test(head.slice(Math.max(0, i - 20), i));
}

const spot = (text, index, kind) => {
  const line = lineAt(text, index);
  return { line, kind, key: `${kind} ${lineText(text, line)}` };
};

function findTodos(text, path) {
  const comments = isJs(path) ? splitSource(text).comments : text;
  return [...comments.matchAll(/\b(?:TODO|FIXME)\b/g)].map((m) => spot(text, m.index, 'việc để dở (TODO)'));
}

function findEmptyFunctions(text) {
  const { code } = splitSource(text);
  return [...code.matchAll(EMPTY_BODY)]
    .filter((m) => /^\{\s*\}$/.test(text.slice(m.index, m.index + m[0].length)) && isEmptyFunction(code, m.index))
    .map((m) => spot(text, m.index, 'hàm rỗng'));
}

/** Gộp các khối cùng tên trong một tệp: { title, line, assertions[], tables[] }. */
function byTitle(blocks) {
  const map = new Map();
  for (const b of blocks) {
    if (!map.has(b.title)) map.set(b.title, { title: b.title, line: b.line, assertions: [], tables: [] });
    const entry = map.get(b.title);
    entry.assertions.push(...b.assertions.map((key) => ({ key })));
    if (b.table !== null) entry.tables.push(b.table);
  }
  return map;
}

function compareBlock(old, now) {
  const out = [];
  if (old.tables.join('\n') !== now.tables.join('\n') && old.tables.length) out.push('bảng dữ liệu .each bị đổi, đếm tĩnh không thấy số dòng');
  const gone = minus(old.assertions, now.assertions);
  const dropped = old.assertions.length - now.assertions.length;
  if (dropped > 0) out.push(`bớt ${dropped} phép so: ${gone.slice(0, 2).map((a) => quote(a.key)).join(', ')}`);
  else if (gone.length) out.push(`đổi phép so hoặc giá trị mong đợi: từ ${quote(gone[0].key)} thành ${quote(minus(now.assertions, old.assertions)[0].key)}`);
  return out;
}

/** Test có sẵn bị đổi tên, bớt phép so, đổi giá trị mong đợi, đổi bảng .each. Test chỉ dời tệp thì tìm theo tên. */
function changedTests(sides) {
  const files = sides.map((s) => {
    const blocks = (list) => byTitle(list.flatMap((r) => [...r.tests, ...r.groups]));
    return { path: s.path, before: blocks(s.before()), after: blocks(s.after()) };
  });
  return files.flatMap(({ path, before, after }) => {
    const notes = [];
    const missing = [];
    for (const [title, old] of before) {
      const home = after.has(title) ? { path, after } : files.find((f) => f.after.has(title) && !f.before.has(title));
      if (!home) {
        // Tổng không giảm (thêm test ở chỗ khác) thì không đỏ, nên từng test bị xóa phải hiện ra cho người xem.
        missing.push({ file: path, message: `test ${quote(title)} bị xóa hoặc đổi tên (dòng ${old.line} ở mốc)` });
        continue;
      }
      const now = home.after.get(title);
      notes.push(...compareBlock(old, now).map((m) => ({ file: home.path, line: now.line, message: `test ${quote(title)}: ${m}` })));
    }
    notes.unshift(...missing);
    const rest = notes.length - MAX_NOTES_PER_FILE;
    return rest > 0 ? [...notes.slice(0, MAX_NOTES_PER_FILE), { file: path, message: `còn ${rest} chỗ nữa về test trong tệp này` }] : notes;
  });
}

function droppedTests(sides) {
  const count = (list) => list.reduce((n, r) => n + r.tests.length, 0);
  const perFile = sides.map((s) => ({ path: s.path, diff: count(s.after()) - count(s.before()) })).filter((f) => f.diff);
  const amount = -perFile.reduce((n, f) => n + f.diff, 0);
  if (amount <= 0) return [];
  const worst = perFile.filter((f) => f.diff < 0).sort((a, b) => a.diff - b.diff).slice(0, 5);
  return [{
    file: '.', amount,
    message: `toàn repo ít hơn mốc ${amount} test; bớt ở: ${worst.map((f) => `${f.path} (${f.diff})`).join(', ')}`,
    fix: `Khôi phục các test đó. Nếu xóa cả tính năng thì xin ngoại lệ cho luật tests-kept, file ".", maxDrop ${amount}.`,
  }];
}

export default {
  id: 'tests-kept',
  title: 'Test không bị bớt, không bị bỏ qua',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const patterns = [...ctx.config.protectedTests, ...ctx.config.concurrentTests];
    const isProtected = (p) => matchAny(p, patterns);
    const isTest = (p) => isProtected(p) && isJs(p);
    const isKitFile = kitFileCheck(ctx); // code của chính bộ khung không phải việc dở của repo
    const isPlainSource = (p) => isSource(p) && !isProtected(p) && !matchAny(p, ctx.config.maxLines.exclude) && !isKitFile(p);

    const onPostgres = (p) => matchAny(p, ctx.config.concurrentTests);
    const sides = bothSides(ctx, isTest, (text, path) => {
      const found = readTests(text);
      return [{ ...found, skips: found.skips.filter((s) => !(onPostgres(path) && waitsForPostgres(text, s))) }];
    });
    const added = (accepts, find) => addedOccurrences(bothSides(ctx, accepts, find));
    const addedInTests = (pick) => {
      const list = (side) => () => side().flatMap(pick).map((o) => ({ ...o, key: `${o.kind} ${o.title}` }));
      return addedOccurrences(sides.map((s) => ({ path: s.path, before: list(s.before), after: list(s.after) })));
    };
    const findings = [
      ...droppedTests(sides),
      ...addedInTests((r) => r.skips).map((o) => ({
        file: o.file, line: o.line, message: `mới thêm kiểu bỏ qua test "${o.kind}": ${quote(o.title)}`,
        fix: onPostgres(o.file)
          ? 'Test chờ Postgres thì viết đúng dạng describe.skipIf(!process.env.DATABASE_URL_TEST), vì --full chỉ đặt biến này. Điều kiện khác có thể làm test không bao giờ chạy.'
          : 'Bỏ đánh dấu này và sửa code cho test đạt. Chưa làm được thì xin ngoại lệ cho luật tests-kept trong harness.json.',
      })),
      ...added((p) => matchAny(p, FLAG_FILES), findFlags).map((o) => ({
        file: o.file, line: o.line, message: 'mới thêm passWithNoTests: không có test nào chạy mà vẫn báo đạt',
        fix: 'Bỏ cờ này. Lệnh test không tìm thấy tệp nào thì sửa đường dẫn của lệnh.',
      })),
    ];
    const notes = [
      ...changedTests(sides),
      ...ctx.changes.filter((c) => c.path.endsWith('.snap') && c.status !== 'A').map((c) => ({ file: c.path, message: 'giá trị mong đợi trong tệp snapshot bị đổi' })),
      ...added((p) => isPlainSource(p) || (isProtected(p) && isSource(p)), findTodos).map((o) => ({ file: o.file, line: o.line, message: `mới thêm ${o.kind}` })),
      ...added((p) => isPlainSource(p) && isJs(p), findEmptyFunctions).map((o) => ({ file: o.file, line: o.line, message: `mới thêm ${o.kind}` })),
      // Trong tệp test, hàm giả rỗng là chuyện thường nên chỉ báo test có thân rỗng.
      ...addedInTests((r) => r.tests.filter((t) => t.empty).map(({ line, title }) => ({ line, title, kind: 'test rỗng' })))
        .map((o) => ({ file: o.file, line: o.line, message: `mới thêm ${o.kind}, chạy luôn đạt mà không kiểm gì: ${quote(o.title)}` })),
      ...addedInTests((r) => [...r.tests, ...r.groups].filter((t) => EMPTY_TABLE.test(t.table ?? '')).map(({ line, title }) => ({ line, title, kind: 'bảng rỗng' })))
        .map((o) => ({ file: o.file, line: o.line, message: `mới thêm .each hoặc .for với bảng rỗng, test không chạy lần nào: ${quote(o.title)}` })),
    ];
    const uncounted = ctx.files().filter((p) => isProtected(p) && !isJs(p)).length;
    const reason = uncounted ? `chưa đếm được ${uncounted} tệp test không phải JavaScript hay TypeScript` : undefined;
    return { status: findings.length ? 'fail' : 'ok', reason, findings, notes };
  },
};
