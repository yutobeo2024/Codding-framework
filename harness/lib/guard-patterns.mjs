// Tệp canh gác: đổi chúng là có thể nới chính phép kiểm, nên người phải xem.
// package.json không nằm ở đây vì chỉ vài mục của nó mới tính: xem package-guard.mjs.
export const GUARD_PATTERNS = [
  'harness.json', 'harness/**', '.claude/**', '.github/**', '.husky/**', '.npmrc', '.gitattributes',
  'pnpm-workspace.yaml', '.pnpmfile.*', '.yarnrc.yml', 'patches/**', '.yarn/**','lefthook.{yml,yaml}',
  'tsconfig*.json', 'jsconfig*.json',
  'eslint.config.*', '.eslintrc*', '.eslintignore', 'biome.{json,jsonc}', '.prettierrc*', 'prettier.config.*', '.prettierignore',
  '.oxlintrc*', 'oxlint.config.*', '.oxfmtrc*', 'oxfmt.config.*',
  'vitest.config.*', 'vitest.workspace.*', 'jest.config.*', 'playwright.config.*', 'stryker.config.*', 'stryker.conf.*', '.stryker.*',
  'vite.config.*', 'webpack.config.*', 'rollup.config.*', 'tsup.config.*', 'next.config.*', 'babel.config.*', '.babelrc*', 'turbo.json', 'nx.json',
  '.gitleaks.toml', '.gitleaksignore', '.dependency-cruiser.*',
  'ra-mat.md', // lời của chủ dự án trước khi ra mắt
];
