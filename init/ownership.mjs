// Tệp trên đĩa có đúng là bản init đã ghi không. init chỉ được ghi đè hay xóa thứ do chính nó ghi và chưa ai sửa;
// không chắc thì dừng trước khi ghi và nêu tên tệp.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { git } from '../core/lib/git.mjs';
import { readText } from './detect.mjs';

// Mã băm các bản workflow từng phát hành trước khi init biết ghi mã vào installed.json. Bản sau đã có mã nên không thêm vào đây.
const SHIPPED = {
  'harness-check.yml': [
    '14c7f50371dd62f501310af523087162a16eacf2c380224b4d9a6cece8a7bde0',
    '20401bb7830f2c5acc2cef62d481a60e3dfaed552ada6ef17c9a16d689571663',
    '405e11c6e13cb7863b11694ae583ff84114bf2bb7d59221076f6df18634727f4',
  ],
  'harness-guard.yml': ['98442b17e3522409ee1edfc4cf594ee32e538fbce7ccc59f147f38910079e9fe'],
};

/** Mã của nội dung, không tính kiểu xuống dòng: git trên Windows tự đổi. */
export const digest = (text) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
const spell = (branch) => (/^[\w./-]+$/.test(branch) ? branch : JSON.stringify(branch));
const swap = (text, from, to) => text.split('\n').map((l) => {
  const [, head, name] = /^(\s*branches:\s*)\[\s*(.+?)\s*\]\s*$/.exec(l) ?? [];
  return name && [from, `"${from}"`, `'${from}'`, spell(from)].includes(name) ? `${head}[${spell(to)}]` : l;
}).join('\n');
/** Workflow mẫu viết cho nhánh main, đổi sang nhánh chính của repo. */
export const forBranch = (text, branch) => swap(text, 'main', branch);

export const workflowPath = (name) => `.github/workflows/${name}`;

/** Trong harness/ có tệp nào trên đĩa không. Không hỏi git, vì thư mục đang bị .gitignore thì git không kể. */
export function hasHarnessFiles(root) {
  const dir = path.join(root, 'harness');
  return fs.existsSync(dir) && (!fs.statSync(dir).isDirectory() || fs.readdirSync(dir, { recursive: true, withFileTypes: true }).some((e) => !e.isDirectory()));
}

/**
 * 'absent'  chưa có. 'ours' đúng bản init đã ghi. 'edited' init ghi rồi có người sửa. 'foreign' không phải init ghi.
 * 'unsure'  init ghi, nhưng bản cài đó chưa biết lưu mã nên không biết có ai sửa chưa.
 */
export function harnessState(root, record, file) {
  const text = readText(root, file);
  if (text === null) return 'absent';
  const at = (record?.files ?? []).indexOf(file);
  if (at < 0) return 'foreign';
  const hash = record.hashes?.[at];
  if (!hash) return 'unsure';
  return hash === digest(text) ? 'ours' : 'edited';
}

export const recordedWorkflow = (record, name) => record?.workflows?.find((w) => w.name === name)?.hash ?? null;

export function workflowState(root, record, name, branch) {
  const text = readText(root, workflowPath(name));
  if (text === null) return 'absent';
  const hash = recordedWorkflow(record, name);
  if (hash === digest(text) || SHIPPED[name]?.includes(digest(swap(text.replaceAll('\r\n', '\n'), branch, 'main')))) return 'ours';
  return hash ? 'edited' : 'foreign';
}

/** Các tệp trong harness/ có phần sửa chưa vào git, gồm cả tệp git không theo dõi: ghi đè là mất hẳn. */
export function unsavedHarness(root) {
  const r = git(root, ['status', '--porcelain', '-z', '--no-renames', '--ignored=matching', '--untracked-files=all', '--', 'harness']);
  const rows = r.stdout.split('\0').filter(Boolean).map((l) => l.slice(3));
  // Cả thư mục bị bỏ qua thì git chỉ kể tên thư mục, có "/" ở cuối.
  return (file) => r.code !== 0 || rows.some((p) => p === file || (p.endsWith('/') && file.startsWith(p)));
}
