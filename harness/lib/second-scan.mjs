// Quét một đoạn chữ bằng gitleaks trong thư mục riêng, với bộ luật mặc định: cấu hình nới của repo hay của máy đều không có tác dụng.
import fs from 'node:fs';
import path from 'node:path';

import { runFile } from './run.mjs';

const LEAKS_FOUND = 10; // mã riêng, vì mặc định gitleaks dùng chung mã 1 cho "có bí mật" và "bị lỗi"
const TIMEOUT_MS = 60_000;

/** Không quét được. message là lời cho người đọc, không mang nội dung đã quét. */
export class ScanError extends Error {}

/** Trả số thứ tự các dòng dính bí mật. Không quét được thì ném ScanError, không bao giờ coi là sạch. */
export function leakLines(dir, name, text, timeoutMs = TIMEOUT_MS) {
  const own = path.join(dir, name);
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, 'chu.txt'), text);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GITLEAKS_/i.test(k)));
  const r = runFile('gitleaks', ['dir', '.', '--redact', '--ignore-gitleaks-allow', '--no-banner', '--no-color', '--log-level', 'error',
    '--exit-code', String(LEAKS_FOUND), '--report-format', 'json', '--report-path', '-'], { cwd: own, env, timeoutMs });
  if (r.missing) throw new ScanError('máy chưa có gitleaks nên chưa quét được bí mật trong gói');
  if (r.timedOut) throw new ScanError(`gitleaks chạy quá ${timeoutMs / 1000} giây nên đã bị dừng`);
  if (![0, LEAKS_FOUND].includes(r.code) || r.stderr.trim()) throw new ScanError(`gitleaks bị lỗi (mã ${r.code})`);
  return JSON.parse(r.stdout).flatMap((l) => Array.from({ length: l.EndLine - l.StartLine + 1 }, (_, i) => l.StartLine + i));
}
