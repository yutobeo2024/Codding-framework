// Hai người bấm cùng lúc. Cần Postgres thật vì PGlite chỉ có một kết nối, các câu lệnh tự xếp hàng nên che mất lỗi.
// Test không dọn bảng: mỗi lượt tự tạo người và thiết bị mới, nên chạy lại bao nhiêu lần cũng được.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestApp } from '../../../server/test-app.ts';
import { devices } from '../data/schema.ts';

const ROUNDS = 20;
let app: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  const databaseUrl = process.env.DATABASE_URL_TEST;
  if (!databaseUrl) throw new Error('Cần DATABASE_URL_TEST trỏ tới Postgres dành riêng cho test');
  app = await createTestApp({ databaseUrl });
});
afterAll(() => app?.close());

test('hai người mượn cùng một thiết bị cùng lúc: đúng một người được', async () => {
  const [an, binh] = [await app.signIn('An'), await app.signIn('Bình')];
  for (let i = 0; i < ROUNDS; i++) {
    const [device] = await app.db.insert(devices).values({ name: `Máy chiếu ${i}` }).returning();
    const body = { deviceId: device!.id, dueOn: '2026-03-12' };
    const results = await Promise.all([an('POST', '/api/loans', body), binh('POST', '/api/loans', body)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  }
});
