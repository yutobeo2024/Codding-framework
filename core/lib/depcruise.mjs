// Phần chung của luật 8 và 9: tìm công cụ trong repo đích, quét, và hiểu đường dẫn tính năng.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG_FILE } from './config.mjs';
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

const MEANING = {
  featureRoots: 'nơi chứa các tính năng',
  browserRoots: 'code chỉ chạy trong trình duyệt',
  serverRoots: 'code chỉ chạy ở máy chủ',
};

/** harness.json trong chính thay đổi đang xét. Trên CI nó khác config, vì config lấy từ nhánh gốc. */
function configInChange(ctx) {
  try { return JSON.parse(ctx.read(CONFIG_FILE)); } catch { return null; }
}

/**
 * Thư mục khai trong config[field] mà không có tệp nguồn nào: gõ nhầm thì phép kiểm sẽ xanh giả, nên đỏ.
 * Chỉ ghi chú khi chính thay đổi này vừa dọn hết tệp ở đó, hoặc đã gỡ thư mục khỏi harness.json.
 * ctx không có (init đo hiện trạng) thì không có mốc để so.
 */
export function emptyRoots({ root, config, ctx }, field) {
  const findings = [];
  const notes = [];
  for (const dir of rootsOf(config, field).filter((r) => !sourcesOnDisk(root, [r]).size)) {
    const declared = ctx && configInChange(ctx);
    if (declared && !rootsOf(declared, field).includes(dir)) continue;
    if (ctx?.baseFiles().some((f) => isSource(f) && within(f, dir))) {
      notes.push({ file: dir, message: `thư mục "${dir}" vừa hết tệp, gỡ nó khỏi ${field} trong harness.json ngay trong lần này, nếu không lần sau sẽ đỏ` });
      continue;
    }
    findings.push({
      file: dir,
      message: `harness.json khai thư mục "${dir}" ở mục ${field} (${MEANING[field]}), nhưng ở đó không có tệp code nào nên không có gì để kiểm`,
      fix: `Gõ nhầm tên thư mục thì sửa lại mục ${field} trong harness.json cho đúng. Thư mục đã xóa thì gỡ nó khỏi mục đó.`,
    });
  }
  return { findings, notes };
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

/** Số bản của gói đã cài; package.json hỏng hay thiếu số bản thì null. */
function versionIn(dir) {
  try {
    const { version } = readJson(path.join(dir, 'package.json'));
    return typeof version === 'string' && /^\d+\.\d+/.test(version) ? version : null;
  } catch { return null; }
}

/** Bản TypeScript mà công cụ quét đọc được: dưới 7 thì bản nào cũng được, 7.1 trở lên cần dependency-cruiser từ 18.8. */
function canRead(typescript, cruiser) {
  const [major, minor] = typescript.split('.').map(Number);
  const [toolMajor, toolMinor] = cruiser.split('.').map(Number);
  return major < 7 || (major === 7 && minor >= 1 && (toolMajor > 18 || (toolMajor === 18 && toolMinor >= 8)));
}

/** Bản TypeScript đang cài mà chưa bản dependency-cruiser nào đọc được (7.0), hoặc null. Xét được cả khi chưa cài công cụ. */
export const hopelessTypeScript = (root, config) => installed(root, config, 'typescript').map(versionIn).find((v) => v && !canRead(v, '18.8.0')) ?? null;

/** Trả { tool } hoặc kết quả dừng sớm { status, reason }. */
export function findTool(root, config) {
  const tools = installed(root, config, 'dependency-cruiser');
  if (!tools.length) return { status: 'unchecked', reason: 'chưa cài dependency-cruiser trong repo' };
  const compilers = installed(root, config, 'typescript');
  const broken = [...tools, ...compilers].find((d) => !versionIn(d));
  if (broken) {
    return { status: 'unchecked', reason: `gói ${clean(path.relative(root, broken))} cài hỏng, không đọc được số bản. Xóa đúng thư mục gói đó rồi cài lại thư viện` };
  }
  const versions = compilers.map(versionIn);
  // Repo nhiều package có thể có vài bản công cụ: lấy bản đọc được mọi TypeScript trong repo.
  const tool = tools.find((t) => versions.every((v) => canRead(v, versionIn(t)))) ?? tools[0];
  const unread = versions.find((v) => !canRead(v, versionIn(tool)));
  if (unread) {
    return {
      status: 'unchecked',
      reason: `dependency-cruiser ${versionIn(tool)} không đọc được TypeScript ${unread}. TypeScript từ 7.1: cài dependency-cruiser@18 (từ 18.8). Bản khác: dùng TypeScript 6 (~6.0)`,
    };
  }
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

/** Tệp .d.ts chỉ khai kiểu, không dẫn tới code nào. */
const isTypeScript = (p) => /\.(?:[cm]?ts|tsx)$/.test(p) && !/\.d\.[cm]?ts$/.test(p);

/** Module này import một tệp TypeScript của repo, kể cả khi viết không đuôi nên công cụ không lần ra. */
function leadsToTypeScript(root, { source, dependencies }) {
  return dependencies.some(({ module, resolved, couldNotResolve }) => {
    if (!couldNotResolve) return isTypeScript(resolved) && !resolved.includes('node_modules/');
    if (!module.startsWith('.')) return false;
    const at = path.join(root, path.dirname(source), module);
    return ['', '.ts', '.tsx', '.mts', '/index.ts', '/index.tsx'].some((end) => isTypeScript(at + end) && fs.existsSync(at + end));
  });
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
  // Tệp đầu vào toàn .jsx vẫn có thể import .ts, và Vite chạy được .ts mà không cần gói typescript: đường đi bị đứt ở đó.
  const [compiler] = installed(root, config, 'typescript');
  if (!result.typescript && (compiler || files.some(isTypeScript) || result.scans.flat().some((m) => leadsToTypeScript(root, m)))) {
    return {
      status: 'unchecked',
      reason: compiler
        ? `dependency-cruiser ${manifest.version} không dùng được TypeScript ${versionIn(compiler)} đang có trong repo. Cài lại thư viện cho đủ (không dùng --omit=optional). Repo nhiều package thì cài typescript ở cùng package với dependency-cruiser. Công cụ cũ hơn 18.8 thì nâng lên dependency-cruiser@18`
        : 'repo có tệp TypeScript mà chưa cài gói typescript; cài TypeScript 6 (~6.0), hoặc từ 7.1 với dependency-cruiser@18',
    };
  }
  const readable = (p) => result.extensions.includes(path.posix.extname(p));
  return {
    groups: groups.map((g, i) => ({
      files: g.files,
      graph: new Map(result.scans[i].filter((m) => readable(m.source)).map((m) => [m.source, m.dependencies])),
    })),
  };
}

/** Import không lần ra được mà trông như trỏ vào chính repo. Gói npm thiếu thì phép kiểm kiểu đã báo. */
export const LOCAL_SPECIFIER = /^(?:\.{0,2}\/|[@~#]\/|[~#])/;
export const lostImport = (root, file, module) => ({ file, line: lineOf(root, file, module), message: `không lần ra "${module}" trỏ tới đâu nên chưa kiểm được import này` });

/** Dòng đầu tiên có ghi đúng tên module đang import. */
export function lineOf(root, file, specifier) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) return undefined;
  const i = fs.readFileSync(abs, 'utf8').split('\n').findIndex((l) => l.includes(`'${specifier}'`) || l.includes(`"${specifier}"`));
  return i < 0 ? undefined : i + 1;
}
