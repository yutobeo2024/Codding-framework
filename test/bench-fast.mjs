// Đo thời gian check --fast với năm luật dựa trên git: repo giả khoảng 300 tệp, 15 tệp đổi.
// Chạy tay: node test/bench-fast.mjs. Không nằm trong npm test vì số đo tùy máy.
import { runCheck } from '../core/check.mjs';
import { gitIn, makeRepo, tmpDir, write } from './helpers.mjs';

const RULES = ['guard-files', 'no-suppressions', 'tests-kept', 'migrations', 'max-lines'];
const repeat = (n, make) => `${Array.from({ length: n }, (_, i) => make(i)).join('\n')}\n`;
const source = (k) => repeat(150, (i) => `export function f${k}_${i}(a: number) { return a + ${i}; } // dòng ${i}`);
const tests = (k) => repeat(20, (i) => `it('t${k}_${i}', () => {\n  expect(f(${i})).toBe(${i});\n});`);
const at = (k, ext) => `src/m${k % 12}/f${k}${ext}`;
const files = (n, ext, make) => Object.fromEntries(Array.from({ length: n }, (_, k) => [at(k, ext), make(k)]));

const root = makeRepo({ 'package.json': { scripts: { test: 'vitest run' } }, ...files(220, '.ts', source), ...files(78, '.test.ts', tests) });
gitIn(root, 'switch', '-q', '-c', 'feat/x');
gitIn(root, 'mv', at(20, '.ts'), 'src/doi-ten.ts');
write(root, {
  ...files(9, '.ts', (k) => `${source(k)}// thêm\n`),
  ...files(4, '.test.ts', (k) => `${tests(k)}it('mới', () => { expect(1).toBe(1); });\n`),
  'src/moi.ts': '// eslint-disable-next-line no-eval\neval(1);\n', // có lỗi thì phải đọc thêm bản ở mốc của mọi tệp
});
gitIn(root, 'add', '-A');

const rulesDir = tmpDir('luat-do');
write(rulesDir, Object.fromEntries(RULES.map((id) => [`${id}.mjs`, `export { default } from '${new URL(`../core/rules/${id}.mjs`, import.meta.url).href}';\n`])));

console.log(`${gitIn(root, 'ls-files').split('\n').length} tệp, ${gitIn(root, 'diff', '--cached', '--name-only', '-M').split('\n').length} tệp đổi`);
for (let i = 1; i <= 5; i++) {
  const started = performance.now();
  const { results } = await runCheck({ root, mode: 'fast', rulesDir });
  const detail = results.filter((r) => RULES.includes(r.id)).map((r) => `${r.id} ${r.status} ${r.ms}ms`).join(', ');
  console.log(`lượt ${i}: ${Math.round(performance.now() - started)}ms (${detail})`);
}
