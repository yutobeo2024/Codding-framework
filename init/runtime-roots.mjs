// Nhận thư mục chỉ chạy trong trình duyệt và chỉ chạy ở máy chủ. Tên gọi chưa đủ: src/api có thể chỉ là chỗ
// gọi fetch, src/client có thể là bộ gọi HTTP của máy chủ. Phải có dấu hiệu trong code và không có dấu hiệu ngược lại.
import { builtinModules } from 'node:module';
import path from 'node:path';

const SOURCE = /\.([cm]?[jt]sx?|vue|svelte)$/;
const NOT_APP = /\.(test|spec|stories)\.|\.config\.[cm]?[jt]s$|\.d\.ts$/;
const KINDS = { browser: ['web', 'client', 'frontend'], server: ['server', 'api', 'backend'] };
const FIELD = { browser: 'browserRoots', server: 'serverRoots' };
const BOTH_SIDES = ['next', 'nuxt', 'astro', '@remix-run/react', '@react-router/node', '@sveltejs/kit', '@tanstack/react-start'];

const BROWSER_MODULE = /^(react-dom(\/client)?|vue|svelte|preact|solid-js\/web)$/;
const SERVER_MODULE = /^(node:.+|hono(\/(?!client\b).+)?|@hono\/node-server.*|express|fastify|koa|@nestjs\/.+|pg|postgres|mysql2.*|better-sqlite3|mongoose|drizzle-orm.*|@prisma\/client|@electric-sql\/pglite.*)$/;
const IMPORT = /\b(?:import|export)\s+(type\s+)?(?:[\w*{}\s,$]+?\sfrom\s*)?['"]([^'"]+)['"]|\b(?:require|import)\(\s*['"]([^'"]+)['"]/g;

const importsOf = (text) => [...text.matchAll(IMPORT)].filter((m) => !m[1]).map((m) => m[2] ?? m[3]);
const isServerModule = (m) => SERVER_MODULE.test(m) || builtinModules.includes(m);

/** Dấu hiệu đầu tiên của từng phía trong một thư mục: { browser, server }, mỗi cái là lời mô tả hoặc undefined. */
function evidence(files, read) {
  const found = {};
  for (const f of files) {
    const imports = importsOf(read(f) ?? '');
    const server = imports.find(isServerModule);
    const browser = imports.find((m) => BROWSER_MODULE.test(m));
    if (server) found.server ??= `${f} dùng ${server}`;
    if (browser) found.browser ??= `${f} dùng ${browser}`;
  }
  return found;
}

/**
 * packages: [{ dir, deps }]. Xét <package>/src/<tên>, và cả package nếu chính nó mang tên đó trong monorepo.
 * Trả { browserRoots, serverRoots, rootNotes }.
 */
export function detectRuntimeRoots({ files, packages, monorepo, read }) {
  const result = { browserRoots: [], serverRoots: [], rootNotes: [] };
  const under = (dir) => files.filter((f) => f.startsWith(`${dir}/`) && SOURCE.test(f) && !NOT_APP.test(f));
  const seen = [];
  const consider = (dir, kind, deps) => {
    const own = under(dir);
    if (!own.length || seen.some((d) => dir.startsWith(`${d}/`))) return;
    const other = kind === 'browser' ? 'server' : 'browser';
    const found = evidence(own, read);
    const both = kind === 'browser' && BOTH_SIDES.find((d) => deps[d]);
    const why = both ? `dùng ${both}, chạy cả hai nơi` : found[other] ? `có mã của phía kia: ${found[other]}` : !found[kind] ? 'không thấy dấu hiệu rõ trong code' : null;
    if (why) result.rootNotes.push(`${dir}: ${why} nên để trống ${FIELD[kind]}. Nếu đúng là chỉ chạy ${kind === 'browser' ? 'trong trình duyệt' : 'ở máy chủ'} thì tự điền vào harness.json.`);
    else {
      result[FIELD[kind]].push(dir);
      seen.push(dir);
    }
  };
  for (const [kind, names] of Object.entries(KINDS)) {
    for (const { dir, deps } of packages) {
      // Có src/ thì chỉ lấy src/: tệp cấu hình của công cụ ở gốc package chạy bằng Node.
      if (monorepo && names.includes(path.posix.basename(dir))) consider(under(`${dir}/src`).length ? `${dir}/src` : dir, kind, deps);
      for (const name of names) consider(path.posix.join(dir, 'src', name), kind, deps);
    }
  }
  return result;
}
