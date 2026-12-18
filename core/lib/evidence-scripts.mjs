// Đọc tĩnh kịch bản của một việc: mã khớp ví dụ, dấu giả lập (đỏ), bước làm hộ (ghi chú cho người xem trang).
// Đây là lưới cho kiểu làm ẩu, không phải tường chống gian lận: đổi tên hàm một vòng là qua được.
import path from 'node:path';

import { isJs, lineAt, splitSource } from './source.mjs';
import { readTests } from './test-scan.mjs';

export const isScript = (p) => isJs(p) && /\.(?:test|spec)\.[^./]+$/.test(p);

const CODE = /^([VK][1-9]\d*)(?: |$)/;
const SKIP_FAIL = /(?<![\w$.])test\s*\.\s*fail\s*\(/g;
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'])(\.[^"'\n]*)\1/g;
const PLAYWRIGHT = /@playwright\/test|playwright-core|["']playwright["']/;

const FAKE_FIX = 'Bỏ chỗ này và đi đúng đường thật của app: mở trang, bấm, gõ. Cần dữ liệu khác thì thêm vào dữ liệu giả của bản chạy thử. Hàm của chính kịch bản mà trùng tên thì đổi tên hàm đó.';
// Ba dạng lấy cùng một hàm: trang.route(…), trang['route'](…), const { route: chan } = trang.
const member = (names) => new RegExp(`\\??\\.\\s*(?:${names})\\b(?!\\s*:)|\\[\\s*(["'\`])(?:${names})\\1\\s*\\]`
  + `|\\{(?=[^{}]*(?<![\\w$.])(?:${names})\\s*[:,}])[^{}]*\\}\\s*=(?![=>])`, 'g');
const FAKES = [
  { find: member('route|routeFromHAR|routeWebSocket'), message: 'giả lập mạng: app không chạy đường thật' },
  { find: member('setContent|addInitScript|addScriptTag|addStyleTag|exposeFunction|exposeBinding'), message: 'tự dựng hoặc chèn vào nội dung trang: không phải app thật' },
  { find: /\bgoto\s*\(\s*(["'`])(?:data|about|blob|javascript|file):/g, message: 'tự dựng trang bằng địa chỉ data:, about:… thay vì mở app' },
];

/** action: làm hộ một bước bấm, lên mục "Cần anh xem". Đăng nhập sẵn thì chỉ ghi ở ví dụ. */
const SHORTCUTS = [
  { kind: 'evaluate', action: true, find: member('evaluate|evaluateHandle|evaluateAll|waitForFunction|\\$eval|\\$\\$eval'), message: 'chạy mã thẳng trong trang, không phải thao tác của người dùng' },
  { kind: 'api', action: true, find: /\brequest\s*\??\.\s*(?:get|post|put|patch|delete|head|fetch|newContext)\s*\(|\brequest\s*:\s*[\w$]+\s*[,}]|(?<![\w$.])fetch\s*\(/g, message: 'gọi thẳng API thay cho bước bấm' },
  { kind: 'force', action: true, find: /(?:\bforce|(["'`])force\1\s*\]?)\s*:(?!\s*false\b)|[{,]\s*force\s*(?=[,}])/g, message: 'bấm ép: nút có thể đang bị che hoặc bị khóa với người dùng thật' },
  { kind: 'dispatchEvent', action: true, find: member('dispatchEvent'), message: 'tự phát sự kiện thay cho thao tác thật' },
  { kind: 'login', action: false, find: /\b(?:addCookies|storageState|extraHTTPHeaders|setExtraHTTPHeaders|httpCredentials)\b|(["'`])[^"'`\n]*\/__thu\/(?!lam-lai)/g, message: 'đăng nhập sẵn bằng phiên của người dùng giả, không qua màn hình đăng nhập' },
];

/** Bỏ trắng chú thích, giữ nguyên chuỗi và mọi vị trí. */
function withoutComments(text, ranges) {
  let bare = text;
  for (const [from, to] of ranges) bare = bare.slice(0, from) + bare.slice(from, to).replace(/[^\r\n]/g, ' ') + bare.slice(to);
  return bare;
}

/** Thân từng test theo mã ví dụ, bỏ chú thích và khoảng trắng thừa. */
function bodies(texts) {
  const found = new Map();
  for (const text of texts) {
    const rows = withoutComments(text, splitSource(text).ranges).split('\n');
    for (const t of readTests(text).tests) {
      const id = CODE.exec(t.title)?.[1];
      if (id) found.set(id, rows.slice(t.line - 1, t.lastLine).join(' ').replace(/\s+/g, ''));
    }
  }
  return found;
}

/** Mã những ví dụ có kịch bản ở cả hai bản mà thân khác nhau. Hàm dùng chung nằm ngoài test thì không xét. */
export function editedScripts(oldTexts, newTexts) {
  const now = bodies(newTexts);
  return [...bodies(oldTexts)].filter(([id, body]) => now.has(id) && now.get(id) !== body).map(([id]) => id);
}

/** Tìm trên mã thật, không tính chú thích. Chuỗi thì chỉ nhận khi chỗ bắt đầu khớp là mã (dấu chấm, ngoặc, tên hàm, dấu nháy mở). */
function occurrences(source, { find }) {
  const { code, bare } = source;
  return [...bare.matchAll(find)].filter((m) => code[m.index] === bare[m.index] && code[m.index].trim())
    .filter((m) => !ownMethod(source, m)).map((m) => ({ at: m.index, line: lineAt(bare, m.index) }));
}

const BLOCK_OPEN = '([{';
const BLOCK_CLOSE = ')]}';
/** Vị trí dấu đóng khối mở ở at; không thấy thì hết tệp. */
function closing(code, at) {
  let depth = 0;
  for (let i = at; i < code.length; i++) {
    if (BLOCK_OPEN.includes(code[i])) depth++;
    else if (BLOCK_CLOSE.includes(code[i]) && --depth === 0) return i;
  }
  return code.length;
}

/** duong.route(…) với const duong = { route: … } khai ngay trong tệp: hàm của kịch bản, không phải của Playwright. */
function ownMethod({ code, bare }, match) {
  const name = /^\??\.\s*([\w$]+)/.exec(match[0])?.[1];
  const owner = name && /(?<![\w$.]|\.\s+)([\w$]+)\s*$/.exec(bare.slice(0, match.index))?.[1];
  const declared = owner && new RegExp(`\\bconst\\s+${owner.replaceAll('$', '\\$')}\\s*=\\s*(?=\\{)`).exec(code);
  if (!declared) return false;
  const from = declared.index + declared[0].length;
  return new RegExp(`[{,]\\s*(?:async\\s+)?${name.replaceAll('$', '\\$')}\\s*[:(]`).test(code.slice(from, closing(code, from)));
}

const DECLARED = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let|var)\s+([\w$]+)/gm;
/** Các khai báo ở ngoài cùng của tệp: { name, from, to }. Mỗi khai báo kéo dài tới khai báo hay test kế tiếp. */
function declarations(code) {
  const starts = [...code.matchAll(DECLARED)].map((m) => ({ name: m[1], from: m.index }));
  return starts.map((d) => {
    const body = code.slice(d.from);
    const end = /\n(?=[^\s})\]])/.exec(body); // dòng kế bắt đầu từ cột 0 là một câu khác
    return { ...d, to: d.from + (end?.index ?? body.length) };
  });
}

/**
 * Những test trong own có dùng tới mã ở vị trí at của tệp file, đi theo tên hàm qua các tệp trong sources.
 * Không lần ra được (mã nằm ngoài mọi hàm, gọi theo cách lạ) thì trả cả own: thà nhắc thừa còn hơn im.
 */
function testsUsing({ own, spec, file, at, sources }) {
  const start = declarations(sources.get(file).code).find((d) => at >= d.from && at < d.to);
  if (!start) return own;
  const tainted = new Set([start.name]);
  const mentions = (code) => [...tainted].some((n) => new RegExp(`(?<![\\w$])${n.replaceAll('$', '\\$')}(?![\\w$])`).test(code));
  for (let before = 0; before !== tainted.size;) {
    before = tainted.size;
    for (const { code } of sources.values()) {
      for (const d of declarations(code)) if (mentions(code.slice(d.from, d.to))) tainted.add(d.name);
      for (const m of code.matchAll(/([\w$]+)\s+as\s+([\w$]+)/g)) if (tainted.has(m[1])) tainted.add(m[2]);
    }
  }
  const rows = sources.get(spec).code.split('\n');
  const users = own.filter((o) => mentions(rows.slice(o.from - 1, o.to).join('\n')));
  return users.length ? users : own;
}

/** Tệp mà một import tương đối trỏ tới; không thấy thì null. Không theo bí danh của tsconfig. */
function resolveImport(from, spec, has) {
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  const bare = target.replace(/\.[cm]?jsx?$/, '');
  const tries = [target, ...['.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.js'].flatMap((e) => [target + e, bare + e])];
  return tries.find((p) => isJs(p) && has.has(p)) ?? null;
}

/**
 * dir: thư mục của việc. files: mọi tệp của repo. examples: [{ id, line }] của vi-du.md.
 * Trả { findings: [{ file, line, message, fix }], notes: { <mã>: [{ kind, action, message, file, line }] } }.
 */
export function readScripts({ dir, files, read, examples }) {
  const has = new Set(files);
  const sources = new Map();
  const load = (p) => {
    if (!sources.has(p)) {
      const text = read(p) ?? '';
      const { code, ranges } = splitSource(text);
      sources.set(p, { text, code, bare: withoutComments(text, ranges) });
    }
    return sources.get(p);
  };
  const importsOf = (p) => [...load(p).text.matchAll(IMPORT)].map((m) => resolveImport(p, m[2], has)).filter((f) => f && !/(?:^|\/)harness\//.test(f));
  const closure = (p, seen = new Set([p])) => {
    for (const next of importsOf(p)) if (!seen.has(next)) { seen.add(next); closure(next, seen); }
    return seen;
  };

  const findings = [];
  const notes = {};
  const byId = new Map();
  const known = new Map(examples.map((e) => [e.id, e]));
  const scripts = files.filter((p) => p.startsWith(`${dir}/`) && isScript(p)).sort();
  const shared = path.posix.dirname(dir);
  const inEvidence = (p) => p.startsWith(`${shared}/`);

  for (const file of scripts) {
    const { text, code } = load(file);
    const { tests, skips } = readTests(text);
    const skipped = new Set(skips.map((s) => s.line));
    for (const s of [...skips, ...[...code.matchAll(SKIP_FAIL)].map((m) => ({ line: lineAt(text, m.index), kind: 'fail' }))]) {
      findings.push({ file, line: s.line, message: `"${s.kind}": ví dụ bị bỏ qua hoặc được phép trượt thì không chứng minh gì`, fix: 'Bỏ đánh dấu này và sửa app hoặc kịch bản cho ví dụ chạy thật.' });
    }
    const own = [];
    for (const t of tests) {
      const id = CODE.exec(t.title)?.[1];
      const at = { file, line: t.line };
      if (!id && skipped.has(t.line)) continue;
      if (!t.literal) findings.push({ ...at, message: 'tên test phải là một chuỗi viết thẳng, không ghép, không chèn biến, để máy đọc được mã ví dụ', fix: "Viết: test('V1 Tên ví dụ', …)." });
      else if (!id) findings.push({ ...at, message: `tên test "${t.title}" không bắt đầu bằng mã ví dụ`, fix: "Đặt tên theo ví dụ: test('V1 Tên ví dụ', …). Không có ví dụ tương ứng thì thêm vào vi-du.md hoặc bỏ test này." });
      else if (!known.has(id)) findings.push({ ...at, message: `${id} không có trong vi-du.md`, fix: 'Sửa mã cho đúng, hoặc thêm ví dụ đó vào vi-du.md để người duyệt thấy.' });
      else if (byId.has(id)) findings.push({ ...at, message: `${id} đã có test ở ${byId.get(id).file}:${byId.get(id).line}`, fix: 'Mỗi ví dụ đúng một test. Gộp lại hoặc tách thành hai ví dụ.' });
      else byId.set(id, at);
      if (id && known.has(id)) own.push({ id, from: t.line, to: t.lastLine });
    }
    const reached = new Map([...closure(file)].map((p) => [p, load(p)]));
    for (const helper of reached.keys()) {
      for (const s of SHORTCUTS) {
        for (const { at, line } of occurrences(load(helper), s)) {
          const inside = helper === file ? own.filter((o) => line >= o.from && line <= o.to) : [];
          for (const { id } of inside.length ? inside : testsUsing({ own, spec: file, file: helper, at, sources: reached })) {
            notes[id] ??= [];
            if (!notes[id].some((n) => n.kind === s.kind)) notes[id].push({ kind: s.kind, action: s.action, message: s.message, file: helper, line });
          }
        }
      }
    }
  }

  for (const e of examples) {
    if (!byId.has(e.id)) findings.push({ file: `${dir}/vi-du.md`, line: e.line, message: `${e.id} chưa có test nào trong ${dir}`, fix: `Thêm vào kịch bản: test('${e.id} …', …), gọi đúng tên hàm test.` });
  }

  // Tệp trong thư mục việc thì soi hết, kể cả tệp chưa ai import. Tệp ngoài thư mục bằng chứng thì chỉ soi
  // khi nó dùng Playwright, vì .route( ở mã máy chủ là chuyện khác.
  const suspects = new Set([...files.filter((p) => p.startsWith(`${dir}/`) && isJs(p)), ...scripts.flatMap((p) => [...closure(p)])]);
  for (const file of suspects) {
    if (!inEvidence(file) && !PLAYWRIGHT.test(load(file).text)) continue;
    for (const f of FAKES) findings.push(...occurrences(load(file), f).map(({ line }) => ({ file, line, message: f.message, fix: FAKE_FIX })));
  }
  return { findings, notes };
}
