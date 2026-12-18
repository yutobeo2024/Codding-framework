import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // *.pg.test.ts có hai người cùng lúc, chỉ có nghĩa trên Postgres thật.
    exclude: process.env.DATABASE_URL_TEST ? configDefaults.exclude : [...configDefaults.exclude, '**/*.pg.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
