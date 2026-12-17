// Luật 7: không thêm chỗ tắt lint hay tắt kiểu. Chỗ có sẵn ở mốc thì để yên.
import { addedOccurrences, bothSides } from '../lib/added.mjs';
import { isMarkup, lineAt, splitSource } from '../lib/source.mjs';

const SCANNED = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|jsonc?)$/;

// Đếm riêng từng nhóm, để nới từ "một dòng" thành "cả tệp" vẫn bị bắt dù tổng không tăng.
const DIRECTIVES = [
  ['tắt lint một dòng', /^eslint-disable-(?:next-line|line)\b/],
  ['tắt lint cả đoạn hoặc cả tệp', /^eslint-disable\b/],
  ['tắt kiểu một dòng', /^@ts-(?:ignore|expect-error)\b/],
  ['tắt kiểu cả tệp', /^@ts-nocheck\b/],
  ['tắt lint cả đoạn hoặc cả tệp (Biome)', /^biome-ignore-(?:all|start)\b/],
  ['tắt lint một dòng (Biome)', /^biome-ignore(?!-)\b/],
];

/** Công cụ chỉ nhận lệnh tắt ở đầu chú thích, nên chỉ xét chữ đầu của mỗi dòng chú thích. */
function findDirectives(text, path) {
  const found = [];
  const lines = text.split('\n');
  for (const [start, end] of splitSource(text, { markup: isMarkup(path) }).ranges) {
    const first = lineAt(text, start);
    text.slice(start, end).split('\n').forEach((raw, i) => {
      const body = raw.replace(i ? /^[\s*]+/ : /^(?:\/\/+|\/\*+|<!--)\s*/, '');
      const [kind] = DIRECTIVES.find(([, re]) => re.test(body)) ?? [];
      if (!kind) return;
      const line = first + i;
      // Khóa gồm cả dòng được tắt: chỉ chuyển đúng chỗ cũ sang tệp khác mới tính là dời.
      const key = `${lines[line - 1].trim()}\n${(lines[line] ?? '').trim()}`;
      found.push({ line, kind, key, text: body.match(/^[@\w-]+/)[0] });
    });
  }
  return found;
}

export default {
  id: 'no-suppressions',
  title: 'Không tắt lint, tắt kiểu',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const findings = addedOccurrences(bothSides(ctx, (p) => SCANNED.test(p), findDirectives)).map((o) => ({
      file: o.file, line: o.line, message: `mới thêm ${o.text}: ${o.kind}`,
      fix: 'Sửa đúng chỗ công cụ báo rồi bỏ dòng tắt. Không sửa được thì xin ngoại lệ trong harness.json.',
    }));
    return { status: findings.length ? 'fail' : 'ok', findings };
  },
};
