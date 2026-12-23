// Lời đáp mà màn hình dựa vào: trang kế, lý do từ chối, và lỗi lạ không bị nói thành lý do quen.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { users } from '../../../server/db/schema.ts';
import { createTestApp } from '../../../server/test-app.ts';
import { borrowDevice } from '../data/loans.ts';
import { devices } from '../data/schema.ts';

let app: Awaited<ReturnType<typeof createTestApp>>;
let an: Awaited<ReturnType<typeof app.signIn>>;
let deviceId: number;

const addDevices = async (...names: string[]) => (await app.db.insert(devices).values(names.map((name) => ({ name }))).returning()).map((d) => d.id);

beforeAll(async () => { app = await createTestApp(); });
afterAll(() => app.close());
beforeEach(async () => {
  an = await app.signIn('An');
  [deviceId = 0] = await addDevices('Máy chiếu');
});

test('thiết bị rảnh chia trang: mỗi trang đúng số dòng đã xin, trang kế nối tiếp, không lặp', async () => {
  const added = await addDevices('A', 'B', 'C', 'D');
  const page = async (after: number) => (await an('GET', `/api/loans/free-devices?limit=3&after=${after}`)).body as { items: { name: string }[]; next: number };
  const first = await page(deviceId);
  expect(first.items.map((d) => d.name)).toEqual(['A', 'B', 'C']);
  expect(first.next).toBe(added[2]);
  expect(await page(first.next)).toEqual({ items: [{ id: added[3], name: 'D' }], next: null });
});

test('tham số chia trang sai thì bị từ chối, không trả đại một trang', async () => {
  for (const query of ['limit=0', 'limit=51', 'limit=abc', 'after=abc', 'after=-1']) {
    expect(await an('GET', `/api/loans/free-devices?${query}`), query).toMatchObject({ status: 400, body: { error: 'invalid_input' } });
  }
});

test('mượn được và trả được thì báo thành công', async () => {
  expect(await an('POST', '/api/loans', { deviceId, dueOn: '2026-03-12' })).toEqual({ status: 201, body: { ok: true } });
  const { items } = (await an('GET', '/api/loans')).body as { items: { id: number }[] };
  expect(await an('POST', `/api/loans/${items[0]!.id}/return`)).toEqual({ status: 200, body: { ok: true } });
});

test('mỗi lần từ chối có mã lỗi riêng và lời cho người dùng', async () => {
  const refused = (status: number, error: string, message = /\S/) => ({ status, body: { error, message: expect.stringMatching(message) as string } });
  const borrow = (id: number, dueOn: string) => an('POST', '/api/loans', { deviceId: id, dueOn });
  expect(await borrow(deviceId, '2026-03-09')).toEqual(refused(400, 'invalid_due_date', /14 ngày/));
  expect(await borrow(999_999, '2026-03-12')).toEqual(refused(404, 'unknown_device'));
  await borrow(deviceId, '2026-03-12');
  expect(await borrow(deviceId, '2026-03-12')).toEqual(refused(409, 'device_taken'));
  expect(await an('POST', '/api/loans/999999/return')).toEqual(refused(404, 'no_open_loan'));
});

test('lỗi cơ sở dữ liệu khác thì ném ra, không nói thành "đã có người mượn" hay "không có thiết bị"', async () => {
  const now = new Date('2026-03-10T08:00:00+07:00');
  const borrowAs = async (id: number) => borrowDevice(app.db, { id, name: 'Người thử' }, { deviceId, dueOn: '2026-03-12' }, now);
  await expect(borrowAs(999_999)).rejects.toMatchObject({ cause: { constraint: 'loans_borrower_id_users_id_fk' } });
  // Lần ghi hỏng không giữ chỗ: người có thật vẫn mượn được thiết bị đó.
  const [{ id: realUser } = { id: 0 }] = await app.db.insert(users).values({ name: 'Bình' }).returning();
  expect(await borrowAs(realUser)).toBe('borrowed');
});
