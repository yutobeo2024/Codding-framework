// Ghi một danh sách thao tác { path, action: 'create'|'update'|'delete', content, executable } một lượt.
// Lỗi giữa chừng thì trả mọi tệp về như trước rồi mới ném lỗi.
import fs from 'node:fs';
import path from 'node:path';

/** Xóa các thư mục rỗng từ dir trở lên, dừng ở stop hoặc ở thư mục còn tệp. Không xóa gì trong .git. */
function pruneEmpty(dir, stop = null) {
  for (let d = dir; !d.split(path.sep).includes('.git'); d = path.dirname(d)) {
    try { fs.rmdirSync(d); } catch { return; }
    if (d === stop) return;
  }
}

function write(op) {
  const undo = { path: op.path, before: null, mode: null, createdDir: null };
  if (fs.existsSync(op.path)) {
    undo.before = fs.readFileSync(op.path);
    undo.mode = fs.statSync(op.path).mode;
  }
  if (op.action === 'delete') fs.unlinkSync(op.path);
  else {
    for (let d = path.dirname(op.path); !fs.existsSync(d); d = path.dirname(d)) undo.createdDir = d;
    fs.mkdirSync(path.dirname(op.path), { recursive: true });
    fs.writeFileSync(op.path, op.content);
    if (op.executable) fs.chmodSync(op.path, 0o755);
  }
  return undo;
}

function revert({ path: file, before, mode, createdDir }) {
  if (before !== null) {
    fs.writeFileSync(file, before);
    fs.chmodSync(file, mode);
    return;
  }
  if (fs.existsSync(file)) fs.unlinkSync(file);
  if (createdDir) pruneEmpty(path.dirname(file), createdDir);
}

export function applyOperations(ops) {
  const done = [];
  for (const op of ops) {
    try { done.push(write(op)); } catch (e) {
      const stuck = [];
      for (const u of done.reverse()) {
        try { revert(u); } catch { stuck.push(u.path); }
      }
      throw new Error(`không ghi được ${op.path} (${e.code ?? e.message}); ${stuck.length ? `CHƯA hoàn nguyên được: ${stuck.join(', ')}` : 'đã hoàn nguyên mọi tệp'}`);
    }
  }
  for (const op of ops) if (op.action === 'delete') pruneEmpty(path.dirname(op.path));
}
