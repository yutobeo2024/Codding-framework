// Luật 7: không thêm chỗ tắt lint hay tắt kiểu. Chỗ có sẵn ở mốc thì để yên.
import { addedOccurrences, bothSides } from '../lib/added.mjs';
import { isMarkup, lineAt, splitSource } from '../lib/source.mjs';

const SCANNED = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|css|scss|jsonc?)$/;
const ALL = 'mọi luật';
const LINE = 'tắt lint một dòng';
const FILE = 'tắt lint cả đoạn hoặc cả tệp';

const eslintRules = (rest) => rest.replace(/\s-{2,}\s.*$/s, '').split(',').map((s) => s.trim()).filter(Boolean);
const biomeRules = (rest) => rest.split(':')[0].split(/\s+/).filter((r) => r && r !== 'lint');

/** Luật bị tắt trong chú thích "eslint luật: off". Bỏ phần tùy chọn {…} trước, vì trong đó cũng có số 0. */
function configuredOff(rest) {
  let flat = rest;
  while (/\{[^{}]*\}/.test(flat)) flat = flat.replace(/\{[^{}]*\}/g, '');
  return [...flat.matchAll(/([@\w/-]+)["']?\s*:\s*\[?\s*["']?(?:off|0)(?![\w.])/g)].map((m) => m[1]);
}

// Đếm theo nhóm và theo tên luật: nới từ một dòng thành cả tệp, hay thêm tên vào dòng có sẵn, đều là mới.
const DIRECTIVES = [
  { group: LINE, re: /^(?:eslint|oxlint)-disable-(?:next-line|line)\b/, rules: eslintRules },
  { group: FILE, re: /^(?:eslint|oxlint)-disable\b/, rules: eslintRules },
  { group: FILE, re: /^eslint(?=\s|$)/, rules: configuredOff, blockOnly: true },
  { group: 'tắt kiểu một dòng', re: /^@ts-(?:ignore|expect-error)\b/ },
  { group: 'tắt kiểu cả tệp', re: /^@ts-nocheck\b/ },
  { group: FILE, re: /^biome-ignore-(?:all|start)\b/, rules: biomeRules },
  { group: LINE, re: /^biome-ignore(?!-)\b/, rules: biomeRules },
];

/** Công cụ chỉ nhận lệnh tắt ở đầu chú thích, nên chỉ xét chữ đầu của mỗi dòng chú thích. */
function findInComment(comment) {
  const found = [];
  const lines = comment.replace(/(?:\*\/|-->)\s*$/, '').split('\n');
  const bodies = lines.map((raw, i) => raw.replace(i ? /^[\s*]+/ : /^(?:\/\/+|\/\*+|<!--)\s*/, '').trim());
  for (const [i, body] of bodies.entries()) {
    const d = DIRECTIVES.find(({ re, blockOnly }) => re.test(body)
      && (!blockOnly || (comment.startsWith('/*') && bodies.slice(0, i).every((b) => !b))));
    if (!d) continue;
    const [name] = body.match(d.re);
    if (!d.rules) { found.push({ i, group: d.group, name, rules: [''] }); continue; }
    // Danh sách luật có thể kéo xuống các dòng sau của cùng chú thích.
    const rules = d.rules([body.slice(name.length), ...bodies.slice(i + 1)].join('\n'));
    found.push({ i, group: d.group, name, rules: rules.length || d.blockOnly ? [...new Set(rules)] : [ALL] });
    break;
  }
  return found;
}

function findDirectives(text, path) {
  const found = [];
  for (const [start, end] of splitSource(text, { markup: isMarkup(path) }).ranges) {
    const directives = findInComment(text.slice(start, end));
    if (!directives.length) continue;
    const first = lineAt(text, start);
    // Đoạn mã được tắt: phần đứng trước chú thích cùng dòng, và dòng ngay sau chú thích.
    const before = text.slice(text.lastIndexOf('\n', start - 1) + 1, start).trim();
    const guarded = `${before}\n${(text.slice(end).split('\n', 2)[1] ?? '').trim()}`;
    for (const { i, group, name, rules } of directives) {
      for (const rule of rules) {
        const kind = `${group}|${rule}`;
        found.push({ line: first + i, kind, key: `${kind}|${guarded}`, group, name, rule, guarded });
      }
    }
  }
  return found;
}

/** Trước đó đã tắt mọi luật ở đúng chỗ này, nay chỉ còn tắt một luật: là thu hẹp, không phải thêm. */
function isNarrowed(o, side) {
  const wide = (list) => list.filter((x) => x.group === o.group && x.rule === ALL && (o.group === FILE || x.guarded === o.guarded)).length;
  return o.rule !== ALL && wide(side.before()) > wide(side.after());
}

export default {
  id: 'no-suppressions',
  title: 'Không tắt lint, tắt kiểu',
  modes: ['fast', 'full'],
  async run(ctx) {
    if (!ctx.base.sha) return { status: 'ok' };
    const sides = bothSides(ctx, (p) => SCANNED.test(p), findDirectives);
    const added = addedOccurrences(sides).filter((o) => !isNarrowed(o, sides.find((s) => s.path === o.file)));
    const perDirective = Map.groupBy(added, (o) => `${o.file}:${o.line}:${o.name}`);
    const findings = [...perDirective.values()].map(([o, ...more]) => {
      const rules = [o, ...more].map((x) => x.rule).filter(Boolean).join(', ');
      return {
        file: o.file, line: o.line, message: `mới thêm ${o.name}${rules ? ` (${rules})` : ''}: ${o.group}`,
        fix: 'Sửa đúng chỗ công cụ báo rồi bỏ dòng tắt. Không sửa được thì xin ngoại lệ cho luật no-suppressions trong harness.json.',
      };
    });
    return { status: findings.length ? 'fail' : 'ok', findings };
  },
};
