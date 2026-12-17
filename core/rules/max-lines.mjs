// Luật 10: tệp mã nguồn không quá dài. Tệp vốn quá dài thì chỉ được ngắn đi.
import { changedText } from '../lib/changed-text.mjs';
import { matchAny } from '../lib/glob.mjs';
import { isSource } from '../lib/source.mjs';

const FIX = 'Tách phần việc nghiệp vụ riêng ra tệp có tên nói rõ việc đó. Không cắt kiểu "phần 1, phần 2", không dồn nhiều lệnh vào một dòng.';

/** Số dòng như trình soạn thảo hiện; dấu xuống dòng ở cuối tệp không tạo thêm dòng. */
export function countLines(text) {
  const parts = text.split(/\r\n|\n|\r/);
  return parts.at(-1) === '' ? parts.length - 1 : parts.length;
}

export default {
  id: 'max-lines',
  title: 'Độ dài tệp',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const { read, readBase } = changedText(ctx);
    const { limit, exclude } = ctx.config.maxLines;
    const counted = (path) => isSource(path) && !matchAny(path, exclude);
    const findings = [];
    for (const c of ctx.changes) {
      if (c.status === 'D' || !counted(c.path)) continue;
      const now = countLines(read(c.path) ?? '');
      if (now <= limit) continue;
      const oldPath = c.oldPath ?? c.path;
      const before = counted(oldPath) ? countLines(readBase(oldPath) ?? '') : 0;
      if (before > limit && now <= before) continue;
      const message = before > limit
        ? `${now} dòng, tệp vốn đã quá dài nên không được dài hơn bản ở mốc (${before} dòng)`
        : `${now} dòng, vượt hạn ${limit} dòng`;
      findings.push({ file: c.path, message, fix: FIX });
    }
    return { status: findings.length ? 'fail' : 'ok', findings };
  },
};
