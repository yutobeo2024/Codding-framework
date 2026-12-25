// Bản code đang chạy thật: thẻ phát hành gần nhất. Chép nó ra một thư mục trong repo để chạy lại test của nó.
import fs from 'node:fs';
import path from 'node:path';

import { CONFIG_FILE, parseConfig } from './config.mjs';
import { git, showFile } from './git.mjs';
import { removeTree } from './remove-tree.mjs';

export const COPY_DIR = '.harness-moc';

function configAt(root, sha) {
  const text = showFile(root, sha, CONFIG_FILE);
  return text === null ? null : parseConfig(text).config;
}

/**
 * Chọn bản cũ để so. Trả { sha, config, tag, name, note }, không có tag khi so với nhánh chính, hoặc { reason } khi không có bản nào dùng được.
 * Phải là thẻ phát hành chứ không chỉ là nhánh chính: PR trước bỏ code dùng cột, PR này xóa cột, cả hai cùng nằm
 * trong một lần phát hành thì so với nhánh chính vẫn xanh trong khi bản đang chạy hỏng.
 * added: các migration đang xét. Thẻ đã chứa một trong số đó thì không phải bản cũ: so với nó là so bản mới với chính nó.
 */
export function pickOldVersion(root, baseSha, released, added = []) {
  // Khóa xếp ghi sau cùng là khóa chính. Hai thẻ cùng một giây thì số phiên bản cao hơn mới là bản mới hơn; suffix: 1.0.0-rc.1 đứng trước 1.0.0.
  const tags = git(root, ['-c', 'versionsort.suffix=-', 'for-each-ref', '--sort=-version:refname', '--sort=-creatordate', '--format=%(refname:short)', `refs/tags/${released}`]).stdout.split('\n').map((t) => t.trim()).filter(Boolean);
  const commitOf = (tag) => git(root, ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`]).stdout.trim();
  const at = tags.findIndex((tag) => { const sha = commitOf(tag); return !added.some((file) => showFile(root, sha, file) !== null); });
  const tag = tags[at];
  const skipped = at < 0 ? tags : tags.slice(0, at);
  const why = skipped.length ? [`bỏ qua thẻ ${skipped.join(', ')} vì đã chứa migration đang xét`] : [];
  if (tag) {
    const sha = commitOf(tag);
    const config = configAt(root, sha);
    if (config?.heavy?.migrate) return { sha, config, tag, name: `bản phát hành ${tag}`, note: why[0] ?? null };
    why.push(`bản phát hành ${tag} chưa khai heavy.migrate nên không có lệnh dựng dữ liệu cũ`);
  } else why.push(`chưa có thẻ phát hành nào ${skipped.length ? 'trước đó' : `khớp "${released}"`}`);
  const config = configAt(root, baseSha);
  if (config?.heavy?.migrate) return { sha: baseSha, config, name: 'bản ở nhánh chính', note: `${why.join('; ')}; chỉ chứng minh được là lùi được một PR` };
  return { reason: `${why.join('; ')}; bản ở nhánh chính cũng chưa khai heavy.migrate` };
}

/** Các bản chép còn sót từ lần bị ngắt. */
export function leftoverCopies(root) {
  const dir = path.join(root, COPY_DIR);
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => `${COPY_DIR}/${d.name}`) : [];
}

/**
 * Chép bản ở sha vào .harness-moc/<id>. Không có node_modules và không tạo liên kết: Node tự tìm thư viện ở thư mục cha,
 * và khi dọn thì không thể xóa xuyên sang node_modules thật. Dùng git với chỉ mục tạm, không đụng chỉ mục của repo.
 */
export function copyVersion(root, sha, id) {
  const top = path.join(root, COPY_DIR);
  const dir = path.join(top, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(top, '.gitignore'), '*\n'); // repo chưa khai .gitignore thì git vẫn không thấy bản chép
  const index = path.join(top, `${id}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    for (const args of [['read-tree', sha], ['checkout-index', '--all', '--quiet', `--prefix=${COPY_DIR}/${id}/`]]) {
      const r = git(root, args, { env });
      if (r.code !== 0) throw new Error(`git ${args[0]} lỗi: ${r.stderr.trim()}`);
    }
  } finally { if (fs.existsSync(index)) fs.unlinkSync(index); }
  return dir;
}

/** Xóa đúng bản chép vừa tạo. Trả tên nó nếu không xóa được. */
export function dropCopy(root, id) {
  const top = path.join(root, COPY_DIR);
  const dir = path.join(top, id);
  // Windows còn giữ tệp một lúc sau khi lệnh vừa chạy thoát, nên thử lại vài lần rồi mới chịu thua.
  for (let n = 0; fs.existsSync(dir); n++) {
    try { removeTree(dir); } catch {
      if (n === 5) return `${COPY_DIR}/${id}`;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
  if (!leftoverCopies(root).length) {
    try { fs.unlinkSync(path.join(top, '.gitignore')); fs.rmdirSync(top); } catch { /* một lần kiểm khác vừa tạo bản chép của nó */ }
  }
  return null;
}
