// Test có hai người cùng lúc (khớp concurrentTests, mặc định *.pg.test.ts), chạy trên Postgres thật.
// PGlite chỉ có một kết nối nên che mất lỗi tranh nhau; vì vậy chỉ chạy ở --full, qua DATABASE_URL_TEST.
//
// Package tách hai lệnh như sau, ví dụ với Vitest:
//   test:     vitest run                                      (gồm cả *.pg.test.ts)
//   testFast: vitest run --exclude "**/*.pg.test.ts"          (không cần Postgres)
// Mục này chạy lệnh test, nên lệnh test không được loại *.pg.test.ts.
import { concurrentTestFiles, packageFile, packageOf, packageProblem, runPackageCommand } from '../lib/packages.mjs';

export default {
  id: 'postgres-tests',
  title: 'Test đầy đủ, gồm ca tranh nhau trên Postgres',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { packages, profile } = ctx.config;
    if (!packages.length) return { status: 'not-applicable', reason: 'harness.json không khai package nào' };
    const files = concurrentTestFiles(ctx);
    if (!files.length) return { status: 'not-applicable', reason: 'repo không có test nào khớp concurrentTests' };
    if (ctx.mode === 'fast') return { status: 'deferred', reason: `${files.length} tệp test cần Postgres thật` };
    if (!process.env.DATABASE_URL_TEST) {
      return { status: 'unchecked', reason: 'tranh nhau, chờ CI: chưa đặt DATABASE_URL_TEST' };
    }

    const findings = [];
    const owners = new Set();
    for (const file of files) {
      const pkg = packageOf(file, packages);
      if (pkg) owners.add(pkg);
      else findings.push({ file, message: 'test Postgres không thuộc package nào nên không chạy được', fix: 'Dời tệp vào một package đã khai trong harness.json.' });
    }
    for (const pkg of owners) {
      const problem = packageProblem(ctx.root, pkg, profile) ?? (pkg.test ? null : 'không khai lệnh test');
      const finding = problem
        ? { file: packageFile(pkg), message: `package "${pkg.path}": ${problem}`, fix: 'Sửa mục packages trong harness.json.' }
        : runPackageCommand(ctx.root, pkg, 'test');
      if (finding) findings.push(finding);
    }
    return { status: findings.length ? 'fail' : 'ok', findings };
  },
};
