// Người soát thứ hai xét những tệp nào, tệp nào không bao giờ được gửi ra ngoài, và mã của bản đang xét.
import fs from 'node:fs';
import path from 'node:path';

import { git } from './git.mjs';
import { matchAny } from './glob.mjs';
import { contentId, declaredFiles, filesId, isReport } from './heavy.mjs';
import { isMarkup, isSource } from './source.mjs';

const LOCKFILE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|deno\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum|composer\.lock|Gemfile\.lock)$/;
const DOCUMENT = /\.(?:md|txt|rst|adoc|pdf|docx?|pptx?|png|jpe?g|gif|webp|avif|ico|svg|bmp|mp[34]|webm|wav|ogg|woff2?|ttf|otf|eot)$|(?:^|\/)(?:LICENSE|NOTICE|\.editorconfig)$/i;

// Tên cho biết trong đó là bí mật. Quét bằng gitleaks là lớp sau, không thay lớp này.
const SECRET_FILE = [
  /(?:^|\/)\.env/i, /\.env$/i, /(?:^|\/)\.dev\.vars/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|ppk|crt|cer|der|gpg|asc|kdbx|age|tfvars|tfstate)(?:\.|$)/i,
  /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)/i, /(?:^|\/)\.(?:npmrc|netrc|pgpass|htpasswd|pypirc|dockercfg|git-credentials)$/i,
  /(?:^|\/)[^/]*(?:credential|secret|service[-_]?account)[^/]*\.(?:json|ya?ml|toml|ini|conf)$/i,
];
const DATA_FILE = /\.(?:csv|tsv|xlsx?|ods|parquet|sqlite3?|db|mdb|accdb|dump|bak|jsonl|ndjson|xml|log|zip|gz|tar|7z|rar)$/i;
const CONFIG_JSON = /(?:^|\/)(?:package|harness|turbo|nx|vercel|biome|components|manifest|wrangler|[tj]sconfig[^/]*|[^/]*\.config|\.[^/]*rc)\.json$/i;
const OTHER_CODE = /\.(?:mdx|html?|sh|bash|ps[md]?1|bat|cmd|ya?ml|toml|jsonc|json5|graphql|gql|prisma|proto|tf|ini|conf|cfg|ejs|hbs|pug|njk|liquid|c|h|cc|cpp|hpp|swift|dart|lua|exs?|scala|less|sass)$|(?:^|\/)(?:Dockerfile[^/]*|Makefile|Procfile|Caddyfile|\.gitignore|\.gitattributes|\.dockerignore|\.(?:eslint|prettier|babel|stylelint)rc)$|(?:^|\/)\.husky\/[^/]+$/;

const byName = (a, b) => (a < b ? -1 : 1);

/** Tệp không cần người soát thứ hai: báo cáo, test, lockfile, tài liệu, ảnh. Tệp Nặng thì luôn cần, kể cả bảng viết bằng .md. */
function isQuiet(file, { level, config }) {
  if (isReport(file)) return true;
  if (level.files.includes(file)) return false;
  return matchAny(file, config.protectedTests) || LOCKFILE.test(file) || DOCUMENT.test(file);
}

/** Đọc nội dung hiện tại; thư mục của kho con (submodule) thì coi như không có nội dung. */
function readNow(ctx, file) {
  try { return ctx.read(file); } catch (e) { if (e.code === 'EISDIR') return null; throw e; }
}

/**
 * Trả { changes, names, heavy, id, codeId }. changes: tệp phải soát; names: mọi tên, cả tên cũ của tệp dời chỗ.
 * id là mã phải khớp: mã nội dung khi việc Nặng, không thì mã của mọi tệp code. codeId luôn là mã của mọi tệp code.
 */
export function secondScope(ctx) {
  const changes = ctx.changes.filter((c) => [c.oldPath, c.path].some((f) => f && !isQuiet(f, ctx)));
  const names = [...new Set(changes.flatMap((c) => [c.oldPath, c.path]).filter((f) => f && !isReport(f)))].sort(byName);
  const read = (f) => readNow(ctx, f);
  const codeId = names.length ? filesId(names, read) : null;
  return { changes, names, heavy: ctx.level.heavy, id: ctx.level.heavy ? contentId({ level: ctx.level, read }) : codeId, codeId };
}

/** Vì sao tên tệp này không được gửi; null là được. Không nhận ra loại nào thì cũng không gửi. */
function nameProblem(file, { config }) {
  if (SECRET_FILE.some((p) => p.test(file))) return 'tên tệp cho thấy trong đó là khóa hay cấu hình bí mật';
  if (DATA_FILE.test(file)) return 'là tệp dữ liệu';
  if (declaredFiles(config.heavy).includes(file)) return null;
  if (matchAny(file, config.migrations.flatMap((m) => [m.files, m.journal].filter(Boolean)))) return null;
  // Nằm trong heavy.paths cũng không được miễn: mẫu hay dùng là ".../data/**", đúng chỗ người ta để dữ liệu.
  if (/\.sql$/i.test(file)) return 'tệp SQL không khai trong migrations, có thể là bản chép dữ liệu';
  if (/\.json$/i.test(file)) return CONFIG_JSON.test(file) ? null : 'tệp JSON có thể là dữ liệu';
  return isSource(file) || isMarkup(file) || OTHER_CODE.test(file) || /\.md$/i.test(file) ? null : 'không nhận ra đây là loại tệp gì';
}

/** Tệp thật nằm đúng chỗ ghi trong tên không. Lối tắt có thể dẫn ra ngoài repo hay tới tệp .env. */
function isInPlace(root, file) {
  const real = path.relative(fs.realpathSync(root), fs.realpathSync(path.join(root, file)));
  return real.split(path.sep).join('/').normalize('NFC') === file.normalize('NFC');
}

/** Trả hàm (thay đổi) → vì sao không được gửi, hoặc null. */
export function sendProblems(ctx, { names }) {
  const asked = git(ctx.root, ['check-ignore', '--no-index', '-z', '--stdin'], { input: names.map((n) => `${n}\0`).join('') });
  if (![0, 1].includes(asked.code)) throw new Error('git check-ignore bị lỗi nên không biết tệp nào được phép gửi');
  const ignored = new Set(asked.stdout.split('\0'));
  return ({ path: file, oldPath, status }) => {
    for (const name of [oldPath, file].filter(Boolean)) {
      const problem = nameProblem(name, ctx) ?? (ignored.has(name) ? 'git đang bỏ qua tệp này' : null);
      if (problem) return problem;
    }
    if (status === 'D') return null;
    const abs = path.join(ctx.root, file);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return 'không phải tệp thường';
    return isInPlace(ctx.root, file) ? null : 'là lối tắt tới chỗ khác';
  };
}
