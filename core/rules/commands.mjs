// Chạy kiểu, lint, định dạng, test, build do repo khai trong harness.json.
// fast: types, lint, testFast của package có tệp đổi. full: mọi lệnh của mọi package.
//
// Package có test Postgres (khớp concurrentTests) thì ở --full mục này chạy testFast, còn lệnh test đầy đủ
// chạy ở mục postgres-tests. Chạy test ở đây thì máy không có Postgres sẽ đỏ oan thay vì "CHƯA KIỂM".
import { concurrentTestFiles, packageDir, packageFile, packageOf, packageProblem, runPackageCommand } from '../lib/packages.mjs';

const FAST = ['types', 'lint', 'testFast'];
const FULL = ['types', 'lint', 'format', 'test', 'build'];
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const OUTSIDE_PACKAGES = /^(harness|\.github|\.claude)\//;

/** Tệp nguồn mới, hoặc vừa dời ra khỏi package, mà không package nào nhận: nếu không đỏ thì nó không được kiểm. */
function orphanSources({ changes, config: { packages, evidence } }) {
  // Kịch bản bằng chứng do phép kiểm evidence chạy. Mã dời từ package sang đó thì vẫn là thoát kiểm.
  const isScript = (c) => c.status === 'A' && evidence && c.path.startsWith(`${evidence.dir}/`);
  return changes
    .filter((c) => !isScript(c) && (c.status === 'A' || (c.status === 'R' && packageOf(c.oldPath, packages))))
    .map((c) => c.path)
    .filter((p) => SOURCE.test(p) && p.includes('/') && !OUTSIDE_PACKAGES.test(p) && !packageOf(p, packages))
    .map((file) => ({
      file,
      message: 'tệp nguồn mới không thuộc package nào trong harness.json nên không được kiểm',
      fix: 'Đặt tệp vào một package có sẵn. Package mới thì khai vào harness.json bằng một PR nhỏ trước, gộp xong mới thêm code.',
    }));
}

export default {
  id: 'commands',
  title: 'Kiểu, lint, test, build',
  modes: ['fast', 'full'],
  async run(ctx) {
    const { root, mode, config, changes } = ctx;
    const { packages, profile } = config;
    if (profile === 'none' && !packages.length) {
      return { status: 'not-applicable', reason: 'harness.json không khai package nào' };
    }
    const findings = orphanSources(ctx);
    const touched = new Set(changes.flatMap((c) => [c.path, c.oldPath]).filter(Boolean).map((p) => packageOf(p, packages)));
    const withPostgres = new Set(mode === 'full' ? concurrentTestFiles(ctx).map((f) => packageOf(f, packages)) : []);
    const remarks = [];

    for (const pkg of packages) {
      const problem = packageProblem(root, pkg, profile);
      if (problem) {
        findings.push({ file: packageFile(pkg), message: `package "${pkg.path}": ${problem}`, fix: 'Sửa path trong harness.json. Muốn bỏ package thì gỡ khỏi harness.json bằng một PR trước, rồi mới xóa thư mục.' });
        continue;
      }
      if (mode === 'fast' && !touched.has(pkg)) continue;
      const names = (mode === 'fast' ? FAST : FULL).map((n) => (n === 'test' && withPostgres.has(pkg) && pkg.testFast ? 'testFast' : n));
      if (names.includes('testFast') && mode === 'full') remarks.push(`${packageDir(pkg)}: test đầy đủ chạy ở mục postgres-tests`);
      const absent = names.filter((n) => !pkg[n] && n !== 'format');
      if (absent.length) remarks.push(`${packageDir(pkg)}: không khai ${absent.join(', ')}`);
      findings.push(...names.filter((n) => pkg[n]).map((n) => runPackageCommand(root, pkg, n)).filter(Boolean));
    }
    if (mode === 'fast') remarks.push(packages.some((p) => touched.has(p)) ? 'bản nhanh: chưa build' : 'không package nào có tệp đổi');
    return { status: findings.length ? 'fail' : 'ok', reason: remarks.join('; ') || undefined, findings };
  },
};
