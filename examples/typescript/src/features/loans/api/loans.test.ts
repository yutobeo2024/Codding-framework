import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestApp } from '../../../server/test-app.ts';
import { devices } from '../data/schema.ts';

let app: Awaited<ReturnType<typeof createTestApp>>;
let deviceId: number;

beforeAll(async () => { app = await createTestApp(); });
afterAll(() => app.close());
beforeEach(async () => {
  app.setNow('2026-03-10T08:00:00+07:00');
  const [device] = await app.db.insert(devices).values({ name: 'Máy chiếu' }).returning();
  deviceId = device!.id;
});

test('mượn rồi trả: thiết bị hết rảnh rồi rảnh lại', async () => {
  const an = await app.signIn('An');
  const free = async () => JSON.stringify((await an('GET', '/api/loans/free-devices?limit=50')).body);
  expect(await free()).toContain(`"id":${deviceId},`);
  expect((await an('POST', '/api/loans', { deviceId, dueOn: '2026-03-12' })).status).toBe(201);
  expect(await free()).not.toContain(`"id":${deviceId},`);

  const { body } = await an('GET', '/api/loans');
  expect(body).toEqual({ items: [{ id: expect.any(Number) as number, device: 'Máy chiếu', dueOn: '2026-03-12', returnedAt: null }], next: null });
  const loanId = (body as { items: { id: number }[] }).items[0]!.id;
  expect((await an('POST', `/api/loans/${loanId}/return`)).status).toBe(200);
  expect((await an('POST', `/api/loans/${loanId}/return`)).status).toBe(404);
  expect(await free()).toContain(`"id":${deviceId},`);
});

test('người khác không thấy và không trả thay được', async () => {
  const [an, binh] = [await app.signIn('An'), await app.signIn('Bình')];
  await an('POST', '/api/loans', { deviceId, dueOn: '2026-03-12' });
  const mine = (await an('GET', '/api/loans')).body as { items: { id: number }[] };
  expect((await binh('GET', '/api/loans')).body).toEqual({ items: [], next: null });
  expect((await binh('POST', `/api/loans/${mine.items[0]!.id}/return`)).status).toBe(404);
  expect((await binh('POST', '/api/loans', { deviceId, dueOn: '2026-03-12' })).body).toMatchObject({ error: 'device_taken' });
});

test('ngày trả tính theo giờ Việt Nam, từ hôm nay tới 14 ngày nữa', async () => {
  const an = await app.signIn('An');
  app.setNow('2026-03-10T00:30:00+07:00'); // ở UTC vẫn còn là ngày 09
  const borrow = async (dueOn: string) => (await an('POST', '/api/loans', { deviceId, dueOn })).status;
  expect(await borrow('2026-03-09')).toBe(400);
  expect(await borrow('2026-03-25')).toBe(400);
  expect(await borrow('2026-03-24')).toBe(201);
});

test('hẹn trả ngay trong ngày thì được', async () => {
  const an = await app.signIn('An');
  expect((await an('POST', '/api/loans', { deviceId, dueOn: '2026-03-10' })).status).toBe(201);
});

test('không gửi mã phiên thì không xem và không mượn được', async () => {
  expect((await app.asGuest('GET', '/api/loans')).status).toBe(401);
  expect((await app.asGuest('POST', '/api/loans', { deviceId, dueOn: '2026-03-12' })).status).toBe(401);
});

test('đầu vào sai bị từ chối trước khi tới cơ sở dữ liệu', async () => {
  const an = await app.signIn('An');
  const bad = [{}, { deviceId: '1', dueOn: '2026-03-12' }, { deviceId, dueOn: '2026-02-30' }, { deviceId: 2 ** 31, dueOn: '2026-03-12' }];
  for (const body of bad) expect((await an('POST', '/api/loans', body)).status).toBe(400);
  for (const query of ['limit=0', 'limit=51', 'before=abc']) expect((await an('GET', `/api/loans?${query}`)).status).toBe(400);
  expect((await an('POST', '/api/loans', { deviceId: 999_999, dueOn: '2026-03-12' })).status).toBe(404);
});

test('danh sách chia trang, không lặp và không sót', async () => {
  const an = await app.signIn('An');
  for (const name of ['A', 'B', 'C']) {
    const [device] = await app.db.insert(devices).values({ name }).returning();
    await an('POST', '/api/loans', { deviceId: device!.id, dueOn: '2026-03-12' });
  }
  const page = async (query: string) => (await an('GET', `/api/loans?limit=2${query}`)).body as { items: { device: string }[]; next: number | null };
  const first = await page('');
  const second = await page(`&before=${first.next}`);
  expect([...first.items, ...second.items].map((l) => l.device)).toEqual(['C', 'B', 'A']);
  expect(second.next).toBeNull();
  const whole = (await an('GET', '/api/loans?limit=3')).body as { items: unknown[]; next: number | null };
  expect([whole.items.length, whole.next]).toEqual([3, null]); // vừa khít một trang thì không mời xem thêm
});

test('hết phiên thì phải đăng nhập lại', async () => {
  const an = await app.signIn('An');
  app.setNow('2026-03-17T08:00:00+07:00');
  expect((await an('GET', '/api/loans')).status).toBe(401);
});
