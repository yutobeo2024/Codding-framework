// Test có hai người cùng lúc (khớp concurrentTests, mặc định *.pg.test.ts), chạy trên Postgres thật.
// PGlite chỉ có một kết nối nên che mất lỗi tranh nhau; vì vậy chỉ chạy ở --full, qua DATABASE_URL_TEST.
//
// Package tách hai lệnh như sau, ví dụ với Vitest:
//   test:     vitest run                                      (gồm cả *.pg.test.ts)
//   testFast: vitest run --exclude "**/*.pg.test.ts"          (không cần Postgres)
// Mục này chạy lệnh test, nên lệnh test không được loại *.pg.test.ts.
//
// Mỗi lệnh chạy trên một cơ sở dữ liệu trống vừa tạo rồi bỏ đi. Dùng thẳng cái trong DATABASE_URL_TEST thì nó giữ cấu trúc
// của lần trước: đổi nhánh hay tạo lại migration là đỏ oan vì "đã có cột này".
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { concurrentTestFiles, maskSecrets, packageDir, packageFile, packageOf, packageProblem, runPackageOnDatabase } from '../lib/packages.mjs';
import { leftoverMessage, loadPg, tempDatabases, urlProblem } from '../lib/pg-temp.mjs';

/** Chạy lệnh test của một package. Trả finding, hoặc null khi đạt. */
async function runTests({ root, pkg, url, note, timeoutMs }) {
  const pg = loadPg(path.join(root, packageDir(pkg))) ?? loadPg(root);
  const direct = urlProblem(url) ?? (pg ? null : 'repo không cài thư viện pg');
  if (direct) {
    note(`package "${pkg.path}" chạy thẳng trên cơ sở dữ liệu trong DATABASE_URL_TEST, có thể còn cấu trúc của lần trước, vì không tạo được bản tạm: ${direct}`);
    return runPackageOnDatabase(root, pkg, 'test', url, timeoutMs);
  }
  const databases = tempDatabases(pg, url, randomBytes(4).toString('hex'));
  try {
    let temp;
    try {
      const stale = await databases.leftovers();
      if (stale.length) note(leftoverMessage(stale.map((n) => `cơ sở dữ liệu ${n}`)));
      temp = await databases.create();
    } catch (e) {
      return {
        file: packageFile(pkg), message: `không tạo được cơ sở dữ liệu tạm nên chưa chạy test: ${maskSecrets([e.code, e.message].filter(Boolean).join(' '))}`,
        fix: 'Bật Postgres mà DATABASE_URL_TEST trỏ tới, và cho tài khoản trong đó quyền tạo cơ sở dữ liệu (CREATEDB).',
      };
    }
    const finding = await runPackageOnDatabase(root, pkg, 'test', temp, timeoutMs);
    return finding && { ...finding, fix: `${finding.fix} Lệnh này chạy trên cơ sở dữ liệu trống vừa tạo: test phải tự dựng cấu trúc bằng migration của repo.` };
  } finally {
    const left = await databases.drop();
    if (left.length) note(`không xóa được cơ sở dữ liệu tạm của chính lần này: ${left.join(', ')}`);
  }
}

export default {
  id: 'postgres-tests',
  title: 'Test đầy đủ, gồm ca tranh nhau trên Postgres',
  modes: ['fast', 'full'],
  /** timeoutMs chỉ để test; lõi luôn gọi với một tham số. */
  async run(ctx, { timeoutMs } = {}) {
    const { packages, profile } = ctx.config;
    if (!packages.length) return { status: 'not-applicable', reason: 'harness.json không khai package nào' };
    const files = concurrentTestFiles(ctx);
    if (!files.length) return { status: 'not-applicable', reason: 'repo không có test nào khớp concurrentTests' };
    if (ctx.mode === 'fast') return { status: 'deferred', reason: `${files.length} tệp test cần Postgres thật` };
    const url = process.env.DATABASE_URL_TEST;
    if (!url) {
      return { status: 'unchecked', reason: 'tranh nhau, chờ CI: chưa đặt DATABASE_URL_TEST' };
    }

    const findings = [];
    const notes = [];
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
        : await runTests({ root: ctx.root, pkg, url, timeoutMs, note: (message) => { notes.push({ file: packageFile(pkg), message }); } });
      if (finding) findings.push(finding);
    }
    return { status: findings.length ? 'fail' : 'ok', findings, notes };
  },
};
