// Chạy lệnh ngoài, không ném lỗi: người gọi tự đọc code, missing, timedOut.
import { spawnSync } from 'node:child_process';

const MAX_BUFFER = 64 * 1024 * 1024;

function toResult(r) {
  return {
    code: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    missing: r.error?.code === 'ENOENT',
    timedOut: r.error?.code === 'ETIMEDOUT',
    error: r.error ?? null,
  };
}

/** Chạy một chương trình với danh sách tham số, không qua shell. */
export function runFile(file, args, { cwd, env, timeoutMs, input } = {}) {
  return toResult(spawnSync(file, args, {
    cwd, env: env ?? process.env, timeout: timeoutMs, input,
    encoding: 'utf8', windowsHide: true, maxBuffer: MAX_BUFFER,
  }));
}

/** Chạy một dòng lệnh do repo khai trong harness.json, qua shell của hệ điều hành. */
export function runShell(command, { cwd, env, timeoutMs } = {}) {
  return toResult(spawnSync(command, {
    cwd, env: env ?? process.env, timeout: timeoutMs, shell: true,
    encoding: 'utf8', windowsHide: true, maxBuffer: MAX_BUFFER,
  }));
}
