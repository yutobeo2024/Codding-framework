// Hàng rào quanh Codex: công cụ lạ, bản Codex lạ, gitleaks bị nới hay treo, biến môi trường, thư mục làm việc, bấm Ctrl+C giữa chừng.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { judgeRun } from '../core/lib/codex.mjs';
import { parseResult, STATE } from '../core/lib/second-report.mjs';
import { gone, tmpDir, write } from './helpers.mjs';
import { answer, events, fakeCodex, item, repo, resultFile, runSecond } from './second-helpers.mjs';

const KEY = ['gh', 'p_', 'x7Kq2LmN9pRtV4wYz1Bc', 'D3fGh5JkS8uEa0Qo'].join('');
const clean = { lines: events(answer()) };
const read = (root) => parseResult(resultFile(root).text).result;
const judge = (middle) => judgeRun({ code: 0, stdout: events(answer(), middle).map((e) => JSON.stringify(e)).join('\n'), stderr: '' });

test('tool_call: chỉ qua khi tên nằm trong danh sách đã biết; lời báo nêu tên công cụ', () => {
  for (const tool of ['wait', 'sleep', 'update_plan']) assert.equal(judge([item('tool_call', { tool })]).problem, undefined, tool);
  for (const tool of ['gmail.send_message', 'read_file', 'view_image', 'local_shell', 'exec', 'WAIT ', '', undefined, { toString: 1 }]) assert.match(judge([item('tool_call', { tool })]).problem ?? '', /hàng rào/, String(tool?.length));
  assert.match(judge([item('tool_call', { tool: 'gmail.send_message' })]).problem, /gmail\.send_message/);
});

test('mọi sự kiện đều bị xét: cùng id không che được nhau; máy chủ MCP tên codex không được miễn', () => {
  const at = (type, more, event) => ({ type: event, item: { id: 'i1', type, ...more } });
  assert.match(judge([at('command_execution', {}, 'item.started'), at('reasoning', {}, 'item.completed')]).problem ?? '', /command_execution/);
  assert.match(judge([at('file_change', { status: 'completed' }, 'item.completed'), at('file_change', { status: 'failed' }, 'item.completed')]).problem ?? '', /file_change/);
  assert.match(judge([at('file_change', { status: 'in_progress' }, 'item.started'), at('reasoning', {}, 'item.completed')]).problem ?? '', /file_change/);
  assert.match(judge([item('mcp_tool_call', { server: 'codex', tool: 'run_shell' })]).problem ?? '', /mcp_tool_call/);
  assert.equal(judge([at('file_change', { status: 'in_progress' }, 'item.started'), at('file_change', { status: 'declined' }, 'item.completed')]).problem, undefined);
});

test('bản Codex khác bản đã đo: in lưu ý và ghi vào tệp; đúng bản thì thôi', async () => {
  for (const [version, warned] of [['codex-cli 1.42.0', true], ['codex-cli 0.178.0', false], ['codex-cli 0.178.01', true]]) {
    const root = repo();
    const r = await runSecond(root, fakeCodex({ ...clean, version }));
    assert.equal(/0\.178\.0/.test(r.text) && /chưa đo/.test(r.text), warned, r.text);
    assert.equal(read(root).remarks.some((x) => x.includes('chưa đo')), warned);
  }
});

test('GITLEAKS_CONFIG của máy trỏ tới cấu hình nới: vẫn bắt được khóa', async () => {
  const loose = path.join(tmpDir('nới'), 'a.toml');
  fs.writeFileSync(loose, 'title = "x"\n[[rules]]\nid = "x"\nregex = \'\'\'khong-bao-gio-khop-zzz\'\'\'\n');
  const root = repo({ after: { 'src/khoa.ts': `export const a = "${KEY}";\n` } });
  const codex = fakeCodex(clean);
  process.env.GITLEAKS_CONFIG = loose;
  try { await runSecond(root, codex); } finally { delete process.env.GITLEAKS_CONFIG; }
  assert.equal(codex.call(), null);
  assert.match(read(root).reason, /src\/khoa\.ts/);
});

