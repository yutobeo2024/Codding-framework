// Người soát thứ hai xét những tệp nào, tệp nào không bao giờ được gửi ra ngoài, và mã của bản đang xét.
import fs from 'node:fs';
import path from 'node:path';

import { git, showFile } from './git.mjs';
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
];
const SECRET_NAME = /credential|secret|passw|passphrase|service[-_ ]?account|mat[-_ ]?khau/;
const ENV_NAME = /^env(?:ironment)?[._-]|\.env\./;
// Code tên reset-password.ts là chỗ cần soát nhất nên vẫn gửi, giá trị trong đó đã được che. Tên chỉ nói về kho mật khẩu thì không gửi.
const SECRET_CODE = /(?:credentials|secrets|passwords|passwds)|^(?:[-_. ]*(?:credential|secret|password|passwd|matkhau|mat[-_ ]khau|prod|production|dev|development|staging|local|test|config|app|db))+$/;
/** Trừ src/lib/password.ts, src/auth/credentials.ts: nằm trong thư mục code thì là code băm và kiểm mật khẩu, đúng chỗ cần soát. */
const AUTH_CODE = /^(?!(?:.*\/)?(?:config|conf|secrets?|env|data)\/)(?:.*\/)?(?:src|app|lib|server)\/(?:.*\/)?(?:passwords?|passwd|credentials?|mat[-_ ]?khau)\.[^./]+$/;
const DATA_FILE =/\.(?:csv|tsv|xlsx?|ods|parquet|sqlite3?|db|mdb|accdb|dump|bak|jsonl|ndjson|xml|log|zip|gz|tar|7z|rar)$/i;
const DATA_DIR = /(?:^|\/)(?:[^/]*[-_ ])?(?:du[-_ ]?lieu|fixtures?|seeds?)\//;
/** "data" nằm dưới thư mục code thì thường là lớp đọc ghi dữ liệu, như src/features/<tên>/data của app mẫu. */
const DATA_FOLDER = /(?:^|\/)(?:[^/]*[-_ ])?data\//;
const CODE_FOLDER = /(?:^|\/)(?:src|app|lib|server|features|packages|apps)\/(?:.*\/)?data\//;
// Tệp cấu hình viết bằng định dạng cũng hay dùng để chứa dữ liệu: chỉ nhận tên quen thuộc.
const FORMAT = /\.(?:json|jsonc|json5|ya?ml|toml)$/i;
const CONFIG_NAME = /(?:^|\/)(?:package|harness|turbo|nx|vercel|biome|components|manifest|wrangler|[tj]sconfig[^/]*|[^/]*\.config|config|\.[^/]*rc|(?:docker-)?compose[^/]*|pnpm-workspace|openapi|swagger|mkdocs|kustomization|values[^/]*|chart|skaffold|serverless|template|application[^/]*|action|lefthook|render|fly|netlify|railway|pyproject|cargo|bunfig|deno|dependabot|cloudbuild|azure-pipelines|codecov|\.(?:gitlab-ci|pre-commit-config|travis|golangci|yamllint|eslintrc|prettierrc|stylelintrc))\.(?:json|jsonc|json5|ya?ml|toml)$/i;
const CONFIG_DIR = /(?:^|\/)(?:\.github|\.gitea|\.gitlab|\.circleci|k8s|kubernetes|helm|charts|manifests)\/.*\.ya?ml$/i;
const OTHER_CODE = /\.(?:mdx|html?|sh|bash|ps[md]?1|bat|cmd|graphql|gql|prisma|proto|tf|ini|conf|cfg|ejs|hbs|pug|njk|liquid|c|h|cc|cpp|hpp|swift|dart|lua|exs?|scala|less|sass)$|(?:^|\/)(?:Dockerfile[^/]*|Makefile|Procfile|Caddyfile|\.gitignore|\.gitattributes|\.dockerignore|\.(?:eslint|prettier|babel|stylelint)rc)$|(?:^|\/)\.husky\/[^/]+$/;

const byName = (a, b) => (a < b ? -1 : 1);

/**
 * Chủ dự án đã cho gửi code ở bản đang nằm trên nhánh chính chưa: null là rồi, không thì { kind, text }. Bản trên nhánh đang làm
 * không tính, vì ai viết code ở đó cũng tự khai được, mà code đã gửi đi thì không lấy lại được. Đòi ở cả mốc rẽ nhánh lẫn đầu nhánh chính
 * mà máy này biết: tắt ở nhánh chính rồi thì nhánh rẽ từ trước cũng phải thôi gửi. Không tự fetch.
 */
