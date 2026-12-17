// Phần chung của luật 8 và 9: tìm công cụ trong repo đích, quét, và hiểu đường dẫn tính năng.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runFile } from './run.mjs';

const CHILD = fileURLToPath(new URL('./depcruise-child.mjs', import.meta.url));
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx|vue|svelte)$/;
const GLOB_CHARS = /[*?[\]{}()!+@]/;

export const isSource = (p) => SOURCE.test(p);
const clean = (p) => path.posix.normalize(p.replaceAll('\\', '/')).replace(/\/$/, '');
const within = (p, dir) => dir === '.' || p.startsWith(`${dir}/`);
const longestFirst = (a, b) => b.length - a.length;

/** Các thư mục khai ở config[field], đã chuẩn hóa, đường dẫn dài đứng trước. */
export const rootsOf = (config, field) => (config?.[field] ?? []).map(clean).sort(longestFirst);
export const featureRoots = (config) => rootsOf(config, 'featureRoots');

/** Trả { feature, inner } của một tệp nằm trong tính năng, ví dụ { feature: 'src/features/a', inner: 'ui/b.ts' }. */
export function locate(file, roots) {
  const root = roots.find((r) => within(file, r));
  if (root === undefined) return null;
  const rest = root === '.' ? file : file.slice(root.length + 1);
  const cut = rest.indexOf('/');
  if (cut < 0) return null; // tệp nằm ngay ở thư mục gốc, không thuộc tính năng nào
  return { feature: root === '.' ? rest.slice(0, cut) : `${root}/${rest.slice(0, cut)}`, inner: rest.slice(cut + 1) };
}

/** Mọi tệp nguồn đang có ngoài đĩa trong các thư mục tính năng. */
export function sourcesOnDisk(root, roots) {
  const found = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const p = path.posix.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (isSource(p)) found.add(p);
    }
  };
  for (const r of roots) if (fs.existsSync(path.join(root, r))) walk(r);
  return found;
}

/** Thư mục khai trong config[field] mà không có tệp nguồn nào: gõ nhầm thì phép kiểm sẽ xanh giả. */
export function emptyRoots(root, config, field) {
  return rootsOf(config, field).filter((r) => !sourcesOnDisk(root, [r]).size).map((r) => ({
    file: r,
    message: `${field} trỏ tới thư mục không có tệp nguồn nào`,
    fix: 'Sửa lại đường dẫn trong harness.json. Muốn xóa hay đổi tên thư mục thì sửa harness.json bằng một PR trước.',
  }));
}

/**
 * Trả hàm: đường dẫn -> 'browser' (chỉ chạy ở trình duyệt), 'server' (chỉ chạy ở máy chủ) hoặc null (dùng chung).
 * Trong tính năng thì ui/, api/, data/ và cửa máy chủ quyết định; còn lại theo thư mục khai hẹp nhất.
 */
