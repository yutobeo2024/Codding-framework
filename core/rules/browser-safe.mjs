// Luật 9: mã trong ui/ không dẫn tới api/, data/ hay cửa máy chủ, trực tiếp hoặc đi vòng.
// Nếu không, gói gửi cho trình duyệt sẽ kéo theo mã cơ sở dữ liệu. Chỉ import kiểu dữ liệu thì được.
import fs from 'node:fs';
import path from 'node:path';

import { featureRoots, findTool, isSource, lineOf, locate, scan } from '../lib/depcruise.mjs';
import { matchAny } from '../lib/glob.mjs';
import { judge } from '../lib/known-violations.mjs';

const ID = 'browser-safe';
const isServer = (at) => at !== null && (at.inner === 'index.ts' || /^(?:api|data)\//.test(at.inner));

/**
 * Trả { violations, findings, notes }, hoặc { status, reason } khi không quét được.
 * Mỗi vi phạm ghi tệp ui/ gần nhất và tệp máy chủ đầu tiên chạm phải; chain là đường đi ở giữa.
 * Tệp test trong ui/ không vào gói của trình duyệt nên không tính.
 */
export function collectBrowserUnsafe({ root, config, files }) {
  const { tool, ...stop } = findTool(root, config);
  if (!tool) return stop;
  const roots = featureRoots(config);
  const entries = files.filter((f) => isSource(f) && locate(f, roots)?.inner.startsWith('ui/')
    && !matchAny(f, config.protectedTests ?? []) && fs.existsSync(path.join(root, f)));
  if (!entries.length) return { violations: [], findings: [], notes: [] };
  const result = scan({ root, config, tool, files: entries, typeImports: false });
  if (result.status) return result;

  const violations = [];
  const findings = [];
  const starts = new Set(entries);
  for (const { files: own, graph } of result.groups) {
    for (const from of own) {
      if (!graph.has(from)) {
        findings.push({ file: from, message: 'công cụ không quét được tệp giao diện này', fix: 'Xem dependency-cruiser và TypeScript trong repo có đọc được loại tệp này không.' });
        continue;
      }
      const seen = new Set([from]);
      const queue = [{ file: from, chain: [from], first: null }];
      for (const { file, chain, first } of queue) {
        for (const { module, resolved } of graph.get(file) ?? []) {
          if (seen.has(resolved)) continue;
          seen.add(resolved);
          const step = { file: resolved, chain: [...chain, resolved], first: first ?? module };
          if (isServer(locate(resolved, roots))) violations.push({ rule: ID, from, to: resolved, chain: step.chain, module: step.first });
          else if (!starts.has(resolved)) queue.push(step); // tệp ui/ khác tự được xét riêng
        }
      }
    }
  }
  return { violations, findings, notes: [] };
}

export default {
  id: ID,
  title: 'Giao diện không kéo theo mã máy chủ',
  modes: ['fast', 'full'],
  async run(ctx) {
    const found = collectBrowserUnsafe({ root: ctx.root, config: ctx.config, files: ctx.files() });
    if (found.status) return found;
    const judged = judge(ctx, ID, found.violations.map(({ rule, from, to }) => ({ rule, from, to })), ({ from, to }) => {
      const { chain, module } = found.violations.find((v) => v.from === from && v.to === to);
      return {
        file: from,
        line: lineOf(ctx.root, from, module),
        message: `giao diện kéo theo mã máy chủ: ${chain.join(' -> ')}`,
        fix: 'Cần kiểu dữ liệu thì viết "import type { X }", không viết "import { type X }". Cần thành phần của tính năng khác thì lấy ở ui/index.ts của nó. Cần dữ liệu thì gọi API.',
      };
    });
    const findings = [...found.findings, ...judged.findings];
    return { status: findings.length ? 'fail' : 'ok', findings, notes: [...found.notes, ...judged.notes] };
  },
};
