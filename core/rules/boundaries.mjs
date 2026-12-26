// Luật 8: code ngoài một tính năng chỉ được gọi nó qua hai cửa, index.ts và ui/index.ts.
import fs from 'node:fs';
import path from 'node:path';

import { emptyRoots, featureRoots, findTool, isSource, lineOf, locate, scan, sourcesOnDisk } from '../lib/depcruise.mjs';
import { DEFAULTS } from '../lib/config.mjs';
import { listFiles } from '../lib/git.mjs';
import { matchAny } from '../lib/glob.mjs';
import { globEdges } from '../lib/import-glob.mjs';
import { judge } from '../lib/known-violations.mjs';
import { collectBrowserUnsafe } from './browser-safe.mjs';

const ID = 'boundaries';
const DOORS = ['index.ts', 'ui/index.ts'];
// Import không lần ra được mà trông như trỏ vào chính repo. Gói npm thiếu thì phép kiểm kiểu đã báo.
const LOCAL_SPECIFIER = /^(?:\.{0,2}\/|[@~#]\/|[~#])/;

/** Trả { violations, findings, notes }, hoặc { status, reason } khi không quét được. */
function collect({ root, config, files, ctx }) {
  const roots = featureRoots(config);
  if (!roots.length) return { status: 'not-applicable', reason: 'ranh giới tính năng: featureRoots đang trống; luật mã chạy thật không import từ tệp test cũng chưa áp dụng' };
  const { tool, ...stop } = findTool(root, config);
  if (!tool) return stop;
  const onDisk = sourcesOnDisk(root, roots);
  const tracked = new Set(files.filter((f) => isSource(f) && fs.existsSync(path.join(root, f))));
  const result = scan({ root, config, tool, files: [...new Set([...tracked, ...onDisk])], typeImports: true });
  if (result.status) return result;

  const { findings, notes } = emptyRoots({ root, config, ctx }, 'featureRoots');
  const scanned = new Set(result.groups.flatMap((g) => [...g.graph.keys()]).filter((f) => isSource(f) && locateRoot(f, roots)));
  const missed = [...onDisk].filter((f) => !scanned.has(f));
  const extra = [...scanned].filter((f) => !onDisk.has(f));
  for (const file of [...missed, ...extra]) {
    findings.push({
      file, message: `công cụ quét ${scanned.size} tệp nhưng thư mục tính năng có ${onDisk.size} tệp nguồn, lệch ở tệp này`,
      fix: 'Xem dependency-cruiser và TypeScript trong repo có đọc được loại tệp này không. Chưa khớp thì kết quả kiểm không đáng tin.',
    });
  }

  const violations = [];
  const globs = globEdges({ root, files });
  notes.push(...globs.notes);
  for (const { files: own, graph } of result.groups) {
    for (const from of own) {
      if (!tracked.has(from)) continue;
      const home = locate(from, roots)?.feature;
      for (const { module, resolved, couldNotResolve, line, glob } of [...graph.get(from) ?? [], ...globs.edges.get(from) ?? []]) {
        if (couldNotResolve && LOCAL_SPECIFIER.test(module)) {
          notes.push({ file: from, line: lineOf(root, from, module), message: `không lần ra "${module}" trỏ tới đâu nên chưa kiểm được import này` });
        }
        const target = locate(resolved, roots);
        const outward = target && target.feature !== home && !DOORS.includes(target.inner);
        if (!outward && !importsTest(from, resolved, config)) continue;
        if (violations.some((v) => v.from === from && v.to === resolved)) continue;
        violations.push({ rule: ID, from, to: resolved, glob, line: line ?? lineOf(root, from, module) });
      }
    }
  }
  return { violations, findings, notes };
}

const locateRoot = (f, roots) => roots.some((r) => r === '.' || f.startsWith(`${r}/`));

/** Mã chạy thật import từ tệp test: gói chạy thật kéo theo cả bộ test. Test import test thì được. */
const importsTest = (from, to, config) => Boolean(to) && matchAny(to, config.protectedTests) && !matchAny(from, config.protectedTests);

/**
 * Đo hiện trạng cho init: mọi vi phạm luật 8 và 9 đang có, đúng dạng của harness/known-violations.json.
 * Luật nào repo chưa khai thư mục thì bỏ qua. Không quét được thì ném lỗi, để không ghi nhầm danh sách rỗng.
 */
export async function collectViolations({ root, config }) {
  const files = listFiles(root);
  const parts = [collect({ root, config, files }), collectBrowserUnsafe({ root, config, files })]
    .filter((p) => p.status !== 'not-applicable');
  for (const p of parts) {
    if (p.status) throw Object.assign(new Error(`chưa đo được ranh giới tính năng: ${p.reason}`), { unchecked: true });
    if (p.findings.length) throw new Error(`chưa đo được ranh giới tính năng: ${p.findings[0].file}: ${p.findings[0].message}`);
  }
  return parts.flatMap((p) => p.violations.map(({ rule, from, to }) => ({ rule, from, to })));
}

export default {
  id: ID,
  title: 'Các tính năng gọi nhau qua cửa',
  modes: ['fast', 'full'],
  async run(ctx) {
    const found = collect({ root: ctx.root, config: ctx.config, files: ctx.files(), ctx });
    if (found.status) return found;
    const roots = featureRoots(ctx.config);
    const judged = judge(ctx, ID, found.violations.map(({ rule, from, to }) => ({ rule, from, to })), ({ from, to }) => {
      const { line, glob } = found.violations.find((v) => v.from === from && v.to === to);
      if (importsTest(from, to, ctx.config)) {
        return {
          file: from, line, message: `mã chạy thật import từ tệp test ${to}: gói chạy thật sẽ kéo theo bộ test và thư viện test`,
          fix: `Chuyển phần dùng chung trong ${to} ra một tệp nguồn riêng (không phải tệp test), rồi cho cả hai bên import từ tệp đó.`,
        };
      }
      const { feature } = locate(to, roots);
      return {
        file: from,
        line,
        message: `${glob ? 'import.meta.glob lấy' : 'import'} thẳng vào bên trong tính năng ${feature}: ${to}`,
        fix: `Import qua ${feature}/index.ts (máy chủ) hoặc ${feature}/ui/index.ts (giao diện). Thiếu gì thì cho cửa đó xuất ra, không chép code sang.`,
      };
    }, (v, config) => featureRoots(config).length > 0 && (locate(v.to, featureRoots(config)) !== null || importsTest(v.from, v.to, { ...DEFAULTS, ...config })));
    const findings = [...found.findings, ...judged.findings];
    return { status: findings.length ? 'fail' : 'ok', findings, notes: [...found.notes, ...judged.notes] };
  },
};
