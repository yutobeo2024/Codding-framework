// Luật 10: tệp mã nguồn không quá dài. Tệp vốn quá dài thì chỉ được ngắn đi.
import { changedText } from '../lib/changed-text.mjs';
import { matchAny } from '../lib/glob.mjs';
import { isJs, isSource } from '../lib/source.mjs';
import { hasTests } from '../lib/test-scan.mjs';

const FIX = 'Tách phần việc nghiệp vụ riêng ra tệp có tên nói rõ việc đó. Không cắt kiểu "phần 1, phần 2", không dồn nhiều lệnh vào một dòng.';
const TEST_NAME = /\.(?:test|spec)\.[^./]+$/;
const MIN_LINE = 8; // dòng ngắn như "});" tệp nào cũng có, không nói lên nguồn gốc

/** Số dòng như trình soạn thảo hiện; dấu xuống dòng ở cuối tệp không tạo thêm dòng. */
export function countLines(text) {
  const parts = text.split(/\r\n|\n|\r/);
  return parts.at(-1) === '' ? parts.length - 1 : parts.length;
}

const tellingLines = (text) => new Set(text.split('\n').map((l) => l.trim()).filter((l) => l.length >= MIN_LINE));

/** Quá nửa tệp nguồn old đã rời chỗ cũ và nằm trong text: text là chính tệp đó mang tên khác. */
function cameFrom(old, left, text) {
  const lines = [...tellingLines(old)];
  const stay = tellingLines(left);
  const here = tellingLines(text);
  return lines.length > 0 && lines.filter((l) => here.has(l) && !stay.has(l)).length * 2 > lines.length;
}

export default {
  id: 'max-lines',
  title: 'Độ dài tệp',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const { read, readBase } = changedText(ctx);
    const { limit, exclude } = ctx.config.maxLines;
    const countedName = (path) => isSource(path) && !matchAny(path, exclude);
    const emptyTest = (path, text) => TEST_NAME.test(path) && isJs(path) && !hasTests(text);
    const counted = (path, text) => countedName(path) || emptyTest(path, text);

    // Tệp nguồn biến thành tệp mang tên được loại trừ. Phình quá gấp đôi thì git không nhận là đổi tên,
    // nên tìm thêm theo nội dung.
    const sourceOf = (c, text) => {
      if (c.oldPath) return countedName(c.oldPath) ? c.oldPath : null;
      if (c.status !== 'A') return null;
      return ctx.changes.find((o) => (o.status === 'D' || o.status === 'M') && countedName(o.path)
        && cameFrom(readBase(o.path) ?? '', o.status === 'D' ? '' : read(o.path) ?? '', text))?.path ?? null;
    };

    const findings = [];
    for (const c of ctx.changes) {
      if (c.status === 'D' || !isSource(c.path)) continue;
      const text = read(c.path) ?? '';
      const now = countLines(text);
      if (now <= limit) continue;
      let oldPath = c.oldPath ?? c.path;
      let why = '';
      if (!countedName(c.path)) {
        const source = sourceOf(c, text);
        if (source && (c.oldPath || !hasTests(text))) {
          oldPath = source;
          why = `; vẫn tính dù tên này được loại trừ, vì nội dung từ tệp nguồn ${source}`;
        } else if (emptyTest(c.path, text)) why = '; mang tên test nhưng không có test nào nên tính như mã nguồn';
        else continue;
      }
      const old = readBase(oldPath) ?? '';
      const before = counted(oldPath, old) ? countLines(old) : 0;
      if (before > limit && now <= before) continue;
      const message = before > limit
        ? `${now} dòng, tệp vốn đã quá dài nên không được dài hơn bản ở mốc (${before} dòng)`
        : `${now} dòng, vượt hạn ${limit} dòng`;
      findings.push({ file: c.path, message: message + why, fix: FIX });
    }
    return { status: findings.length ? 'fail' : 'ok', findings };
  },
};
