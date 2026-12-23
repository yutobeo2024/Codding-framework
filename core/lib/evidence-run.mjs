// Bật lệnh chạy kịch bản của repo, kèm mã lần chạy, bộ ghi và cổng; hết giờ thì dọn cả cây tiến trình của nó.
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { repoEnv } from './repo-env.mjs';

export const RESULT_DIR = 'ket-qua';
export const RESULT_FILE = 'ket-qua.json';
const TOOLS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'evidence');
const TIMEOUT_MS = 30 * 60 * 1000;
const MAX_OUTPUT = 2 * 1024 * 1024;

/** Một cổng đang rảnh do hệ điều hành chọn, nên không bao giờ trùng máy chủ ai đó đang chạy sẵn. */
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

/** Dừng tiến trình do chính mình bật cùng mọi tiến trình con của nó. */
export function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* đã tự thoát */ }
}

/** Chạy một dòng lệnh qua shell. Trả { code, output, timedOut, error }; output chỉ giữ phần cuối. */
export function runTree(command, { cwd, env, timeoutMs = TIMEOUT_MS }) {
  return new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    const child = spawn(command, { cwd, env, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // Shell có thể đã thoát trước mà tiến trình con của nó còn giữ ống dẫn: không đóng ở đây thì chờ mãi.
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    const onSignal = () => { killTree(child); process.exit(1); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (s) => { output = (output + s).slice(-MAX_OUTPUT); });
    }
    const done = (code, error = null) => {
      clearTimeout(timer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      resolve({ code, output, timedOut, error });
    };
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code));
  });
}

/** Bỏ ảnh và trang của lần trước ở đúng những việc sắp chạy: chạy dở mà trang cũ còn ghi ĐẠT thì là nói dối. */
function clearOld(out, tasks) {
  for (const task of tasks) {
    const images = path.join(out, 'anh', task);
    const old = [path.join(out, `${task}.html`), ...(fs.existsSync(images) ? fs.readdirSync(images).map((f) => path.join(images, f)) : [])];
    for (const f of old) if (fs.existsSync(f)) fs.unlinkSync(f);
  }
}

/**
 * Bỏ trang của những việc không có trong names, và mục lục. Việc đã đổi tên, đã xóa, hay cấu hình hỏng nên không
 * chạy được: trang cũ còn nằm đó thì người mở ra vẫn đọc thấy chữ ĐẠT.
 */
export function dropPages(root, dir, names = []) {
  const out = path.join(root, dir, RESULT_DIR);
  if (!fs.existsSync(out)) return;
  for (const f of fs.readdirSync(out)) if (f.endsWith('.html') && !names.includes(f.slice(0, -5))) fs.unlinkSync(path.join(out, f));
}

/**
 * Chạy evidence.command cho các việc tasks. only: chỉ chạy đúng một việc.
 * Trả { run, command, result, data, problem }: data là ket-qua.json đã đọc, problem là lý do không dùng được nó.
 */
export async function runScripts({ root, evidence, tasks, only, timeoutMs }) {
  const out = path.join(root, evidence.dir, RESULT_DIR);
  clearOld(out, tasks);
  const run = randomUUID();
  const env = {
    ...repoEnv([root]),
    HARNESS_EVIDENCE_RUN: run,
    HARNESS_EVIDENCE_OUT: out,
    HARNESS_EVIDENCE_REPORTER: path.join(TOOLS, 'reporter.mjs'),
    HARNESS_EVIDENCE_HELPER: path.join(TOOLS, 'helper.cjs'),
    HARNESS_EVIDENCE_PORT: String(await freePort()),
  };
  // Dấu "/" ở cuối để tên việc này không chọn luôn việc có tên dài hơn; kết quả vẫn được lọc lại theo thư mục.
  const command = only ? `${evidence.command} "${evidence.dir}/${only}/"` : evidence.command;
  const result = await runTree(command, { cwd: root, env, timeoutMs });

  const file = path.join(out, RESULT_FILE);
  const read = () => {
    if (!fs.existsSync(file)) return { data: null, problem: 'lệnh chạy xong mà không ghi kết quả nào' };
    let data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { data: null, problem: `${RESULT_FILE} không đọc được` }; }
    if (data?.run !== run) return { data: null, problem: `${RESULT_FILE} là của lần chạy khác, lần này lệnh không ghi gì` };
    if (data.version !== 1 || !Array.isArray(data.items) || !Array.isArray(data.errors)) return { data: null, problem: `${RESULT_FILE} sai định dạng` };
    return { data, problem: null };
  };
  return { run, command, result, ...read() };
}
