// BẢN TẠM của nhánh b-guards, theo spec 2.2. Bản chính do phần luật (worker A) viết; gộp thì giữ bản đó.
// Tệp canh gác: đổi một trong các tệp này là đổi chính phép kiểm. Dùng với matchAny trong glob.mjs.
export const GUARD_PATTERNS = [
  'harness.json', 'harness/**', '.claude/**', '.github/**', '.husky/**', '.npmrc', '.gitattributes',
  'tsconfig*.json', 'eslint.config.*', '.eslintrc*', '.eslintignore', 'biome.json*', '.prettierrc*', '.prettierignore',
  'vitest.config.*', 'vitest.workspace.*', 'jest.config.*', 'playwright.config.*', 'vite.config.*', 'next.config.*',
  'tsup.config.*', 'pnpm-workspace.yaml', '.gitleaks.toml', '.gitleaksignore',
];
