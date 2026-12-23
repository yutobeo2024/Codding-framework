// Đồ dùng chung cho các test của --launch: repo giả đủ điều kiện, ra-mat.md giả, bộ luật giả.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { runCheck } from '../core/check.mjs';
import { runLaunch } from '../core/launch.mjs';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { makeRepo, tmpDir, write } from './helpers.mjs';

// Khóa giả, ghép lúc chạy để chính kho này không dính gitleaks.
export const KEY = ['gh', 'p_', 'x7Kq2LmN9pRtV4wYz1Bc', 'D3fGh5JkS8uEa0Qo'].join('');
export const NOW = new Date('2026-12-22T05:00:00Z');
export const OWN = ['tran-chi-tieu', 'hai-lop', 'khoa-rieng', 'sao-luu', 'nut-dung'];
export const TESTS = { 'loi-kin': 'lỗi > không lộ tên bảng', 'dau-vao-lon': 'từ chối tệp to', 'goi-don-dap': 'chặn "dồn dập"', 'phien-het-han': 'phiên hết hạn', 'tieu-de-bao-mat': 'tiêu đề' };
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const junit = (cases) => `<?xml version="1.0"?><testsuites><testsuite name="a">${cases.map(([name, body = '']) => `<testcase classname="a.test.ts" name="${esc(name)}" time="0.1">${body}</testcase>`).join('')}</testsuite></testsuites>`;
export const PERSONAL = `| Bảng | Cột cá nhân | Cột khác | Thu để làm gì | Giữ bao lâu | Ai xem | Xóa thế nào |
|---|---|---|---|---|---|---|
| users | name | id | để gọi | 1 năm | chủ quán | theo yêu cầu |
`;
const FILES = {
  '.gitignore': 'ra-mat.html\nketqua.xml\n',
  'package.json': { name: 'x', dependencies: { zod: '^4.0.0' } },
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\nimporters:\n\n  .:\n    dependencies: {}\n",
  'chay.mjs': "import fs from 'node:fs'; fs.copyFileSync('ketqua.xml', process.argv[2]);\n",
  'drizzle/0000_a.sql': 'create table users (id int, name text);\n',
  'quyen/ca-nhan.md': PERSONAL, 'src/tien.ts': 'export const FEE = 1;\n',
};
export const SETTINGS = {
  heavy: { paths: ['src/**'], personalData: 'quyen/ca-nhan.md' }, migrations: [{ files: 'drizzle/*.sql' }],
  launch: { command: 'node chay.mjs {out}', tests: TESTS },
};
export const words = ({ own = OWN, rotated = [], approved = [], skipped = [], date = '2026-12-20' } = {}) => `# Ra mắt

| Mã | Việc | Ngày |
|---|---|---|
${OWN.map((id) => `| ${id} | việc | ${own.includes(id) ? date : ''} |`).join('\n')}

| Mã chỗ lộ | Ngày |
|---|---|
${rotated.map((id) => `| ${id} | ${date} |`).join('\n')}

| Mã nội dung | Ngày |
|---|---|
${approved.map((id) => `| ${id} | ${date} |`).join('\n')}

| Mã mục | Lý do | Ngày |
|---|---|---|
${skipped.map((s) => `| ${s.join(' | ')} |`).join('\n')}
`;

export function rules(overrides = {}) {
  const dir = tmpDir('luat');
  for (const id of EXPECTED_RULES) fs.writeFileSync(path.join(dir, `${id}.mjs`), `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return ${overrides[id] ?? "{ status: 'ok' }"}; } };\n`);
  return dir;
}
/** Bộ luật giả, riêng các luật trong names là luật thật. */
export function withReal(names, overrides) {
  const dir = rules(overrides);
  for (const n of names) fs.writeFileSync(path.join(dir, `${n}.mjs`), `export { default } from '${new URL(`../core/rules/${n}.mjs`, import.meta.url).href}';\n`);
  return dir;
}
const RULES = rules();
const clean = () => ({ code: 0, stdout: '{"advisories":{}}' });

export function repo(files = {}, settings = {}) {
  const root = makeRepo({ ...FILES, ...files }, { ...SETTINGS, ...settings });
  write(root, { 'ketqua.xml': junit(Object.values(TESTS).map((n) => [n])) });
  return root;
}
export async function launch(root, { audit = clean, rulesDir = RULES, ...more } = {}) {
  const r = await runLaunch({ root, runCheck, audit, rulesDir, now: NOW, ...more });
  assert.ok(!r.text.includes(KEY), 'không được in bí mật');
  const file = path.join(root, 'ra-mat.html');
  const html = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  assert.ok(!html?.includes(KEY), 'không được đưa bí mật vào trang');
  return { ...r, html, of: Object.fromEntries((r.items ?? []).map((i) => [i.id, i])) };
}
/** Mã nội dung của bảng dữ liệu cá nhân, đọc từ lời máy in ra. */
export const approvalOf = (r) => /[0-9a-f]{16}/.exec(r.of['du-lieu-ca-nhan'].reasons.join(' '))[0];