test('gitleaks chạy quá giờ: không gửi gì, nói rõ', async () => {
  const root = repo();
  const codex = fakeCodex(clean);
  const r = await runSecond(root, codex, { scanTimeoutMs: 1 });
  assert.deepEqual([r.exitCode, codex.call()], [3, null]);
  assert.match(read(root).reason, /gitleaks.*quá.*chưa gửi gì/);
});

test('biến môi trường: chỉ đưa thứ Codex cần để chạy và đăng nhập', async () => {
  const codex = fakeCodex(clean);
  const names = ['DB_PASS', 'MONGODB_URI', 'REDIS_URL', 'AWS_ACCESS_KEY_ID', 'SMTP_PASS', 'SENTRY_DSN', 'TEN_KHACH'];
  await runSecond(repo(), { env: { ...codex.env, ...Object.fromEntries(names.map((n) => [n, 'x'])), OPENAI_BASE_URL: 'x', https_proxy: 'x' } });
  const { env } = codex.call();
  assert.deepEqual(names.filter((n) => env.includes(n)), []);
  for (const n of ['OPENAI_BASE_URL', 'HTTPS_PROXY', process.platform === 'win32' ? 'USERPROFILE' : 'HOME']) assert.ok(env.some((e) => e.toUpperCase() === n), n);
});

test('thư mục làm việc của Codex không mang tên người, và được dọn', async () => {
  const codex = fakeCodex(clean);
  await runSecond(repo(), codex);
  const { cwd } = codex.call();
  const parts = cwd.toLowerCase().split(/[\\/]/);
  assert.ok(!parts.includes(os.userInfo().username.toLowerCase()), 'có tên tài khoản');
  assert.ok(!cwd.toLowerCase().startsWith(os.homedir().toLowerCase()));
  assert.ok(!fs.existsSync(path.dirname(cwd)));
});

test('bấm Ctrl+C khi Codex đang chạy: dừng nó, dọn gói code, ghi là chưa soát được', async () => {
  const root = repo();
  const codex = fakeCodex({ hang: true });
  const temp = tmpDir('tạm');
  // Phát tín hiệu từ trong tiến trình: trên Windows không gửi SIGINT cho tiến trình khác được.
  const url = (p) => JSON.stringify(new URL(p, import.meta.url).href);
  write(temp, { 'chay.mjs': `import fs from 'node:fs';
const { runSecondReview } = await import(${url('../core/second-review.mjs')});
const { buildContext } = await import(${url('../core/check.mjs')});
const [root, pid] = process.argv.slice(2);
const timer = setInterval(() => { if (fs.existsSync(pid)) { clearInterval(timer); process.emit('SIGINT', 'SIGINT'); process.emit('SIGINT', 'SIGINT'); } }, 50);
const r = await runSecondReview({ root, buildContext });
console.log(r.text); process.exitCode = r.exitCode;
` });
  const own = path.join(temp, 'gói');
  fs.mkdirSync(own);
  const pidFile = path.join(path.dirname(codex.env.PATH.split(path.delimiter)[0]), 'pid.json');
  const child = spawn(process.execPath, [path.join(temp, 'chay.mjs'), root, pidFile], { env: { ...codex.env, PATH: `${codex.env.PATH}${path.delimiter}${process.env.PATH}`, TEMP: own, TMP: own, TMPDIR: own }, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (s) => { out += s; });
  const code = await new Promise((ok) => { child.on('close', ok); });
  assert.equal(code, 3, out);
  assert.equal(read(root).state, STATE.unread);
  assert.match(read(root).reason, /bị dừng/);
  assert.deepEqual(fs.readdirSync(own), [], 'gói code còn nằm lại');
  for (const pid of codex.pids()) assert.ok(await gone(pid));
});
