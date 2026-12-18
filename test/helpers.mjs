// Dựng repo giả cho test. Thư mục tạm không tự xóa; nằm gọn trong một chỗ để dọn một lần.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runFile } from '../core/lib/run.mjs';

export const TMP_ROOT = process.env.HARNESS_TEST_TMP ?? path.join(os.tmpdir(), 'sdlc-v1-test');

export const CONFIG = {
  version: '1.0.0', profile: 'none', packages: [], mainBranches: ['main'],
};

export function tmpDir(label = 'repo') {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(TMP_ROOT, `${label} có dấu-`)); // dấu cách và tiếng Việt là cố ý
}

export function write(root, files) {
  for (const [p, content] of Object.entries(files)) {
    const abs = path.join(root, p);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
}

export function gitIn(root, ...args) {
  const r = runFile('git', args, { cwd: root });
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

export function commitAll(root, message = 'thay đổi') {
  gitIn(root, 'add', '-A');
  gitIn(root, 'commit', '-q', '--allow-empty', '-m', message);
  return gitIn(root, 'rev-parse', 'HEAD');
}

/** Repo ở nhánh main, có harness.json và một commit. */
export function makeRepo(files = {}, config = {}) {
  const root = tmpDir();
  gitIn(root, 'init', '-q', '-b', 'main');
  gitIn(root, 'config', 'user.name', 'Nguoi Thu');
  gitIn(root, 'config', 'user.email', 'nguoi-thu@example.invalid');
  gitIn(root, 'config', 'core.autocrlf', 'false');
  gitIn(root, 'config', 'core.hooksPath', path.join(root, '.git', 'hooks'));
  write(root, { 'harness.json': { ...CONFIG, ...config }, ...files });
  commitAll(root, 'khởi tạo');
  return root;
}

/**
 * Chờ tới khi tiến trình mất hẳn, tối đa ms; trả false nếu nó còn sống. Trên Linux, tiến trình vừa bị dừng còn nằm
 * lại một thoáng chờ hệ điều hành dọn, hỏi ngay thì vẫn thấy.
 */
export async function gone(pid, ms = 5000) {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`mã tiến trình không hợp lệ: ${pid}`);
  for (const end = Date.now() + ms; ; await new Promise((ok) => { setTimeout(ok, 20); })) {
    try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') return true; throw e; }
    if (Date.now() > end) return false;
  }
}

export const lines = (n, text = 'x') => `${Array(n).fill(text).join('\n')}\n`;
