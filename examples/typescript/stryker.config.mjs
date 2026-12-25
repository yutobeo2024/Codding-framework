// Làm sai từng chỗ trong code rồi chạy test, để biết test có bắt được không. `harness` giao dòng cần thử qua hai biến môi trường;
// chạy tay `pnpm exec stryker run` thì thử cả phần dữ liệu và API của mọi tính năng.
import process from 'node:process';

const lines = process.env.HARNESS_MUTATE?.split('\n').filter(Boolean);

export default {
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  coverageAnalysis: 'perTest',
  mutate: lines ?? ['src/features/*/{api,data}/**/*.ts', '!**/*.test.ts'],
  allowEmpty: true,
  reporters: ['clear-text', 'json'],
  jsonReporter: { fileName: process.env.HARNESS_MUTATION_OUT ?? '.stryker-tmp/ket-qua.json' },
  concurrency: 2,
  tempDirName: '.stryker-tmp',
  ignorePatterns: ['.harness-moc', 'harness', 'dist', 'bang-chung/ket-qua'],
};
