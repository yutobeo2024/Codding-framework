// Sửa schema.ts mà quên tạo migration thì code chạy một đằng, cơ sở dữ liệu một nẻo. Test này bắt đúng chỗ quên đó.
import { globSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { generateDrizzleJson, generateMigration, type DrizzleSnapshotJSON } from 'drizzle-kit/api';
import { expect, test } from 'vitest';
import drizzleConfig from '../../../drizzle.config.ts';
// Nối test này với schema.ts của mọi tính năng: Vitest và StrykerJS chỉ chọn test theo import viết thẳng, không thấy import() bên dưới.
import '../app.ts';

test('mọi bảng khai trong schema.ts đã có đủ trong migration', async () => {
  // Đọc đúng những tệp mà `pnpm db:generate` đọc, nên thêm tính năng mới thì không phải sửa test này.
  const files = globSync(drizzleConfig.schema ?? []);
  const tables = await Promise.all(files.map((file) => import(path.resolve(file)) as Promise<Record<string, unknown>>));
  const meta = path.join(drizzleConfig.out ?? '', 'meta');
  const latest = readdirSync(meta).filter((name) => name.endsWith('_snapshot.json')).sort().at(-1) ?? '';

  const missing = await generateMigration(
    JSON.parse(readFileSync(path.join(meta, latest), 'utf8')) as DrizzleSnapshotJSON,
    generateDrizzleJson(Object.assign({}, ...tables) as Record<string, unknown>),
  );
  expect(missing, 'chạy `pnpm db:generate` rồi commit migration mới').toEqual([]);
});
