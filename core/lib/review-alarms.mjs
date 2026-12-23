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