export function consentProblem({ root, readBase, config }) {
  const [main] = config.mainBranches;
  const remotes = git(root, ['remote']).stdout.trim().split(/\s+/).filter(Boolean);
  if (remotes.length && !remotes.includes('origin')) {
    return { kind: 'missing', text: `repo có máy chủ tên ${remotes.join(', ')} mà không có origin, nên không biết bản nào chủ dự án đã gộp; đặt lại tên bằng git remote rename ${remotes[0]} origin` };
  }
  const tip = [`refs/remotes/origin/${main}`, `refs/heads/${main}`].find((ref) => git(root, ['rev-parse', '--verify', '--quiet', ref]).code === 0);
  const places = [['nhánh chính', () => readBase('harness.json')], ...(tip ? [[`đầu nhánh chính (${tip.replace(/^refs\/(?:remotes|heads)\//, '')})`, () => showFile(root, tip, 'harness.json')]] : [])];
  for (const [where, read] of places) {
    let before;
    try { before = JSON.parse((read() ?? '{}').replace(/^\uFEFF/, '')); } catch {
      return { kind: 'broken', text: `harness.json ở ${where} bị hỏng nên không biết chủ dự án đã cho gửi code hay chưa` };
    }
    if (before?.secondReview?.tool !== config.secondReview.tool) return { kind: 'missing', text: `harness.json ở ${where} ${where === 'nhánh chính' ? 'chưa khai' : 'không còn khai'} "secondReview"` };
    if (before.mainBranches?.[0] !== main) return { kind: 'missing', text: 'nhánh này đã đổi mainBranches trong harness.json nên không biết đâu là nhánh chính thật' };
  }
  return null;
}

/** Lời khi thay đổi đã nằm ở nhánh chính, cùng cách nói với luật review: máy không thấy lần kiểm ở PR nên không nói là đã kiểm. */
export function mergedReason({ ci, root, config }) {
  const remote = `origin/${config.mainBranches[0]}`;
  if (ci || git(root, ['rev-parse', '--verify', '--quiet', remote]).code === 0) return 'đã gộp vào nhánh chính; kết quả của người soát thứ hai được đòi ở PR, máy không kiểm lại ở đây';
  return `coi như đã gộp vì đang ở nhánh chính, nhưng repo không có ${remote} nên không biết đã qua PR chưa; có thể Codex chưa đọc`;
}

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

const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();

function hasSecretName(file) {
  const name = plain(path.posix.basename(file));
  if (isSource(file) || isMarkup(file)) return !AUTH_CODE.test(plain(file)) && SECRET_CODE.test(name.replace(/\.[^.]+$/, '')) && SECRET_NAME.test(name);
  return SECRET_NAME.test(name) || ENV_NAME.test(name);
}

/** Vì sao tên tệp này không được gửi; null là được. Không nhận ra loại nào thì cũng không gửi. */
function nameProblem(file, { config }) {
  if (SECRET_FILE.some((p) => p.test(file)) || hasSecretName(file)) return 'tên tệp cho thấy trong đó là khóa hay cấu hình bí mật';
  if (DATA_FILE.test(file)) return 'là tệp dữ liệu';
  if (declaredFiles(config.heavy).includes(file)) return null;
  if (matchAny(file, config.migrations.flatMap((m) => [m.files, m.journal].filter(Boolean)))) return null;
  // Nằm trong heavy.paths cũng không được miễn: mẫu hay dùng là ".../data/**", đúng chỗ người ta để dữ liệu.
  if (/\.sql$/i.test(file)) return 'tệp SQL không khai trong migrations, có thể là bản chép dữ liệu';
  const lower = plain(file);
  const isCode = isSource(file) || isMarkup(file);
  if (DATA_DIR.test(lower) || (DATA_FOLDER.test(lower) && !(isCode && CODE_FOLDER.test(lower)))) return 'nằm trong thư mục dữ liệu';
  if (FORMAT.test(file)) return CONFIG_NAME.test(file) || CONFIG_DIR.test(file) ? null : 'tệp JSON, YAML, TOML không phải cấu hình quen thuộc, có thể là dữ liệu';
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
