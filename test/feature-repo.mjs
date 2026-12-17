// Dựng repo giả có hai tính năng cho test luật 8 và 9. Công cụ quét mượn node_modules thật của examples/typescript.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildContext } from '../core/check.mjs';
import { parseConfig } from '../core/lib/config.mjs';
import { resolveBase } from '../core/lib/git.mjs';
import { makeRepo } from './helpers.mjs';

export const EXAMPLE = fileURLToPath(new URL('../examples/typescript/', import.meta.url));
const MODULES = path.join(EXAMPLE, 'node_modules');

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

/** modules: 'all' mượn nguyên node_modules, 'none' để trống, hoặc { typescript: '7.0.2' } để giả bản TypeScript. */
export function featureRepo(files = {}, { config = {}, modules = 'all' } = {}) {
  const root = makeRepo({ ...BASE_FILES, ...files }, { featureRoots: ['src/features'], ...config });
  const at = path.join(root, 'node_modules');
  if (modules === 'all') link(MODULES, at);
  else if (modules !== 'none') {
    fs.mkdirSync(path.join(at, 'typescript'), { recursive: true });
    link(path.join(MODULES, 'dependency-cruiser'), path.join(at, 'dependency-cruiser'));
    fs.writeFileSync(path.join(at, 'typescript/package.json'), JSON.stringify({ name: 'typescript', version: modules.typescript }));
  }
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
