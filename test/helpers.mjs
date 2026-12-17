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

export const lines = (n, text = 'x') => `${Array(n).fill(text).join('\n')}\n`;
