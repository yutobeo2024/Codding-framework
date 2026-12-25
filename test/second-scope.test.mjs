// Tệp nào được đưa cho người soát thứ hai: không tệp dữ liệu, không tệp mật khẩu, dù mang đuôi hay đường dẫn gì; code thì vẫn phải đưa.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseResult } from '../core/lib/second-report.mjs';
import { commitAll, gitIn } from './helpers.mjs';
import { answer, events, fakeCodex, OLD, repo, resultFile, runSecond } from './second-helpers.mjs';

const clean = { lines: events(answer()) };
async function send(root) {
  const codex = fakeCodex(clean);
  await runSecond(root, codex);
  const unsent = parseResult(resultFile(root).text).result.unsent;
  return { input: codex.call().input, unsent };
}

test('đổi tên thành tên mà ở mốc là thư mục có .env: gói chỉ có đúng cặp tệp đó', async () => {
  const root = repo({ after: { 'conf/a.ts': OLD.repeat(5), 'cau-hinh.ts/.env': 'A=dau-hieu-env\nB=2\n' } });
  gitIn(root, 'branch', '-f', 'main');
  gitIn(root, 'rm', '-q', '-r', 'cau-hinh.ts');
  gitIn(root, 'mv', 'conf/a.ts', 'cau-hinh.ts');
  commitAll(root);
  const { input, unsent } = await send(root);
  assert.ok(input.includes('"cau-hinh.ts" (moved from "conf/a.ts"'));
  assert.ok(!input.includes('dau-hieu-env'));
  assert.match(unsent.join('\n'), /cau-hinh\.ts\/\.env: /);
});

test('tệp dữ liệu và tệp mật khẩu mang đuôi khác: không gửi, nêu tên; cấu hình quen thuộc và code thì gửi', async () => {
  const mark = 'KHACH-GIA-0900000000';
  const kept = [
    'du-lieu/khach.yaml', 'du-lieu/khach.html', 'du-lieu/khach.js', 'du-lieu/manifest.json', 'Dữ liệu/khach.ts', 'data/khach.mjs', 'test-data/x.ts', 'src/fixtures/khach.ts', 'db/seeds/khach.rb',
    'conf/khach.yaml', 'conf/khach.yml', 'conf/khach.json5', 'conf/khach.jsonc', 'conf/khach.toml',
    'src/config/passwords.ts', 'src/lib/secrets.ts', 'src/lib/password.prod.ts', 'src/auth/credentials.json',
    'config/secrets.ts', 'config/secrets.prod.js', 'conf/passwords.yaml', 'conf/mat-khau.txt.conf', 'my-credentials.py', 'secret.ts', 'env.production.yaml', 'prod.env.yaml', 'db-password.ini',
  ];
  const sent = [
    'src/lib/password.ts', 'src/auth/passwords.ts', 'src/auth/credentials.ts', 'app/tai-khoan/mat-khau.tsx',
    'src/features/muon/data/kho.ts', 'src/auth/reset-password.ts', 'src/auth/ForgotPassword.tsx', 'src/token.ts', 'src/env.ts', 'docker-compose.prod.yml', '.github/workflows/ci.yml', 'pyproject.toml', 'wrangler.jsonc', 'k8s/web.yaml', 'config.toml', 'openapi.yaml',
  ];
  const root = repo({ after: Object.fromEntries([...kept, ...sent].map((f) => [f, `// ${mark} ${f}\n`])) });
  const { input, unsent } = await send(root);
  for (const f of kept) {
    assert.ok(!input.includes(`=== FILE ${JSON.stringify(f)}`), `đã gửi ${f}`);
    assert.ok(unsent.some((u) => u.startsWith(`${f}: `)), `không nêu ${f}`);
  }
  for (const f of sent) assert.ok(input.includes(`=== FILE ${JSON.stringify(f)}`), `không gửi ${f}`);
});
