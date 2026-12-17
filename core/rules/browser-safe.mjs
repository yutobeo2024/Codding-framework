// Luật 9: mã chạy ở trình duyệt (ui/ của tính năng và browserRoots) không dẫn tới mã máy chủ (api/, data/,
// cửa máy chủ và serverRoots), trực tiếp hoặc đi vòng. Nếu không, gói gửi cho trình duyệt sẽ kéo theo mã
// cơ sở dữ liệu. Chỉ import kiểu dữ liệu thì được.
import fs from 'node:fs';
import path from 'node:path';

import { emptyRoots, featureRoots, findTool, isSource, lineOf, rootsOf, scan, zoneOf } from '../lib/depcruise.mjs';
import { matchAny } from '../lib/glob.mjs';
import { judge } from '../lib/known-violations.mjs';

const ID = 'browser-safe';

function checkRoots(root, config) {
  const server = rootsOf(config, 'serverRoots');
  const both = rootsOf(config, 'browserRoots').filter((r) => server.includes(r)).map((file) => ({
    file, message: 'thư mục này khai ở cả browserRoots lẫn serverRoots', fix: 'Giữ một bên trong harness.json. Mã dùng chung hai phía thì không khai ở bên nào.',
  }));
  return [...emptyRoots(root, config, 'browserRoots'), ...emptyRoots(root, config, 'serverRoots'), ...both];
}

/**
 * Trả { violations, findings, notes }, hoặc { status, reason } khi không quét được.
 * Mỗi vi phạm ghi tệp giao diện gần nhất và tệp máy chủ đầu tiên chạm phải; chain là đường đi ở giữa.
 * Tệp test không vào gói của trình duyệt nên không tính.
 */
export function collectBrowserUnsafe({ root, config, files }) {
  const hasFeatures = featureRoots(config).length > 0;
  if (!hasFeatures && !rootsOf(config, 'browserRoots').length) {
    return { status: 'not-applicable', reason: 'ranh giới giao diện và máy chủ: featureRoots và browserRoots đều trống' };
  }
  const { tool, ...stop } = findTool(root, config);
  if (!tool) return stop;
  const zone = zoneOf(config);
  const violations = [];
  const findings = checkRoots(root, config);
  const notes = hasFeatures || rootsOf(config, 'serverRoots').length ? [] : [{ message: 'chưa khai serverRoots nên chưa có mã máy chủ nào để so với browserRoots' }];
  const entries = files.filter((f) => isSource(f) && zone(f) === 'browser'
    && !matchAny(f, config.protectedTests ?? []) && fs.existsSync(path.join(root, f)));
  if (!entries.length) return { violations, findings, notes };
  const result = scan({ root, config, tool, files: entries, typeImports: false });
  if (result.status) return result;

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
          if (zone(resolved) === 'server') violations.push({ rule: ID, from, to: resolved, chain: step.chain, module: step.first });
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
    const found = collectBrowserUnsafe({ root: ctx.root, config: ctx.config, files: ctx.files() });
    if (found.status) return found;
    const judged = judge(ctx, ID, found.violations.map(({ rule, from, to }) => ({ rule, from, to })), ({ from, to }) => {
      const { chain, module } = found.violations.find((v) => v.from === from && v.to === to);
      return {
        file: from,
        line: lineOf(ctx.root, from, module),
        message: `giao diện kéo theo mã máy chủ: ${chain.join(' -> ')}`,
        fix: 'Cần kiểu dữ liệu thì viết "import type { X }", không viết "import { type X }". Cần thành phần của tính năng khác thì lấy ở ui/index.ts của nó. Cần dữ liệu thì gọi API. Hàm dùng chung hai phía thì dời ra khỏi thư mục máy chủ.',
      };
    }, (v, config) => zoneOf(config)(v.from) === 'browser' && zoneOf(config)(v.to) === 'server');
    const findings = [...found.findings, ...judged.findings];
    return { status: findings.length ? 'fail' : 'ok', findings, notes: [...found.notes, ...judged.notes] };
  },
};
