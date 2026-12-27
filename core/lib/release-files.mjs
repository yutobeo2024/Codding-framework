// Ổ đĩa của máy đang chạy: chỗ trống, thư mục tệp phải có, và đồ còn sót của lần chạy trước.
import fs from 'node:fs';
import path from 'node:path';

import { boxesOfOthers } from './release-docker.mjs';
import { ReleaseError } from './release-errors.mjs';

/** Tên mọi thư mục tạm bắt đầu bằng chữ này, để lần chạy sau nhận ra đồ sót. */
export const TEMP_PREFIX = 'harness-sl-';

/** Phần trăm đã dùng của ổ đĩa chứa thư mục này. */
export function diskPercent(dir) {
  const { blocks, bfree, bavail } = fs.statfsSync(dir);
  return Math.ceil((100 * (blocks - bfree)) / (blocks - bfree + bavail || 1));
}

export function freeBytes(dir) {
  const { bavail, bsize } = fs.statfsSync(dir);
  return BigInt(bavail) * BigInt(bsize);
}

/** Số byte viết cho người đọc, ví dụ "1,5 GB". */
export function sizeText(bytes) {
  const mb = Number(bytes) / 1e6;
  return (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb.toFixed(1)} MB`).replace('.', ',');
}

export function checkFolders(files, filesRoot) {
  const lacking = files.filter((f) => !fs.statSync(path.join(filesRoot, f), { throwIfNoEntry: false })?.isDirectory());
  // restic vẫn gửi phần còn lại khi thiếu một thư mục, nên phải chặn trước: thiếu tệp của khách không phải là một bản sao lưu.
  if (lacking.length) throw new ReleaseError(`thiếu thư mục tệp ${lacking.join(', ')} nên chưa gửi gì; sửa release.files hoặc filesRoot`);
}

/** Lời nhắc về đồ của lần chạy khác, null là không có. Có thể một việc khác đang chạy thật nên chỉ nêu tên, không tự xóa. */
export function leftovers(workDir) {
  const found = [
    ...fs.readdirSync(workDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(TEMP_PREFIX)).map((e) => `thư mục ${path.join(workDir, e.name)}`),
    ...boxesOfOthers().map((name) => `container ${name}`),
  ];
  if (!found.length) return null;
  return ['Thấy đồ của lần chạy khác, có thể còn dữ liệu chưa mã hóa. Không có việc sao lưu nào khác đang chạy thì đây là đồ sót, chủ dự án tự xóa:', ...found.map((f) => `  - ${f}`)].join('\n');
}
