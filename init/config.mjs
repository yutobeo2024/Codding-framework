// Từ sự thật về repo dựng ra harness.json. Chỉ dùng lệnh có sẵn hoặc công cụ repo đã cài;
// thiếu thì trả vào missing kèm đề xuất, không bịa lệnh.
import { isDeepStrictEqual } from 'node:util';
import { DEFAULTS,DEFAULT_MAX_LINES } from '../core/lib/config.mjs';

export const VERSION = '1.0.0';

const RUN = { npm: 'npm run', pnpm: 'pnpm run', yarn: 'yarn run', bun: 'bun run' };
export const EXEC = { npm: 'npx --no-install', pnpm: 'pnpm exec', yarn: 'yarn run', bun: 'bun run' };
const PG_EXCLUDE = '--exclude "**/*.pg.test.ts"';

const CANDIDATES = {
  types: ['types', 'typecheck', 'type-check', 'check-types', 'check:types', 'tsc'],
  lint: ['lint:check', 'lint:ci', 'lint'],
  format: ['format:check', 'check:format', 'format-check', 'prettier:check', 'format', 'fmt'],
  test: ['test:run', 'test:ci', 'test'],
  testFast: ['testFast', 'test:fast', 'test:unit'],
  build: ['build'],
};

// Script có thật nhưng không dùng để kiểm được: tự sửa tệp, chạy mãi không dừng, hoặc chỉ là chỗ giữ của npm.
const CHECKS_ONLY = /--check\b|--list-different\b|\s-[cl]\b/;
function unusable(kind, script) {
  if (/no test specified/.test(script)) return 'chỉ là chỗ giữ sẵn của npm';
  if (/--(fix|write)\b/.test(script)) return 'tự sửa tệp';
  if (/--watch(All)?\b(?!=false)/.test(script)) return 'chạy mãi không dừng';
  return null;
}

function scriptFor(kind, pkg) {
  const rejected = [];
  for (const name of CANDIDATES[kind]) {
    const script = pkg.scripts[name];
    if (!script) continue;
    const why = unusable(kind, script) ?? (/^(format|fmt)$/.test(name) && !CHECKS_ONLY.test(script) ? 'không phải chế độ chỉ kiểm' : null);
    if (!why) return { name, rejected };
    rejected.push(`"${name}" ${why}`);
  }
  return { name: null, rejected };
}

const PROPOSAL = {
  types: (p) => (p.references ? '"types": "tsc -b"' : '"types": "tsc --noEmit"'),
  lint: () => '"lint": "eslint ." (cần cài và cấu hình eslint)',
  test: () => '"test": "vitest run" (cần cài vitest và có ít nhất một test)',
  testFast: () => '"testFast": lệnh test nhưng bỏ các tệp *.pg.test.ts',
  build: () => '"build": lệnh dựng bản chạy thật, ví dụ "vite build"; package không cần dựng thì dùng "tsc --noEmit"',
};

/** Trả { entry, missing, notes } cho một package. derive: được dựng lệnh từ công cụ repo đã cài khi thiếu script. */
export function packageEntry(pkg, manager, { derive = true } = {}) {
  const entry = { path: pkg.dir };
  if (pkg.tsconfig) entry.tsconfig = pkg.tsconfig;
  const missing = [];
  const notes = pkg.tsconfigNote ? [`${pkg.dir}: ${pkg.tsconfigNote}`] : [];
  const derived = {
    types: () => derive && pkg.deps.typescript && pkg.tsconfig && !pkg.references && `${EXEC[manager]} tsc --noEmit -p ${pkg.tsconfig}`,
    lint: () => derive && pkg.deps.eslint && pkg.eslintConfig && `${EXEC[manager]} eslint .`,
    testFast: () => (pkg.hasPostgresTests ? pkg.deps.vitest && `${EXEC[manager]} vitest run ${PG_EXCLUDE}` : entry.test),
  };
  for (const kind of Object.keys(CANDIDATES)) {
    const { name, rejected } = scriptFor(kind, pkg);
    const command = name ? `${RUN[manager]} ${name}` : derived[kind]?.();
    if (command) entry[kind] = command;
    else if (kind === 'testFast' && !entry.test) { /* đã báo thiếu test */ } else if (kind !== 'format') {
      missing.push({ dir: pkg.dir, kind, rejected, proposal: PROPOSAL[kind](pkg) });
    }
    if (kind === 'format' && !command && rejected.length) notes.push(`${pkg.dir}: không khai lệnh format vì ${rejected.join(', ')}; muốn kiểm định dạng thì thêm script "format:check"`);
  }
  return { entry, missing, notes };
}

/** Trả { config, missing, notes }. missing khác rỗng thì config chưa hợp lệ, không được ghi. */
export function buildConfig(facts, { exampleFeature = null, evidence = null, heavy = null } = {}) {
  const manager = facts.manager.name;
  const typescript = [...facts.packages, facts.rootPackage].some((p) => p && (p.hasTsconfig || p.deps.typescript));
  const result = (entries, notes = []) => ({
    missing: entries.flatMap((e) => e.missing),
    notes: [...notes, ...entries.flatMap((e) => e.notes)],
    config: {
      version: VERSION,
      profile: typescript ? 'typescript' : 'none',
      packages: entries.map((e) => e.entry),
      mainBranches: [facts.mainBranch.name],
      protectedTests: DEFAULTS.protectedTests,
      concurrentTests: DEFAULTS.concurrentTests,
      migrations: facts.migrations,
      featureRoots: facts.featureRoots,
      browserRoots: facts.browserRoots,
      serverRoots: facts.serverRoots,
      exampleFeature,
      evidence,
      heavy,
      maxLines: DEFAULT_MAX_LINES,
      exceptions: [],
    },
  });
  const entries = facts.packages.map((p) => packageEntry(p, manager));
  if (!typescript) {
    // Không có TypeScript: khai lệnh nào có lệnh đó, phần còn lại check sẽ in "không khai".
    const usable = entries.filter((e) => e.entry.test || e.entry.lint || e.entry.build).map((e) => ({ ...e, missing: [] }));
    return result(usable, ['repo không có TypeScript nên profile là "none": chỉ chạy những lệnh có sẵn']);
  }
  if (!entries.length && facts.rootPackage) return result([packageEntry(facts.rootPackage, manager)]);
  if (facts.monorepo && entries.some((e) => e.missing.length) && facts.rootPackage) {
    const whole = packageEntry(facts.rootPackage, manager, { derive: false });
    if (!whole.missing.length) {
      return result([whole], ['có package con thiếu lệnh, nhưng gốc repo có đủ lệnh chạy cho tất cả, nên khai một package ở gốc']);
    }
  }
  return result(entries);
}

/** Những trường init nhận ra khác với harness.json đang có. Chỉ để báo, không tự sửa. */
export function configDifferences(current, detected) {
  return ['version', 'profile', 'packages', 'mainBranches', 'migrations', 'featureRoots', 'browserRoots', 'serverRoots']
    .filter((k) => !isDeepStrictEqual(current[k] ?? DEFAULTS[k], detected[k]))
    .map((k) => `harness.json giữ nguyên; ${k} đang là ${JSON.stringify(current[k])}, init nhận ra ${JSON.stringify(detected[k])}`);
}
