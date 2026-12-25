// Kho bộ khung giả và repo đích giả cho test của init.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPECTED_RULES } from '../core/rules/expected.mjs';
import { gitIn, tmpDir, write } from './helpers.mjs';

const CORE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'core');

export const KIT_SETTINGS = {
  permissions: { deny: ['Bash(git push --force*)', 'Read(./.env)'], ask: ['Bash(rm -rf *)'] },
  hooks: {
    PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/harness/hooks/guard.mjs"', onFailure: 'block' }] }],
  },
};

const GIT_HOOK = `import fs from 'node:fs';
import path from 'node:path';
const MARK = '# sdlc-harness';
const LINE = MARK + '\\nnode harness/check.mjs --fast\\n';
const fileOf = (root) => [path.join(root, '.husky', 'pre-commit'), path.join(root, '.git', 'hooks', 'pre-commit')].find((f) => fs.existsSync(path.dirname(f)));
export function gitHookOperations(root) {
  const file = fileOf(root);
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (old?.includes(MARK)) return [];
  return [{ path: file, action: old === null ? 'create' : 'update', content: (old ?? '#!/bin/sh\\n') + LINE, executable: true }];
}
export function gitHookRemoval(root) {
  const file = fileOf(root);
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!old.includes(MARK)) return [];
  const rest = old.replace(LINE, '');
  return [rest.trim() === '#!/bin/sh' ? { path: file, action: 'delete' } : { path: file, action: 'update', content: rest, executable: true }];
}
`;

const SAMPLE = {
  'src/features/ghi-chu/index.ts': 'export const ghiChu = 1;\n',
  'src/features/ghi-chu/ui/index.ts': 'export const NutGhiChu = 1;\n',
  'src/features/ghi-chu/ghi-chu.test.ts': 'mẫu\n',
  'src/server/app.ts': "import { Hono } from 'hono';\nexport const app = new Hono();\n",
  'vitest.config.ts': 'export default {};\n',
};

export const EVIDENCE_SAMPLE = {
  'index.html': '<div id="root"></div>\n',
  'bang-chung/ghi-chu/vi-du.md': '# Ghi chú\n',
};

/** Cần gói pg, nên chỉ repo đích nào khai pg mới được chép. */
export const HEAVY_SAMPLE = {
  'drizzle/0000_a.sql': 'create table a (id int);\n',
  'drizzle/meta/_journal.json': '{"entries":[]}\n',
  'quyen/bang.md': '# Ai thấy gì\n',
  'quyen/dung.ts': 'export default {};\n',
  'stryker.config.mjs': 'export default {};\n',
};
export const HEAVY_CONFIG = {
  paths: ['src/server/app.ts'],
  permissions: { table: 'quyen/bang.md', setup: 'quyen/dung.ts', command: 'node' },
  mutation: { command: 'stryker run', errorClasses: ['LoiApp'] },
  migrate: { apply: 'node nang-cap.ts', seed: 'node du-lieu.ts', pgTest: 'vitest run pg.test', released: 'v*' },
};

/** Kho bộ khung giả.Phần của worker khác là bản giả; lõi thật chép nguyên khi realCore. */
export function fakeKit({ violations = '[]', omit = [], realCore = false } = {}) {
  const kit = tmpDir('bo-khung');
  // Không dùng fs.cpSync: trên Windows nó im lặng không chép khi đường dẫn có dấu tiếng Việt (đo ở Node 25.3).
  const core = realCore ? fs.readdirSync(CORE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)) : [];
  const files = {
    ...Object.fromEntries(core.map((f) => [`core/${path.relative(CORE, f).replaceAll('\\', '/')}`, fs.readFileSync(f, 'utf8')])),
    'core/rules/expected.mjs': fs.readFileSync(path.join(CORE, 'rules', 'expected.mjs'), 'utf8'),
    ...Object.fromEntries(EXPECTED_RULES.map((id) => [`core/rules/${id}.mjs`, `export default { id: '${id}', title: '${id}', modes: ['fast', 'full'], async run() { return { status: 'ok' }; } };\n`])),
    ...(realCore ? {} : { 'core/check.mjs': '// check giả\n', 'core/lib/run.mjs': '// run giả\n' }),
    'core/rules/boundaries.mjs': `export async function collectViolations({ config }) { if (![config.featureRoots, config.browserRoots, config.serverRoots].some((r) => r.length)) throw new Error('không được gọi'); return ${violations}; }
export default { id: 'boundaries', title: 'boundaries', modes: ['fast', 'full'], async run() { return { status: 'ok' }; } };\n`,
    'templates/settings.json': KIT_SETTINGS,
    'templates/workflows/harness-check.yml': 'on:\n  push:\n    branches: [main]\n',
    'templates/workflows/harness-guard.yml': 'on: pull_request_target\n',
    'init/git-hook.mjs': GIT_HOOK,
    'examples/typescript/manifest.json': {
      requires: ['hono', 'react'], devDependencies: ['dependency-cruiser'], files: Object.keys(SAMPLE), feature: 'src/features/ghi-chu',
      evidence: { requires: ['vite'], devDependencies: { '@playwright/test': '^1.66.0' }, files: Object.keys(EVIDENCE_SAMPLE), example: 'bang-chung/ghi-chu', command: 'playwright test', screens: ['may-tinh', 'dien-thoai'] },
      heavy: { requires: ['pg'], devDependencies: { '@stryker-mutator/core': '10.1.1' }, files: Object.keys(HEAVY_SAMPLE), config: HEAVY_CONFIG },
    },
    ...Object.fromEntries(Object.entries({ ...SAMPLE, ...EVIDENCE_SAMPLE, ...HEAVY_SAMPLE }).map(([p, c]) => [`examples/typescript/${p}`, c])),
  };
  for (const p of omit) delete files[p];
  write(kit, files);
  return kit;
}

export const SCRIPTS = { types: 'tsc --noEmit', lint: 'eslint .', test: 'vitest run', build: 'vite build' };
export const packageJson = (extra = {}) => ({ name: 'app', scripts: SCRIPTS, devDependencies: { typescript: '^6.0.0' }, ...extra });

/** Repo đích giả ở nhánh main, có một commit nếu commit = true. */
export function target(files, { commit = true } = {}) {
  const root = tmpDir('dich');
  gitIn(root, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'Nguoi Thu'], ['user.email', 'nguoi-thu@example.invalid'], ['core.autocrlf', 'false'], ['core.hooksPath', path.join(root, '.git', 'hooks')]]) gitIn(root, 'config', k, v);
  write(root, files);
  if (commit) {
    gitIn(root, 'add', '-A');
    gitIn(root, 'commit', '-q', '--allow-empty', '-m', 'khởi tạo');
  }
  return root;
}

/** Mọi tệp và nội dung trong repo đích, gồm cả git hook, trừ phần còn lại của .git. */
export function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const p = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) { if (p !== '.git') walk(p); } else out[p] = fs.readFileSync(path.join(root, p), 'utf8');
    }
  };
  walk('');
  const hook = path.join(root, '.git', 'hooks', 'pre-commit');
  if (fs.existsSync(hook)) out['.git/hooks/pre-commit'] = fs.readFileSync(hook, 'utf8');
  return out;
}
