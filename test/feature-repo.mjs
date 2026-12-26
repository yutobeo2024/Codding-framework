// Dựng repo giả có hai tính năng cho test luật 8 và 9. Công cụ quét mượn node_modules thật của examples/typescript.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { commitAll, gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

export const EXAMPLE = fileURLToPath(new URL('../examples/typescript/', import.meta.url));
const MODULES = path.join(EXAMPLE, 'node_modules');
const MODULES_TS7 = fileURLToPath(new URL('./typescript-7/node_modules/', import.meta.url));

// Thiếu gói thì đỏ chứ không bỏ qua: bỏ qua là báo đạt cho phần chưa hề kiểm.
if (!fs.existsSync(path.join(MODULES, 'dependency-cruiser'))) {
  throw new Error('chưa cài gói: chạy "pnpm install" trong examples/typescript rồi chạy lại');
}

const TSCONFIG = {
  compilerOptions: {
    target: 'ES2023', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true,
    allowImportingTsExtensions: true, noEmit: true, verbatimModuleSyntax: true, paths: { '@/*': ['./src/*'] },
  },
  include: ['src'],
};

const BASE_FILES = {
  '.gitignore': 'node_modules\ndist\n',
  'tsconfig.json': TSCONFIG,
  'src/features/orders/index.ts': "export { orderRoutes } from './api/routes.ts';\n",
  'src/features/orders/api/routes.ts': "import { listOrders } from '../data/orders.ts';\nexport const orderRoutes = { listOrders };\n",
  'src/features/orders/data/orders.ts': "export type Order = { id: number };\nexport const listOrders = (): Order[] => [];\n",
  'src/features/orders/ui/index.ts': "export { OrderButton } from './OrderButton.tsx';\n",
  'src/features/orders/ui/OrderButton.tsx': 'export const OrderButton = () => <button>Đặt</button>;\n',
  'src/features/stock/index.ts': "export { stockRoutes } from './api/routes.ts';\n",
  'src/features/stock/api/routes.ts': 'export const stockRoutes = {};\n',
  'src/features/stock/ui/index.ts': "export { StockPage } from './StockPage.tsx';\n",
  'src/features/stock/ui/StockPage.tsx': 'export const StockPage = () => <p>Kho</p>;\n',
  'src/main.ts': "import { orderRoutes } from './features/orders/index.ts';\nexport const app = { orderRoutes };\n",
};

const link = (target, at) => fs.symlinkSync(target, at, 'junction');

/**
 * modules: 'all' mượn nguyên node_modules, 'ts7' mượn bộ có TypeScript 7 thật, 'none' để trống, hoặc
 * { typescript: '7.0.2' } để giả số bản TypeScript.
 * Thêm cruiser: '17.4.3' thì giả luôn số bản của công cụ quét; khi đó công cụ không chạy được, chỉ để thử chỗ xét số bản.
 */
export function featureRepo(files = {}, { config = {}, modules = 'all' } = {}) {
  const root = makeRepo({ ...BASE_FILES, ...files }, { featureRoots: ['src/features'], ...config });
  const at = path.join(root, 'node_modules');
  if (modules === 'all') link(MODULES, at);
  else if (modules === 'ts7') {
    if (!fs.existsSync(path.join(MODULES_TS7, 'typescript'))) throw new Error('chưa cài gói: chạy "npm ci" trong test/typescript-7 rồi chạy lại');
    link(MODULES_TS7, at);
  } else if (modules !== 'none') {
    fs.mkdirSync(path.join(at, 'typescript'), { recursive: true });
    if (modules.cruiser) write(at, { 'dependency-cruiser/package.json': { name: 'dependency-cruiser', version: modules.cruiser } });
    else link(path.join(MODULES, 'dependency-cruiser'), path.join(at, 'dependency-cruiser'));
    fs.writeFileSync(path.join(at, 'typescript/package.json'), JSON.stringify({ name: 'typescript', version: modules.typescript }));
  }
  return root;
}

/** Chép core/ thành harness/ của repo giả, như init làm, và mượn node_modules thật của mẫu. */
export function addHarness(root) {
  // Có filter thì Node chép bằng mã JavaScript; bản không filter ghi sai chỗ khi đường dẫn Windows có dấu.
  fs.cpSync(new URL('../core/', import.meta.url), path.join(root, 'harness'), { recursive: true, filter: () => true });
  link(MODULES, path.join(root, 'node_modules'));
}

/** Bản chép của app mẫu ở một repo riêng, đã commit trên main. */
export function exampleRepo() {
  const root = tmpDir('mau');
  const own = new Set(['node_modules', 'dist', '.data', path.join('bang-chung', 'ket-qua')]);
  fs.cpSync(EXAMPLE, root, { recursive: true, filter: (p) => !own.has(path.relative(EXAMPLE, p)) });
  addHarness(root);
  gitIn(root, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 'Nguoi Thu'], ['user.email', 'nguoi-thu@example.invalid'], ['core.autocrlf', 'false'], ['core.hooksPath', '.git/hooks']]) gitIn(root, 'config', k, v);
  commitAll(root, 'mẫu');
  return root;
}

export function configOf(root) {
  const { config, errors } = parseConfig(fs.readFileSync(path.join(root, 'harness.json'), 'utf8'));
  if (errors.length) throw new Error(errors.join('\n'));
  return config;
}

/** Chạy một luật đúng như lõi chạy nó. config: truyền vào khi giả CI, nơi harness.json lấy từ nhánh gốc. */
export async function runRule(rule, root, mode = 'full', config = configOf(root), staged = false) {
  const base = resolveBase(root, { mode, mainBranches: config.mainBranches });
  return { findings: [], notes: [], ...(await rule.run(buildContext({ root, mode, staged, ci: false, config, base }))) };
}
