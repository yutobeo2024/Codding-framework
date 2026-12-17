// Nhìn repo đích và ghi lại sự thật. Chỉ đọc, không ghi, không chạy lệnh nào của repo, không mở .env.
import fs from 'node:fs';
import path from 'node:path';
import { git, listFiles } from '../core/lib/git.mjs';
import { matchAny, matchGlob } from '../core/lib/glob.mjs';
import { isSource } from '../core/lib/source.mjs';
import { countLines } from '../core/rules/max-lines.mjs';
import { detectRuntimeRoots } from './runtime-roots.mjs';
import { chooseTsconfig } from './tsconfig.mjs';

export class InitError extends Error {}

export const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const NEW_REPO_MAX_FILES = 10;
const NEW_REPO_MAX_COMMITS = 5;
const LOCKFILES = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun', 'package-lock.json': 'npm' };

export const readText = (root, p) => {
  const abs = path.join(root, p);
  return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
};

export function readJson(root, p) {
  const text = readText(root, p);
  if (text === null) return null;
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) {
    throw new InitError(`${p} không phải JSON hợp lệ (${e.message}). Sửa tệp này rồi chạy lại; init chưa ghi gì.`);
  }
}

const join = (dir, p) => (dir === '.' ? p : `${dir}/${p}`);
const depsOf = (json) => ({ ...json?.dependencies, ...json?.devDependencies });

function detectManager(root, rootJson) {
  const declared = /^(npm|pnpm|yarn|bun)@(.+)$/.exec(rootJson?.packageManager ?? '');
  const locks = Object.keys(LOCKFILES).filter((f) => fs.existsSync(path.join(root, f)));
  const names = [...new Set(locks.map((f) => LOCKFILES[f]))];
  return {
    name: declared?.[1] ?? names[0] ?? 'npm',
    version: declared?.[2] ?? null,
    notes: !declared && names.length > 1 ? [`có nhiều lockfile (${locks.join(', ')}), tạm dùng ${names[0]}; nên bỏ bớt`] : [],
  };
}

