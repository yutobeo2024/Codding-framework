// Hai điều trang bằng chứng phải nói về báo cáo soát ngay ở đầu: báo cáo có phải của bản này không, và trong đó còn gì chưa ổn.
import fs from 'node:fs';
import path from 'node:path';

import { git } from './git.mjs';
import { parseReport } from './review-report.mjs';
import { secondScope } from './second-scope.mjs';

const count = (n, words) => (n ? [`${n} ${words}`] : []);

// Người soát viết tay, nên nhận cả dấu ·, bảng, gạch ngang, ngoặc, tiêu đề và "**Quan trọng:**". Chữ "quan trọng" trong câu văn thì không tính.
const SERIOUS = /(?:·\s*\**|(?:^\s*(?:[-*+]\s+|\d+[.)]\s+)?|\|\s*|\s[-–—]\s+|[[(])\**)(?:Quan trọng|Chặn gộp)(?:(?<=·\s*\**(?:Quan trọng|Chặn gộp))|\**\s*(?:$|[|:·\])]|[-–—]\s))/i;
const SERIOUS_HEADING = /^#{1,6}\s+(?:\d+[.)]\s*)?\**(?:Quan trọng|Chặn gộp)\b/i;
const NOTHING = /^[\s|:*·–—-]*(?:không (?:có|thấy|còn)|chưa thấy|0(?!\d))/i;
// "Đã sửa" chỉ là lời báo khi đứng đầu một đoạn và nói trọn ở đó. "Giá khách đã sửa vẫn được tin", "Đã sửa thử nhưng không hết" là lời tả lỗi.
const FIXED = new RegExp([
  String.raw`(?:^[\s>*_~+#–—•✅✔☑\uFE0F-]*(?:\d+[.)][\s*_~✅✔☑\uFE0F]*)?|[·|:;.,([–—][\s*_~✅✔☑\uFE0F]*|\s-\s[\s*_~✅✔☑\uFE0F]*)đã (?:được )?(?:sửa|vá)(?=[\s*_~]*(?:`,
  String.raw`$|[·|:;.,(\]–—]|-\s|\)[\s*_~]*(?:$|[·|:;.,\]–—]|-\s)|(?:rồi|xong|hết|ngày|bằng cách)(?!\p{L})|(?:và |có |kèm |thêm |đã ){1,3}test(?!\p{L})|`,
  String.raw`(?:ở|trong|tại|từ|bằng) (?:bản|commit|nhánh|PR|lần|lượt|đợt|vòng)(?!\p{L})|(?:ở|trong|tại) [\x60*]*[\w@.-]*(?:\/|\.[a-z]{2,4}(?!\p{L}))|(?:ở|trong|tại|từ|bằng) [\x60*]*[0-9a-f]{7,40}(?![\p{L}\d])))`,
].join(''), 'giu');
const FIXED_GROUP = /^#{1,6}\s+(?:(?:các|những)\s+)?(?:lỗi|phát hiện|mục|điểm)\s+(?:(?:quan trọng|chặn gộp|nặng)\s+)?đã (?:sửa|vá)[\s*:.()\d]*$/i;
/** Nói thẳng là còn dở: đứng đâu trong dòng cũng tính, vì "API: chưa sửa; giao diện: đã sửa" là chưa xong. */
const HALF = /chưa (?:sửa|vá|hết)|(?<!không )còn (?:lỗi|sót|hở)|một (?:nửa|phần)/i;
const STILL = /tuy nhiên|không hết|vẫn (?!xanh|đạt|đúng|chạy)/i;
const NOT_REALLY = /chưa (?:gộp|xong|đủ|đẩy|commit|merge|phát hành|triệt để|hoàn|kiểm lại|thử|chạy|có test)|nhưng|tạm (?:thời|ổn|bợ|vá)|hoàn tác|revert|bị mở lại|test đỏ(?!.*xanh)|lại (?:hỏng|lỗi|sai|lộ)|(?:sai|hỏng|lỗi|lộ|bị|được) như cũ|cần (?:kiểm|thử|xem|soát)|(?:bản|nhánh|PR) (?:khác|sau)/i;
/** Các chữ khác chỉ xét phần đứng sau lời báo cuối cùng: "gọi thẳng vẫn được · đã sửa" là đã sửa, "đã sửa, gọi thẳng vẫn được" thì chưa. */
function saysFixed(line) {
  if (HALF.test(line)) return false;
  if (FIXED_GROUP.test(line)) return true;
  const said = [...line.replace(/\s+/g, ' ').matchAll(FIXED)].at(-1);
  const rest = said?.input.slice(said.index + said[0].length);
  return Boolean(said) && !NOT_REALLY.test(rest) && !STILL.test(rest);
}

/** "Không thấy chỗ nào còn lỗi chưa vá" là ổn; "Không push vì còn lỗi chưa vá" thì không. */
const hasUnpatched = (text) => text.split(/[.!\n]/).some((s) => /chưa vá.*KHÔNG push/i.test(s) || (/còn lỗi chưa vá/i.test(s) && !/không (?:(?:thấy|có|phát hiện)\b.*)?\s*còn lỗi chưa vá/i.test(s)));

