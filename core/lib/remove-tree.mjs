import fs from 'node:fs';
import path from 'node:path';

/**
 * Xóa cả cây thư mục. Không dùng fs.rmSync: đã gặp trên Windows, Node 25.3, đường dẫn có dấu
 * tiếng Việt thì nó không xóa gì mà cũng không báo lỗi. Tệp trong .git là chỉ đọc nên phải mở quyền ghi rồi mới xóa được.
 */
export function removeTree(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { removeTree(p); continue; } // lối tắt (symlink, junction) không tính là thư mục nên không đi vào
    try { fs.unlinkSync(p); } catch { fs.chmodSync(p, 0o666); fs.unlinkSync(p); }
  }
  fs.rmdirSync(dir);
}
