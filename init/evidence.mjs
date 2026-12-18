// Phần bằng chứng khi cài: repo mới đủ gói thì chép mẫu và khai luôn; còn lại để trống, chỉ in cách bật.
import fs from 'node:fs';
import path from 'node:path';
import { EVIDENCE_DIR } from '../core/lib/config.mjs';
import { RESULT_DIR } from '../core/lib/evidence-run.mjs';
import { EXEC } from './config.mjs';
import { readText } from './detect.mjs';

const RULE_FILE = 'harness/rules/evidence.mjs';

/** Chỉ chép khi đã chép tính năng mẫu và repo chưa có vỏ app. Trả { files, config, reason }. */
export function chooseEvidence(root, facts, { evidence }) {
  const none = (reason) => ({ files: [], config: null, reason });
  const lacking = evidence.requires.filter((n) => !facts.packages[0].deps[n]);
  if (lacking.length) return none(`repo chưa có ${lacking.join(', ')}`);
  const clash = evidence.files.filter((f) => fs.existsSync(path.join(root, f.path)));
  if (clash.length) return none(`repo đã có ${clash.map((f) => f.path).join(', ')}, nên không chép vỏ app mẫu đè lên`);
  return { files: evidence.files, config: { command: `${EXEC[facts.manager.name]} ${evidence.command}`, screens: evidence.screens }, reason: null };
}

/** Thư mục việc mẫu nếu có trong repo, để CLAUDE.md chỉ tới. */
export const sampleTask = (config, files, { evidence }) => (
  config.evidence && files.some((f) => f.startsWith(`${evidence.example}/`)) ? evidence.example : null);

export const resultDir = (config) => `${config.evidence.dir ?? EVIDENCE_DIR}/${RESULT_DIR}/`;

const specs = (list) => list.map((d) => (d.spec === d.name ? d.name : `"${d.spec}"`)).join(' ');

/** Lưu ý in cho người dùng. upgradeFrom: installed.json của lần cài trước, null khi cài lần đầu. */
export function evidenceNotes({ config, evidence, reason, upgradeFrom, addDev }) {
  const notes = [];
  if (upgradeFrom && !upgradeFrom.files?.includes(RULE_FILE)) {
    notes.push('PR nâng cấp này được CI kiểm bằng bản cũ ở nhánh chính, nên chưa chạy bằng chứng nào. Phép kiểm bằng chứng có tác dụng từ PR sau.');
  }
  if (config.evidence || config.profile !== 'typescript') return notes;
  notes.push(`Bằng chứng chạy thật: chưa bật${reason ? ` (${reason})` : ''}. Muốn bật thì đi hai PR, vì CI đọc harness.json của nhánh chính. `
    + `PR thứ nhất: ${addDev} ${specs(evidence.devDependencies)}; chép playwright.config.ts và src/server/try.ts trong examples/typescript của kho bộ khung rồi sửa theo app; khai "evidence" trong harness.json. `
    + `PR thứ hai: thêm ${EVIDENCE_DIR}/<việc>/ đầu tiên, theo ${evidence.example}/ ở cùng chỗ đó. `
    + `Nhớ giới hạn bộ test đơn vị vào thư mục code (Vitest: test.include), để nó không chạy nhầm kịch bản trong ${EVIDENCE_DIR}/.`);
  return notes;
}

/** Kịch bản nằm ngoài src: tsconfig chỉ liệt kê src thì kịch bản không được kiểm kiểu và ESLint báo lỗi. */
export function tsconfigAdvice(root, facts) {
  const file = facts.packages[0].tsconfig;
  const text = file && readText(root, file);
  return text && /"include"\s*:/.test(text) && !text.includes(EVIDENCE_DIR) ? `${file}: thêm "${EVIDENCE_DIR}" và "*.config.ts" vào include để kịch bản được kiểm kiểu` : null;
}
