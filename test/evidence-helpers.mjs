// Repo giả có một việc bằng chứng, và công cụ chạy giả: ghi ket-qua.json theo kịch bản trong gia.json, không mở trình duyệt.
import fs from 'node:fs';
import path from 'node:path';

import rule from '../core/rules/evidence.mjs';
import { write } from './helpers.mjs';
import { branchRepo, runRule } from './run-rule.mjs';

export const VI_DU = `# Mượn thiết bị

## V1. Mượn một thiết bị đang rảnh
Khi Lan bấm Mượn thì thấy thiết bị trong mục của mình.
- Phải thấy: "Máy chiếu, đang mượn"

## K1. Không được: thấy lượt mượn của người khác
- Phải thấy: "Chưa mượn gì."
- Không được thấy: "Máy chiếu"
`;
export const SPEC = `import { test } from '@playwright/test';
test('V1 Mượn', async () => {});
test('K1 Không được', async () => {});
`;
export const EVIDENCE = { command: 'node gia.mjs', screens: ['may-tinh', 'dien-thoai'] };
const TEXT = { V1: 'Tôi đang mượn\nMáy chiếu, đang mượn', K1: 'Tôi đang mượn\nChưa mượn gì.' };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// Chạy trong repo giả. gia.json: { items, errors, unavailable, code, silent, run, print }.
const TOOL = `import fs from 'node:fs';
import path from 'node:path';
const plan = JSON.parse(fs.readFileSync('gia.json', 'utf8'));
const { HARNESS_EVIDENCE_RUN: run, HARNESS_EVIDENCE_OUT: out } = process.env;
fs.appendFileSync('da-goi.txt', process.argv.slice(2).join(' ') + '\\n');
if (plan.print) console.log(plan.print);
if (!plan.silent) {
  fs.mkdirSync(out, { recursive: true });
  const image = (task, name) => { const p = path.join(out, 'anh', task); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, name), Buffer.from('${PNG}', 'base64')); return 'anh/' + task + '/' + name; };
  if (plan.extraImage) { fs.mkdirSync(path.dirname(path.join(out, plan.extraImage)), { recursive: true }); fs.writeFileSync(path.join(out, plan.extraImage), Buffer.from('${PNG}', 'base64')); }
  const items = plan.items.map((i) => {
    const item = { task: 'muon', title: i.id, file: 'x', line: 1, attempt: 0, status: 'passed', ms: 1000, error: null, server: run, steps: [], ...i };
    if (item.final === undefined) item.final = { who: 'Lan', text: i.text, problem: i.problem ?? null, image: i.noImage ? null : image(item.task, item.id + '-' + item.screen + '.png') };
    item.steps = item.steps.map((s, n) => ({ who: 'Lan', ok: true, error: null, image: image(item.task, item.id + '-' + item.screen + '-' + n + '.png'), ...s }));
    return item;
  });
  fs.writeFileSync(path.join(out, 'ket-qua.json'), JSON.stringify({ version: 1, run: plan.run ?? run, tool: 'công cụ giả 1.0', startedAt: new Date().toISOString(), ms: 5, unavailable: plan.unavailable ?? null, errors: plan.errors ?? [], items }));
}
process.exitCode = plan.code ?? 0;
`;

/** Kết quả đạt đủ của việc mẫu, đổi từng phần bằng patch(item) (trả null là bỏ kết quả đó). */
export function results(patch = (i) => i, { task = 'muon', ids = ['V1', 'K1'], text = TEXT } = {}) {
  return ids.flatMap((id) => EVIDENCE.screens.map((screen) => ({ task, id, screen, text: text[id] }))).map(patch).filter(Boolean);
}
export const only = (id, screen, extra) => (i) => (i.id === id && i.screen === screen ? extra && { ...i, ...extra } : i);

/** before: có ở mốc (nhánh main). Sau đó ghi after lên nhánh feat/x, chưa commit. */
export function evidenceRepo({ before = {}, after = { 'bang-chung/muon/vi-du.md': VI_DU, 'bang-chung/muon/vi-du.spec.ts': SPEC }, evidence = EVIDENCE, plan = {} } = {}) {
  const root = branchRepo({ '.gitignore': 'bang-chung/ket-qua/\ngia.json\nda-goi.txt\n', 'gia.mjs': TOOL, ...before }, evidence ? { evidence } : {});
  write(root, { ...after, 'gia.json': { items: results(), ...plan } });
  return root;
}

export async function check(root, { mode = 'full', task = null, ...rest } = {}) {
  const r = await runRule(rule, root, { mode, task, ...rest });
  return { ...r, red: r.findings.map((f) => `${f.file ?? ''}${f.line ? `:${f.line}` : ''} ${f.message}`).join('\n') };
}
export const replan = (root, plan) => write(root, { 'gia.json': { items: results(), ...plan } });
export const page = (root, name = 'muon') => fs.readFileSync(path.join(root, 'bang-chung/ket-qua', `${name}.html`), 'utf8');
export const calls = (root) => (fs.existsSync(path.join(root, 'da-goi.txt')) ? fs.readFileSync(path.join(root, 'da-goi.txt'), 'utf8').split('\n').slice(0, -1) : []);
