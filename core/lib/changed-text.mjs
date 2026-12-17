// Đọc một lượt nội dung hai bên của mọi tệp đổi. Gọi git riêng cho từng tệp thì trên Windows
// mỗi lần tốn vài chục mili giây, pre-commit chậm thấy rõ.
import { spawnSync } from 'node:child_process';

const TEXT_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|cs|php|rb|vue|svelte|astro|css|scss|sql|jsonc?|ya?ml)$/;
const MAX_BUFFER = 256 * 1024 * 1024;

/** specs: ["<commit>:<đường dẫn>"], commit rỗng là bản đã git add. Trả Map; git lỗi thì Map rỗng. */
function readBlobs(root, specs) {
  const found = new Map();
  if (!specs.length) return found;
  const r = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: `${specs.join('\n')}\n`, windowsHide: true, maxBuffer: MAX_BUFFER });
  if (r.status !== 0 || r.error) return found;
  let at = 0;
  for (const spec of specs) {
    const eol = r.stdout.indexOf(10, at);
    if (eol < 0) break;
    const size = /^[0-9a-f]+ \w+ (\d+)$/.exec(r.stdout.toString('utf8', at, eol))?.[1];
    at = eol + 1;
    if (size === undefined) { found.set(spec, null); continue; }
    found.set(spec, r.stdout.toString('utf8', at, at + Number(size)));
    at += Number(size) + 1;
  }
  return found;
}

const cache = new WeakMap();

/** Như ctx.read và ctx.readBase, nhưng tệp đổi được đọc trước một lượt. Tệp khác thì hỏi lại ctx. */
export function changedText(ctx) {
  if (!cache.has(ctx)) {
    const wanted = (p) => TEXT_FILE.test(p) && !p.includes('\n');
    const specs = ctx.changes.flatMap((c) => [
      ctx.mode === 'fast' && c.status !== 'D' && wanted(c.path) ? `:${c.path}` : null,
      ctx.base.sha && c.status !== 'A' && wanted(c.oldPath ?? c.path) ? `${ctx.base.sha}:${c.oldPath ?? c.path}` : null,
    ]).filter(Boolean);
    cache.set(ctx, readBlobs(ctx.root, specs));
  }
  const blobs = cache.get(ctx);
  const from = (prefix, path, fallback) => (blobs.has(`${prefix}:${path}`) ? blobs.get(`${prefix}:${path}`) : fallback(path));
  return {
    read: (path) => (ctx.mode === 'fast' ? from('', path, ctx.read) : ctx.read(path)),
    readBase: (path) => from(ctx.base.sha ?? '-', path, ctx.readBase),
  };
}
