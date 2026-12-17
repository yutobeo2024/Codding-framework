// Chép cả thư mục. Không dùng fs.cpSync: Node 25 trên Windows sập cả tiến trình, không báo lỗi,
// khi đường dẫn có dấu tiếng Việt (đã tái hiện).
import fs from 'node:fs';
import path from 'node:path';

export function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const [src, dst] = [path.join(from, entry.name), path.join(to, entry.name)];
    if (entry.isDirectory()) copyDir(src, dst);
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}
