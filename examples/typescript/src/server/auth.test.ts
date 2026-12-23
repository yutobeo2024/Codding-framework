import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createApp } from './app.ts';
import { createSession } from './auth.ts';
import { sessions, users } from './db/schema.ts';
import { createTestApp } from './test-app.ts';

const SIGNED_IN_AT = '2026-03-10T08:00:00+07:00';
let base: Awaited<ReturnType<typeof createTestApp>>;
let token: string;

beforeAll(async () => { base = await createTestApp(); });
afterAll(() => base.close());
beforeEach(async () => {
  const [user] = await base.db.insert(users).values({ name: 'An' }).returning();
  token = await createSession(base.db, user!.id, new Date(SIGNED_IN_AT));
});

/** Gọi thẳng ứng dụng để tự viết được tiêu đề authorization. */
async function me(authorization: string, at = SIGNED_IN_AT) {
  const res = await createApp({ db: base.db, clock: () => new Date(at) }).request('/api/me', { headers: { authorization } });
  return { status: res.status, body: await res.json() as unknown };
}

test('phiên dùng được trọn 7 ngày, tới giây cuối', async () => {
  expect(await me(`Bearer ${token}`, '2026-03-17T07:59:59+07:00')).toEqual({ status: 200, body: { name: 'An' } });
  expect((await me(`Bearer ${token}`, '2026-03-17T08:00:00+07:00')).status).toBe(401);
});

test('tiêu đề authorization sai dạng thì không được vào, dù có mã phiên đúng bên trong', async () => {
  for (const header of ['', token, `Basic Bearer ${token}`, `Bearer ${token} thua`, `Bearer ${token}x`]) {
    expect(await me(header), header.replace(token, '<mã>')).toEqual({
      status: 401,
      body: { error: 'unauthorized', message: expect.stringMatching(/\S/) as string },
    });
  }
});

test('cơ sở dữ liệu chỉ giữ mã băm SHA-256, không giữ mã phiên', async () => {
  const hashes = (await base.db.select().from(sessions)).map((s) => s.tokenHash);
  expect(hashes).not.toContain(token);
  for (const hash of hashes) expect(hash).toMatch(/^[0-9a-f]{64}$/);
});
