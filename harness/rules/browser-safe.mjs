// Luật 9: mã chạy ở trình duyệt (ui/ của tính năng và browserRoots) không dẫn tới mã máy chủ (api/, data/,
// cửa máy chủ và serverRoots), trực tiếp hoặc đi vòng. Nếu không, gói gửi cho trình duyệt sẽ kéo theo mã
// cơ sở dữ liệu. Chỉ import kiểu dữ liệu thì được.
import fs from 'node:fs';
import path from 'node:path';

import { LOCAL_SPECIFIER, emptyRoots, featureRoots, findTool, isSource, lineOf, lostImport, rootsOf, scan, zoneOf } from '../lib/depcruise.mjs';
import { matchAny } from '../lib/glob.mjs';
import { globEdges } from '../lib/import-glob.mjs';
import { judge } from '../lib/known-violations.mjs';

const ID = 'browser-safe';
// Ảnh, phông trong public/ và biểu tượng do plugin sinh ra: không lần ra là chuyện thường, và không dẫn tới mã máy chủ.
const NOT_CODE = /^~icons\/|\.(?:svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|webm|pdf|css|s[ac]ss|less)(?:\?.*)?$/i;

function checkRoots(input) {
  const server = rootsOf(input.config, 'serverRoots');
  const both = rootsOf(input.config, 'browserRoots').filter((r) => server.includes(r)).map((file) => ({
    file, message: 'thư mục này khai ở cả browserRoots lẫn serverRoots', fix: 'Giữ một bên trong harness.json. Mã dùng chung hai phía thì không khai ở bên nào.',
  }));
  const empty = ['browserRoots', 'serverRoots'].map((field) => emptyRoots(input, field));
  return { findings: [...empty.flatMap((e) => e.findings), ...both], notes: empty.flatMap((e) => e.notes) };
}

/**
 * Trả { violations, findings, notes }, hoặc { status, reason } khi không quét được.
 * Mỗi vi phạm ghi tệp giao diện gần nhất và tệp máy chủ đầu tiên chạm phải; chain là đường đi ở giữa.
 * Tệp test không vào gói của trình duyệt nên không tính.
 */
export function collectBrowserUnsafe({ root, config, files, ctx }) {
  const hasFeatures = featureRoots(config).length > 0;
  if (!hasFeatures && !rootsOf(config, 'browserRoots').length) {
    return { status: 'not-applicable', reason: 'ranh giới giao diện và máy chủ: featureRoots và browserRoots đều trống' };
  }
  const { tool, ...stop } = findTool(root, config);
  if (!tool) return stop;
  const zone = zoneOf(config);
  const violations = [];
  const { findings, notes } = checkRoots({ root, config, ctx });
  if (!hasFeatures && !rootsOf(config, 'serverRoots').length) notes.push({ message: 'chưa khai serverRoots nên chưa có mã máy chủ nào để so với browserRoots' });
  const scannable = (f) => isSource(f) && fs.existsSync(path.join(root, f));
  const entries = files.filter((f) => zone(f) === 'browser' && !matchAny(f, config.protectedTests ?? []) && scannable(f));
  if (!entries.length) return { violations, findings, notes };

  const globs = globEdges({ root, files });
  if (!hasFeatures) notes.push(...globs.notes.filter((n) => zone(n.file) !== 'server')); // có tính năng thì luật 8 đã ghi chú
  const starts = new Set(entries);
  const lost = new Set();
  // Tệp dùng chung lấy bằng glob cũng phải quét, vì nó có thể import tiếp sang máy chủ.
  const globbed = [...globs.edges.values()].flat().map((e) => e.resolved).filter((f) => zone(f) !== 'server' && scannable(f));
  const result = scan({ root, config, tool, files: [...new Set([...entries, ...globbed])], typeImports: false });
  if (result.status) return result;

  for (const { files: own, graph } of result.groups) {
    const importsOf = (f) => graph.get(f) ?? result.groups.find((g) => g.graph.has(f))?.graph.get(f) ?? [];
    for (const from of own) {
      if (!starts.has(from)) continue;
      if (!graph.has(from)) {
        findings.push({ file: from, message: 'công cụ không quét được tệp giao diện này', fix: 'Xem dependency-cruiser và TypeScript trong repo có đọc được loại tệp này không.' });
        continue;
      }
      const seen = new Set([from]);
      const queue = [{ file: from, chain: [from], first: null }];
      for (const { file, chain, first } of queue) {
        for (const edge of [...importsOf(file), ...globs.edges.get(file) ?? []]) {
          const { resolved, module, couldNotResolve } = edge;
          // Có tính năng thì luật 8 đã ghi chú các import này.
          if (!hasFeatures && couldNotResolve && LOCAL_SPECIFIER.test(module) && !NOT_CODE.test(module) && !lost.has(`${file} ${module}`)) {
            lost.add(`${file} ${module}`);
            notes.push(lostImport(root, file, module));
          }
          if (seen.has(resolved)) continue;
          seen.add(resolved);
          const step = { file: resolved, chain: [...chain, resolved], first: first ?? edge };
          if (zone(resolved) === 'server') violations.push({ rule: ID, from, to: resolved, chain: step.chain, glob: edge.glob, line: step.first.line ?? lineOf(root, from, step.first.module) });
          else if (!starts.has(resolved)) queue.push(step); // tệp giao diện khác tự được xét riêng
        }
      }
    }
  }
  return { violations, findings, notes };
}

export default {
  id: ID,
  title: 'Giao diện không kéo theo mã máy chủ',
  modes: ['fast', 'full'],
  async run(ctx) {
    const found = collectBrowserUnsafe({ root: ctx.root, config: ctx.config, files: ctx.files(), ctx });
    if (found.status) return found;
    const judged = judge(ctx, ID, found.violations.map(({ rule, from, to }) => ({ rule, from, to })), ({ from, to }) => {
      const { chain, line, glob } = found.violations.find((v) => v.from === from && v.to === to);
      return {
        file: from,
        line,
        message: `giao diện kéo theo mã máy chủ: ${chain.join(' -> ')}`,
        fix: glob ? 'Thu hẹp mẫu của import.meta.glob, hoặc thêm mẫu loại trừ bắt đầu bằng "!", để nó không khớp tệp máy chủ. Cần dữ liệu thì gọi API.' : 'Cần kiểu dữ liệu thì viết "import type { X }", không viết "import { type X }". Cần thành phần của tính năng khác thì lấy ở ui/index.ts của nó. Cần dữ liệu thì gọi API. Hàm dùng chung hai phía thì dời ra khỏi thư mục máy chủ.',
      };
    }, (v, config) => zoneOf(config)(v.from) === 'browser' && zoneOf(config)(v.to) === 'server');
    const findings = [...found.findings, ...judged.findings];
    return { status: findings.length ? 'fail' : 'ok', findings, notes: [...found.notes, ...judged.notes] };
  },
};