/** Mục packages của pnpm-workspace.yaml: đọc đúng dạng danh sách thường dùng, không cần thư viện YAML. */
export function pnpmWorkspacePackages(text) {
  const inline = /^packages:\s*\[(.*)\]/m.exec(text ?? '');
  const block = /^packages:[ \t]*(?:#.*)?\r?\n((?:[ \t]*(?:-.*|#.*)?(?:\r?\n|$))*)/m.exec(text ?? '');
  const items = inline ? inline[1].split(',') : (block?.[1] ?? '').split(/\r?\n/).filter((l) => /^\s*-/.test(l)).map((l) => l.replace(/^\s*-/, ''));
  return items.map((s) => s.replace(/\s#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
}

function workspaceDirs(root, rootJson, files) {
  const declared = Array.isArray(rootJson?.workspaces) ? rootJson.workspaces : rootJson?.workspaces?.packages ?? [];
  const patterns = [...declared, ...pnpmWorkspacePackages(readText(root, 'pnpm-workspace.yaml'))].map((p) => p.replace(/^(!?)\.\//, '$1').replace(/\/$/, ''));
  const hit = (file, p) => matchGlob(file, `${p}/package.json`);
  const yes = patterns.filter((p) => !p.startsWith('!'));
  const no = patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
  return files.filter((f) => f.endsWith('/package.json') && yes.some((p) => hit(f, p)) && !no.some((p) => hit(f, p))).map((f) => path.posix.dirname(f));
}

/** Thư mục có thể là package: theo workspaces; không có thì gốc repo; gốc không có package.json thì tìm bên trong. */
function packageDirs(root, rootJson, files) {
  const workspaces = workspaceDirs(root, rootJson, files);
  if (workspaces.length) return { monorepo: true, dirs: workspaces };
  if (rootJson) return { monorepo: false, dirs: ['.'] };
  const all = files.filter((f) => f.endsWith('/package.json')).map((f) => path.posix.dirname(f));
  return { monorepo: false, dirs: all.filter((d) => !all.some((o) => o !== d && d.startsWith(`${o}/`))) };
}

function describePackage(root, dir, files, rootJson) {
  const json = readJson(root, join(dir, 'package.json')) ?? {};
  const has = (p) => fs.existsSync(path.join(root, dir, p));
  const own = files.filter((f) => dir === '.' || f.startsWith(`${dir}/`));
  const tsconfig = chooseTsconfig((p) => (has(p) ? readText(root, join(dir, p)) : null));
  return {
    dir,
    scripts: json.scripts ?? {},
    deps: { ...depsOf(rootJson), ...depsOf(json) },
    hasTsconfig: has('tsconfig.json'),
    tsconfig: tsconfig.file,
    tsconfigReal: tsconfig.real,
    tsconfigNote: tsconfig.note,
    references: tsconfig.references,
    eslintConfig: own.some((f) => /^eslint\.config\.[cm]?[jt]s$/.test(dir === '.' ? f : f.slice(dir.length + 1))),
    hasSource: own.some((f) => SOURCE.test(f)),
    hasPostgresTests: own.some((f) => matchGlob(f, '*.pg.test.ts')),
  };
}

function detectMainBranch(root) {
  const ask = (...args) => { const r = git(root, args); return r.code === 0 ? r.stdout.trim() : ''; };
  const remote = ask('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//, '');
  if (remote) return { name: remote, sure: true };
  for (const ref of ['refs/heads', 'refs/remotes/origin']) {
    for (const name of ['main', 'master']) if (ask('rev-parse', '--verify', '--quiet', `${ref}/${name}`)) return { name, sure: true };
  }
  return { name: ask('symbolic-ref', '--quiet', '--short', 'HEAD') || 'main', sure: false };
}

/** Thư mục migration: theo sổ của Drizzle, theo kiểu mỗi migration một thư mục, hoặc theo drizzle.config. */
function detectMigrations(root, files) {
  const found = new Map();
  for (const f of files) {
    const journal = /^((?:.+\/)?([^/]+))\/meta\/_journal\.json$/.exec(f);
    if (journal) found.set(journal[1], { files: `${journal[1]}/*.sql`, journal: f });
    const folder = /^(.+)\/\d{14}_[^/]+\/migration\.sql$/.exec(f);
    if (folder && !found.has(folder[1])) found.set(folder[1], { files: `${folder[1]}/**/*.sql` });
  }
  for (const f of files.filter((p) => /(^|\/)drizzle\.config\.([cm]?[jt]s|json)$/.test(p))) {
    const out = /\bout["']?\s*:\s*["'`]([^"'`$]+)["'`]/.exec(readText(root, f) ?? '')?.[1] ?? 'drizzle';
    const dir = path.posix.join(path.posix.dirname(f), out.replaceAll('\\', '/')).replace(/\/$/, '');
    if (!found.has(dir) && !dir.startsWith('..')) found.set(dir, { files: `${dir}/**/*.sql`, journal: `${dir}/meta/_journal.json` });
  }
  return [...found.values()];
}

/** Đếm đúng như luật max-lines, để con số in ra khớp với lúc kiểm. */
export function filesOverLimit(root, files, { limit, exclude }) {
  return files.filter((f) => isSource(f) && !matchAny(f, exclude))
    .map((file) => ({ file, lines: countLines(readText(root, file) ?? '') }))
    .filter((f) => f.lines > limit)
    .sort((a, b) => b.lines - a.lines);
}

const detectFeatureRoots = (files) => [...new Set(files
  .map((f) => /^((?:.*\/)?(?:src|app)\/features)\/[^/]+\/.+\.[cm]?[jt]sx?$/.exec(f)?.[1]).filter(Boolean))].sort();

const detectLayout = (root, { files, packages, monorepo }, read) => ({
  migrations: detectMigrations(root, files),
  featureRoots: detectFeatureRoots(files),
  ...detectRuntimeRoots({ files, packages, monorepo, read }),
});

/** Sự thật về repo sau khi thêm các tệp { path, content } của tính năng mẫu, để harness.json khớp ngay từ đầu. */
export function withExtraFiles(facts, root, extra) {
  const added = new Map(extra.map((f) => [f.path, f.content]));
  const postgres = [...added.keys()].some((f) => matchGlob(f, '*.pg.test.ts'));
  const next = {
    ...facts,
    files: [...new Set([...facts.files, ...added.keys()])],
    packages: facts.packages.map((p) => ({ ...p, hasPostgresTests: p.hasPostgresTests || postgres })),
  };
  return { ...next, ...detectLayout(root, next, (p) => added.get(p) ?? readText(root, p)) };
}

export function detectRepo(root) {
  if (!fs.existsSync(root)) throw new InitError(`Không có thư mục ${root}.`);
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  if (prefix.missing) throw new InitError('Máy chưa có git.');
  if (prefix.code !== 0) throw new InitError('Đây chưa phải repo git. Chạy "git init" trong thư mục này trước.');
  if (prefix.stdout.trim()) throw new InitError('--root phải là gốc của repo git, không phải thư mục con.');

  const files = listFiles(root, 'full');
  const rootJson = readJson(root, 'package.json');
  const commits = Number(git(root, ['rev-list', '--count', 'HEAD']).stdout.trim() || 0);
  const sources = files.filter((f) => SOURCE.test(f) && f.includes('/') && !/^(harness|\.claude|\.github)\//.test(f));
  const { monorepo, dirs } = packageDirs(root, rootJson, files);
  const packages = dirs.map((d) => describePackage(root, d, files, rootJson)).filter((p) => p.dir === '.' || p.hasSource);
  return {
    files,
    isNew: sources.length <= NEW_REPO_MAX_FILES && commits <= NEW_REPO_MAX_COMMITS,
    sourceCount: sources.length,
    commits,
    manager: detectManager(root, rootJson),
    monorepo,
    packages,
    rootPackage: rootJson ? describePackage(root, '.', files, rootJson) : null,
    mainBranch: detectMainBranch(root),
    ...detectLayout(root, { files, packages, monorepo }, (p) => readText(root, p)),
    workflows: files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)),
    hasClaudeMd: fs.existsSync(path.join(root, 'CLAUDE.md')),
  };
}