export function zoneOf(config) {
  const features = featureRoots(config);
  const areas = [
    ...rootsOf(config, 'serverRoots').map((dir) => ({ dir, zone: 'server' })),
    ...rootsOf(config, 'browserRoots').map((dir) => ({ dir, zone: 'browser' })),
  ].sort((a, b) => longestFirst(a.dir, b.dir));
  return (file) => {
    const inner = locate(file, features)?.inner ?? '';
    if (inner.startsWith('ui/')) return 'browser';
    if (inner === 'index.ts' || /^(?:api|data)\//.test(inner)) return 'server';
    return areas.find((a) => within(file, a.dir))?.zone ?? null;
  };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function installed(root, config, name) {
  const dirs = [root, ...(config.packages ?? []).map((p) => path.join(root, p.path))];
  return [...new Set(dirs)].map((d) => path.join(d, 'node_modules', name)).filter((d) => fs.existsSync(path.join(d, 'package.json')));
}

const TS7 = 'repo dùng TypeScript 7, công cụ quét chưa đọc chắc được; dùng TypeScript 6 (~6.0) để kiểm ranh giới';

/** Trả { tool } hoặc kết quả dừng sớm { status, reason }. */
export function findTool(root, config) {
  const [tool] = installed(root, config, 'dependency-cruiser');
  if (!tool) return { status: 'unchecked', reason: 'chưa cài dependency-cruiser trong repo' };
  const majors = installed(root, config, 'typescript').map((d) => Number.parseInt(readJson(path.join(d, 'package.json')).version, 10));
  if (majors.some((m) => m >= 7)) return { status: 'unchecked', reason: TS7 };
  return { tool };
}

function tsConfigOf(root, pkg) {
  const file = path.join(root, pkg?.path ?? '.', pkg?.tsconfig ?? 'tsconfig.json');
  if (fs.existsSync(file)) return file;
  if (pkg?.tsconfig) throw new Error(`không có tệp tsconfig ${clean(path.posix.join(pkg.path, pkg.tsconfig))} đã khai trong harness.json`);
  return null;
}

/** Tên tệp như [id].tsx bị công cụ hiểu là mẫu, nên đưa vào thư mục cha gần nhất có tên thường. */
function toEntry(file) {
  let p = file;
  while (GLOB_CHARS.test(p)) p = path.posix.dirname(p);
  return p;
}

/** Nhóm theo tsconfig của package chứa tệp, vì mỗi package có bí danh và cách biên dịch riêng. */
function groupByTsConfig(root, config, files) {
  const packages = (config.packages ?? []).map((p) => ({ ...p, path: clean(p.path) })).sort((a, b) => longestFirst(a.path, b.path));
  const groups = new Map();
  for (const f of files) {
    const tsConfig = tsConfigOf(root, packages.find((p) => within(f, p.path)));
    if (!groups.has(tsConfig)) groups.set(tsConfig, []);
    groups.get(tsConfig).push(f);
  }
  return [...groups].map(([tsConfig, list]) => ({ tsConfig, files: list }));
}

/**
 * Quét files. typeImports: có tính "import type" hay không (luật 8 có, luật 9 không).
 * Trả { groups: [{ files, graph }] }, graph là Map(tệp -> dependencies), hoặc { status, reason } khi công cụ
 * không đọc được TypeScript. Tệp có đuôi công cụ không đọc được thì không có mặt trong graph.
 */
export function scan({ root, config, tool, files, typeImports }) {
  const manifest = readJson(path.join(tool, 'package.json'));
  const entryUrl = (key) => {
    const target = manifest.exports?.[key];
    const file = typeof target === 'string' ? target : target?.import;
    if (!file) throw new Error(`dependency-cruiser ${manifest.version} không có lối vào "${key}", cần bản 17 trở lên`);
    return pathToFileURL(path.join(tool, file)).href;
  };
  const groups = groupByTsConfig(root, config, files);
  const options = {
    tsPreCompilationDeps: typeImports,
    doNotFollow: { path: '(^|/)node_modules/' },
    exclude: { path: '(^|/)node_modules/' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['browser', 'import', 'module', 'default', 'types', 'require'] },
  };
  const r = runFile(process.execPath, [CHILD], {
    cwd: fs.realpathSync.native(root),
    input: JSON.stringify({
      tool: entryUrl('.'),
      tsConfigReader: entryUrl('./config-utl/extract-ts-config'),
      scans: groups.map((g) => ({ entries: [...new Set(g.files.map(toEntry))], tsConfig: g.tsConfig, options })),
    }),
  });
  if (r.code !== 0) throw new Error(`dependency-cruiser lỗi: ${(r.stderr || r.error?.message || '').trim().slice(0, 800)}`);
  const result = JSON.parse(r.stdout);
  if (!result.typescript && files.some((f) => /\.([cm]?ts|tsx)$/.test(f))) {
    return { status: 'unchecked', reason: 'dependency-cruiser không tìm thấy bản TypeScript nó đọc được; cài TypeScript 6 (~6.0)' };
  }
  const readable = (p) => result.extensions.includes(path.posix.extname(p));
  return {
    groups: groups.map((g, i) => ({
      files: g.files,
      graph: new Map(result.scans[i].filter((m) => readable(m.source)).map((m) => [m.source, m.dependencies])),
    })),
  };
}

/** Dòng đầu tiên có ghi đúng tên module đang import. */
export function lineOf(root, file, specifier) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) return undefined;
  const i = fs.readFileSync(abs, 'utf8').split('\n').findIndex((l) => l.includes(`'${specifier}'`) || l.includes(`"${specifier}"`));
  return i < 0 ? undefined : i + 1;
}
