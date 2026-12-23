// Hai điều trang bằng chứng phải nói về báo cáo soát ngay ở đầu: báo cáo có phải của bản này không, và trong đó còn gì chưa ổn.
import fs from 'node:fs';
import path from 'node:path';

import { git } from './git.mjs';
import { parseReport } from './review-report.mjs';
import { secondScope } from './second-scope.mjs';

const count = (n, words) => (n ? [`${n} ${words}`] : []);

/** Điều chưa ổn báo cáo tự ghi, nặng trước: [lời]. Báo cáo sai dạng thì luật review báo, ở đây chỉ kể thứ đọc được. */
export function alarmsOf(text) {
  const { verdicts, answers, unread } = parseReport(text);
  const flat = text.normalize('NFC');
  const said = (word) => verdicts.filter((v) => v.verdict === word).length;
  return [
    ...count(said('có hại'), 'chỗ có hại'),
    ...count(answers.filter((a) => a.said === 'tái hiện được').length, 'nghi ngờ tái hiện được'),
    ...count((flat.match(/·\s*\**Quan trọng/gi) ?? []).length, 'phát hiện quan trọng'),
    ...(/(?<!không\s+)còn lỗi chưa vá/i.test(flat) ? ['còn lỗi chưa vá'] : []),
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
