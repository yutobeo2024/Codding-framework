// Dựng kế hoạch gỡ: chỉ bỏ phần của bộ khung, phần người dùng và ứng dụng giữ nguyên.
import fs from 'node:fs';
import path from 'node:path';
import { detectRepo, readJson, readText } from './detect.mjs';
import { RECORD, SETTINGS, fileOp } from './install.mjs';
import { KNOWN } from './known.mjs';
import { removalNotes } from './heavy.mjs';
import { EVIDENCE_DIR } from '../core/lib/config.mjs';
import { dropBlock, dropIgnore, dropReleaseAge, printJson, subtractJson } from './merge.mjs';
import { digest, forBranch, harnessState, unsavedHarness, workflowPath, workflowState } from './ownership.mjs';

export function planRemove(root, kit) {
  const { files } = detectRepo(root);
  const plan = { ops: [], blockers: [], notes: [], manual: [] };
  const has = (p) => fs.existsSync(path.join(root, p));
  const drop = (p, reason) => { if (has(p)) plan.ops.push({ path: path.resolve(root, p), action: 'delete', reason }); };
  /** Ghi phần còn lại; rỗng thì xóa tệp, vì khi đó tệp chỉ có phần của bộ khung. */
  const keepRest = (p, rest, reason) => {
    if (rest === null) return;
    if (rest.trim() === '') drop(p, reason);
    else plan.ops.push(fileOp(root, p, rest, reason));
  };

  const record = readJson(root, RECORD);
  if (record || has('harness.json')) {
    const own = new Set([...(record?.files ?? kit.core.map((f) => f.path)), RECORD, KNOWN]);
    const config = readJson(root, 'harness.json');
    const isUnsaved = record?.hashes ? () => false : unsavedHarness(root);
    const kitText = new Map(kit.core.map((f) => [f.path, f.content]));
    const isMine = (p) => {
      if ([RECORD, KNOWN].includes(p) || (kitText.has(p) && has(p) && digest(kitText.get(p)) === digest(readText(root, p)))) return false;
      const state = harnessState(root, record, p);
      return state === 'edited' || (['unsure', 'foreign'].includes(state) && isUnsaved(p));
    };
    const edited = [...own].filter(isMine);
    for (const p of own) if (!edited.includes(p)) drop(p, 'máy kiểm');
    const known = edited.filter((p) => harnessState(root, record, p) === 'edited');
    const unknown = edited.filter((p) => !known.includes(p));
    if (known.length) plan.notes.push(`Giữ lại tệp của bộ khung mà bạn đã sửa: ${known.join(', ')}. Không cần nữa thì tự xóa.`);
    if (unknown.length) plan.notes.push(`Giữ lại tệp của bộ khung chưa nằm trong git, bản cài đó chưa lưu mã nên chưa biết có ai sửa không: ${unknown.join(', ')}. Không cần nữa thì tự xóa; muốn cài lại thì cũng xóa chúng trước.`);
    drop('harness.json', 'repo tự khai');
    const left = files.filter((f) => f.startsWith('harness/') && !own.has(f));
    if (left.length) plan.notes.push(`Giữ lại tệp không phải của bộ khung: ${left.join(', ')}.`);
    if (config?.exampleFeature && has(config.exampleFeature)) plan.notes.push(`Giữ lại ${config.exampleFeature} và các tệp đi kèm: đó là code của ứng dụng, không cần nữa thì tự xóa.`);
    const shown = config?.evidence?.dir ?? EVIDENCE_DIR;
    if (files.some((f) => f.startsWith(`${shown}/`))) plan.notes.push(`Giữ lại ${shown}/: ví dụ và kịch bản là của ứng dụng. Kịch bản dùng phần trợ giúp trong harness/ nên từ giờ không chạy được nữa; không cần thì tự xóa.`);
    plan.notes.push(...removalNotes({ heavy: config?.heavy, files, has }));

    const before = readText(root, SETTINGS);
    if (!record) plan.notes.push(`Không có ${RECORD} nên gỡ khỏi ${SETTINGS} mọi mục trùng với mẫu, kể cả mục bạn tự thêm trước đó.`);
    if (before !== null) {
      const rest = subtractJson(readJson(root, SETTINGS), record ? record.settings : kit.settings);
      keepRest(SETTINGS, rest === undefined ? '' : printJson(rest, before), 'bỏ luật quyền và hook của bộ khung');
    }
    const branch = config?.mainBranches?.[0] ?? 'main';
    for (const w of kit.workflows) {
      const file = workflowPath(w.name);
      const same = has(file) && digest(readText(root, file)) === digest(forBranch(w.content, branch));
      if (same || ['absent', 'ours'].includes(workflowState(root, record, w.name, branch))) drop(file, 'CI của bộ khung');
      else plan.notes.push(`Giữ lại ${file}: nội dung khác bản init đã ghi nên có phần của bạn. Nếu nó gọi harness/ thì từ giờ sẽ đỏ; không cần thì tự xóa.`);
    }
    plan.notes.push('Nếu đã khóa nhánh bằng phép kiểm "kiem" trên GitHub thì gỡ phép kiểm đó, không thì PR chờ mãi.');
  }
  keepRest('CLAUDE.md', dropBlock(readText(root, 'CLAUDE.md')), 'bỏ khối của bộ khung');
  keepRest('pnpm-workspace.yaml', dropReleaseAge(readText(root, 'pnpm-workspace.yaml')), 'bỏ dòng của bộ khung');
  keepRest('.gitignore', dropIgnore(readText(root, '.gitignore')), 'bỏ dòng của bộ khung');
  for (const o of kit.gitHookRemoval(root)) {
    plan.ops.push(o.action === 'delete' ? { path: o.path, action: 'delete', reason: 'git hook' } : fileOp(root, o.path, o.content, 'bỏ phần của bộ khung', o.executable));
  }
  plan.ops = plan.ops.filter(Boolean);
  return plan;
}
