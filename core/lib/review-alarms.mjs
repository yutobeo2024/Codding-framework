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
const isFixed = (line) => /đã (?:sửa|vá)/i.test(line) && !/chưa (?:sửa|vá)|còn (?:lỗi|sót|hở)|một (?:nửa|phần)/i.test(line);

/** Số phát hiện nặng chưa ghi là đã sửa. Dưới tiêu đề "Quan trọng" thì mỗi mục là một phát hiện, không có mục nào thì cả đoạn là một. */
function seriousCount(text) {
  let total = 0;
  let group = null; // đang ở dưới tiêu đề: { items, words }
  const close = () => { if (group) total += group.items || (group.words ? 1 : 0); group = null; };
  for (const line of text.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) { close(); if (SERIOUS_HEADING.test(line)) group = { items: 0, words: 0 }; continue; }
    if (!line.trim() || isFixed(line)) continue;
    const mark = SERIOUS.exec(line);
    if (group) {
      if (NOTHING.test(line)) continue;
      if (mark || /^(?:[-*+]|\d+[.)])\s/.test(line)) group.items++; else group.words++;
    } else if (mark && !NOTHING.test(line.slice(mark.index + mark[0].length))) total++;
  }
  close();
  return total;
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
    ...count(seriousCount(flat), 'phát hiện quan trọng'),
    ...(hasUnpatched(flat) ? ['còn lỗi chưa vá'] : []),
    ...count(said('chưa rõ'), 'chỗ chưa rõ'),
    ...count(unread?.length ?? 0, 'tệp Nặng chưa xem'),
  ];
}

/** Dòng riêng ghi đã sửa: "Đã sửa.", "- Đã vá ở bản này", "**Trạng thái:** đã sửa". Câu kể "chỗ này đã sửa ở lần trước nhưng…" thì không tính. */
const FIXED_LINE = /^[\s>*_+–—•-]*(?:(?:trạng thái|tình trạng|hiện trạng|kết quả)[\s*]*:[\s*]*)?đã (?:sửa|vá)(?!\p{L})/iu;
const fixedIn = (lines) => lines.some((l) => FIXED_LINE.test(l) && isFixed(l)) && !lines.some((l) => /chưa (?:sửa|vá)/i.test(l));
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
 * Các phát hiện nặng chưa sửa, mỗi cái một câu. Chặt hơn seriousCount vì ở đây nó chặn việc ra mắt: nhận cả mức ghi ở tiêu đề
 * ("### 1. … · Quan trọng") và tiêu đề con dưới "## Quan trọng"; bù lại, nhận chữ "đã sửa" ở dòng dưới và ở tiêu đề bao ngoài.
 */
function openFindings(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  const stack = []; // các tiêu đề đang bao dòng hiện tại: { level, fixed, group }
  const close = (h) => { if (h.group && !h.group.items && h.group.first && !h.fixed) out.push(h.group.first); };
  lines.forEach((line, i) => {
    const level = headingLevel(line);
    const mark = SERIOUS.exec(line);
    const marked = mark && !NOTHING.test(line.slice(mark.index + mark[0].length));
    if (level) {
      while (stack.length && stack.at(-1).level >= level) close(stack.pop());
      const parent = stack.at(-1);
      const fixed = Boolean(parent?.fixed) || isFixed(line) || fixedIn(under(lines, i));
      const isGroup = SERIOUS_HEADING.test(line);
      const nothing = NOTHING.test(line.replace(/^#+/, ''));
      if (!isGroup && !nothing && (marked || parent?.group)) {
        if (parent?.group) parent.group.items++;
        if (!fixed) out.push(plain(line));
      }
      // Trong một nhóm, từng mục tự ghi đã sửa hay chưa; một dòng "đã sửa" không được che cả nhóm.
      stack.push(isGroup ? { level, fixed: Boolean(parent?.fixed) || isFixed(line), group: { items: 0, first: null } } : { level, fixed, group: null });
      return;
    }
    const top = stack.at(-1);
    if (!line.trim() || isFixed(line) || top?.fixed) { if (top?.group && isFixed(line) && FIXED_LINE.test(line) && !top.group.items) top.group.first = null; return; }
    const isItem = /^(?:[-*+]|\d+[.)])\s/.test(line);
    if (top?.group && NOTHING.test(line)) return;
    if (marked || (top?.group && isItem)) {
      if (top?.group) top.group.items++;
      if (!fixedIn(under(lines, i))) out.push(plain(line));
    } else if (top?.group) top.group.first ??= plain(line);
  });
  while (stack.length) close(stack.pop());
  return out;
}

/**
 * Điều báo cáo toàn phần còn nêu, mỗi điều một câu cho người không đọc code: { severe, doubts }. severe chặn việc ra mắt.
 * doubts là chỗ người soát ghi "chưa rõ": chỉ kể ra, vì chặn thì người soát bị ép ghi "vô hại" cho xong.
 * Tệp chưa xem không nằm ở đây: luật review vốn đã đỏ vì nó.
 */
export function launchSigns(text) {
  const { verdicts, answers } = parseReport(text);
  const flat = text.normalize('NFC');
  const place = (v) => `${v.place ? ` ở ${v.place}` : ''}${v.reason ? `: ${v.reason}` : ''}`;
  const said = (word) => verdicts.filter((v) => v.verdict === word && !isFixed(v.reason ?? ''));
  const unpatched = hasUnpatched(flat.replace(/còn lỗi chưa vá[\s*]*[:?][\s*]*không(?: có)?[\s*.]*$/gimu, ''));
  return {
    severe: [
      ...said('có hại').map((v) => `chỗ có hại${place(v)}`),
      ...answers.filter((a) => a.said === 'tái hiện được' && !isFixed(a.reason)).map((a) => `nghi ngờ của người soát thứ hai đã tái hiện được: ${a.reason}`),
      ...openFindings(flat).map((f) => `phát hiện quan trọng: ${f}`),
      ...(unpatched ? ['còn lỗi chưa vá'] : []),
    ],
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
