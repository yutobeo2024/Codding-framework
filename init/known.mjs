// Vi phạm ranh giới có từ trước: chỉ đo phần vừa lọt vào phạm vi vì có thư mục mới khai, ghi vào danh sách
// để repo đang chạy không đỏ ngay. Vi phạm mới ở phần đã khai từ trước thì không bao giờ được nhận vào.
import fs from 'node:fs';
import path from 'node:path';
import { parseConfig } from '../core/lib/config.mjs';
import { BaselineError, resolveBase, showFile } from '../core/lib/git.mjs';
import { readJson } from './detect.mjs';

export const KNOWN = 'harness/known-violations.json';
const FIELDS = ['featureRoots', 'browserRoots', 'serverRoots'];
const pickRoots = (config, keep) => Object.fromEntries(FIELDS.map((k) => [k, config[k].filter((dir) => keep(k, dir))]));
export const rootsOf = (config) => pickRoots(config, () => true);
const keyOf =(v) => JSON.stringify([v.rule, v.from, v.to]);

/** harness.json ở mốc mà check dùng để so. Chưa có thì null; hỏng thì coi như đã khai hết, để không nới nhầm. */
function configAtBase(root, config) {
  let sha = 'HEAD';
  try { sha = resolveBase(root, { mode: 'full', mainBranches: config.mainBranches }).sha; } catch (e) { if (!(e instanceof BaselineError)) throw e; }
  const text = sha && showFile(root, sha, 'harness.json');
  return text ? parseConfig(text).config ?? config : null;
}

/**
 * measured: các thư mục lần init trước đã đo, lưu trong installed.json.
 * Trả { measured, added, list, error }: list là danh sách mới cần ghi, null khi không đổi;
 * added là số vi phạm vừa nhận, null khi không có gì phải đo. unchecked: công cụ thiếu hoặc không đọc được repo này.
 */
export async function measureKnown({ root, kit, config, measured }) {
  const base = configAtBase(root, config);
  const before = pickRoots(config, (k, dir) => Boolean(measured?.[k]?.includes(dir) || base?.[k].includes(dir)));
  const all = rootsOf(config);
  if (FIELDS.every((k) => before[k].length === all[k].length)) return { measured: all, added: null, list: null, error: null };
  try {
    const now = await kit.collectViolations({ root, config });
    const inScopeBefore = FIELDS.some((k) => before[k].length) ? await kit.collectViolations({ root, config: { ...config, ...before } }) : [];
    const listed = readJson(root, KNOWN) ?? [];
    const skip = new Set([...inScopeBefore, ...listed].map(keyOf));
    const fresh = now.filter((v) => !skip.has(keyOf(v)));
    return { measured: all, added: fresh.length, list: fresh.length ? [...listed, ...fresh] : null, error: null };
  } catch (e) {
    return { measured: before, added: null, list: null, error: e.message, unchecked: Boolean(e.unchecked) };
  }
}

export const hasScanner = (root, config) => ['.', ...config.packages.map((p) => p.path)]
  .some((d) => fs.existsSync(path.join(root, d, 'node_modules', 'dependency-cruiser')));