/** Điều chưa ổn báo cáo tự ghi, nặng trước: [lời]. Báo cáo sai dạng thì luật review báo, ở đây chỉ kể thứ đọc được. */
export function alarmsOf(text) {
  const { verdicts, answers, unread } = parseReport(text);
  const flat = text.normalize('NFC');
  const said = (word) => verdicts.filter((v) => v.verdict === word).length;
  return [
    ...count(said('có hại'), 'chỗ có hại'),
    ...count(answers.filter((a) => a.said === 'tái hiện được').length, 'nghi ngờ tái hiện được'),
    ...count(openFindings(flat).length, 'phát hiện quan trọng'),
    ...(hasUnpatched(flat) ? ['còn lỗi chưa vá'] : []),
    ...count(said('chưa rõ'), 'chỗ chưa rõ'),
    ...count(unread?.length ?? 0, 'tệp Nặng chưa xem'),
  ];
}

/** Dòng riêng ghi đã sửa: "Đã sửa.", "- Đã vá ở bản này", "**Trạng thái:** đã sửa". Câu kể "chỗ này đã sửa ở lần trước nhưng…" thì không tính. */
const FIXED_LINE = /^[\s>*_+–—•✅✔☑\uFE0F-]*(?:(?:trạng thái|tình trạng|hiện trạng|kết quả)[\s*]*:[\s*✅✔☑\uFE0F]*)?đã (?:được )?(?:sửa|vá)(?!\p{L})/iu;
/** Dòng nói tiếp ngay sau lời báo mà cho biết còn lỗi thì lời báo không tính. */
function saysFixedIn(lines) {
  const at = lines.findLastIndex((l) => FIXED_LINE.test(l) && saysFixed(l));
  return at >= 0 && !lines.some((l) => /chưa (?:sửa|vá)/i.test(l)) && !lines.slice(at + 1).some((l) => STILL.test(l));
}
const headingLevel = (line) => /^(#{1,6})\s/.exec(line)?.[1].length ?? 0;
const indentOf = (line) => /^\s*/.exec(line)[0].length;
const WIDTH = 200;
const plain = (line) => { const s = line.replace(/^[\s#>*+-]+/, '').replace(/[*`]/g, '').replace(/\s+/g, ' ').trim(); return s.length > WIDTH ? `${s.slice(0, WIDTH)}…` : s; };

/** Phần thuộc về dòng i: tiêu đề thì tới tiêu đề ngang cấp kế tiếp, mục thì tới dòng không còn thụt vào trong nó. */
function under(lines, i) {
  const level = headingLevel(lines[i]);
  const out = [];
  for (const line of lines.slice(i + 1)) {
    const next = headingLevel(line);
    if (level ? next && next <= level : next || (line.trim() && indentOf(line) <= indentOf(lines[i]))) break;
    out.push(line);
  }
  return out;
}

/**
 * Các phát hiện nặng chưa sửa, mỗi cái một câu. Mức có thể ghi ở từng dòng, ở cuối tiêu đề ("### 1. … · Quan trọng"), hay ở
 * tiêu đề nhóm "## Quan trọng": khi đó mỗi mục hay tiêu đề con là một phát hiện, không có mục nào thì cả đoạn là một.
 * Chữ "đã sửa" nhận ở chính dòng đó, ở dòng riêng ngay dưới, và ở tiêu đề bao ngoài. all: kể cả cái đã ghi sửa.
 * Trả [{ text, line }]; line là dòng ghi mức, để phân biệt hai phát hiện trùng chữ.
 */
function openFindings(text, { all = false } = {}) {
  const isFixed = (line) => !all && saysFixed(line);
  const fixedIn = (some) => !all && saysFixedIn(some);
  const lines = text.split(/\r?\n/);
  const out = [];
  // Các tiêu đề đang bao dòng hiện tại: { level, fixed, group, item }. item: tiêu đề tự nó là một phát hiện; marks là các dòng
  // bên trong lại ghi mức. Một dòng thì là nói lại chính nó, từ hai dòng thì mỗi dòng mới là một phát hiện.
  const stack = [];
  const close = ({ group, item, fixed }) => {
    if (group && !group.items && group.first && !fixed) out.push(group.first);
    if (item && !fixed) out.push(...(item.marks.length > 1 ? item.marks : [{ text: item.text, line: item.marks[0]?.line ?? item.line }]));
  };
  const report = (line, i) => { (stack.findLast((h) => h.item)?.item.marks ?? out).push({ text: plain(line), line: i }); };
  lines.forEach((line, i) => {
    const level = headingLevel(line);
    const mark = SERIOUS.exec(line);
    const marked = mark && !NOTHING.test(line.slice(mark.index + mark[0].length));
    if (level) {
      while (stack.length && stack.at(-1).level >= level) close(stack.pop());
      const parent = stack.at(-1);
      const fixed = Boolean(parent?.fixed) || isFixed(line);
      if (SERIOUS_HEADING.test(line)) {
        // Trong một nhóm, từng mục tự ghi đã sửa hay chưa; một dòng "đã sửa" không được che cả nhóm.
        stack.push({ level, fixed, group: { items: 0, first: null } });
        return;
      }
      const isItem = !NOTHING.test(line.replace(/^#+/, '')) && (marked || Boolean(parent?.group));
      if (isItem && parent?.group) parent.group.items++;
      // Dòng thụt vào là của riêng mục chứa nó, không nói cho cả tiêu đề.
      const settled = fixed || fixedIn(under(lines, i).filter((l) => !indentOf(l)));
      if (isItem && !settled && stack.some((h) => h.item)) report(line, i);
      stack.push({ level, fixed: settled, item: isItem && !stack.some((h) => h.item) ? { text: plain(line), line: i, marks: [] } : null });
      return;
    }
    const top = stack.at(-1);
    if (!line.trim() || isFixed(line) || top?.fixed) { if (top?.group && isFixed(line) && FIXED_LINE.test(line) && !top.group.items) top.group.first = null; return; }
    const isItem = /^(?:[-*+]|\d+[.)])\s/.test(line);
    if (top?.group && NOTHING.test(line)) return;
    if (marked || (top?.group && isItem)) {
      if (top?.group) top.group.items++;
      if (!fixedIn(under(lines, i))) report(line, i);
    } else if (top?.group) top.group.first ??= { text: plain(line), line: i };
  });
  while (stack.length) close(stack.pop());
  return out;
}

/**
 * Điều báo cáo toàn phần còn nêu, mỗi điều một câu cho người không đọc code: { severe, settled, doubts }. severe chặn việc ra mắt.
 * settled là điều không chặn vì báo cáo ghi đã sửa: vẫn kể ra, vì máy chỉ đọc chữ, đọc nhầm thì chủ dự án còn thấy.
 * doubts là chỗ người soát ghi "chưa rõ": chỉ kể ra, vì chặn thì người soát bị ép ghi "vô hại" cho xong.
 * Tệp chưa xem không nằm ở đây: luật review vốn đã đỏ vì nó.
 */
export function launchSigns(text) {
  const { verdicts, answers } = parseReport(text);
  const flat = text.normalize('NFC');
  const place = (v) => `${v.place ? ` ở ${v.place}` : ''}${v.reason ? `: ${v.reason}` : ''}`;
  const said = (word, fixed = false) => verdicts.filter((v) => v.verdict === word && saysFixed(v.reason ?? '') === fixed);
  const harmful = (v) => `chỗ có hại${place(v)}`;
  const reproduced = (fixed) => answers.filter((a) => a.said === 'tái hiện được' && saysFixed(a.reason) === fixed).map((a) => `nghi ngờ của người soát thứ hai đã tái hiện được: ${a.reason}`);
  const open = openFindings(flat);
  const unpatched = hasUnpatched(flat.replace(/còn lỗi chưa vá[\s*]*[:?][\s*]*không(?: có)?[\s*.]*$/gimu, ''));
  return {
    severe: [
      ...said('có hại').map(harmful),
      ...reproduced(false),
      ...open.map((f) => `phát hiện quan trọng: ${f.text}`),
      ...(unpatched ? ['còn lỗi chưa vá'] : []),
    ],
    settled: [...said('có hại', true).map(harmful), ...reproduced(true), ...openFindings(flat, { all: true }).filter((f) => !open.some((o) => o.line === f.line)).map((f) => f.text)],
    doubts: said('chưa rõ').map((v) => `chỗ chưa rõ${place(v)}`),
  };
}

/**
 * Báo cáo của việc thường không mang mã nội dung, nên so theo thứ tự: nó không nằm trong thay đổi này, hoặc code đổi sau nó, là soát bản cũ.
 * Không hỏi được git thì coi là cũ. Báo cáo chưa commit thì so giờ sửa tệp, nên không thấy được tệp code bị xóa sau đó.
 */
export function isOutdated(ctx, file) {
  const { root, base } = ctx;
  if (base.sha && !ctx.changes.some((c) => c.path === file)) return true;
  const { names } = secondScope(ctx);
  if (!names.length) return false;
  const ask = (...args) => { const r = git(root, ['--literal-pathspecs', ...args]); return r.code === 0 ? r.stdout.trim() : null; };
  const pending = (...files) => ask('status', '--porcelain', '--untracked-files=all', '--', ...files) !== '';
  if (pending(file)) {
    const time = (p) => fs.statSync(path.join(root, p), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    return names.some((p) => time(p) > time(file));
  }
  const last = ask('log', '-1', '--format=%H', '--', file);
  return !last || pending(...names) || ask('log', '-1', '--format=%H', `${last}..HEAD`, ...(base.sha ? [`^${base.sha}`] : []), '--', ...names) !== '';
}
