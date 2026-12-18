// Dựng ứng dụng thật cho test: PGlite trong bộ nhớ, đồng hồ chỉnh tay, người dùng giả.
import { createApp } from './app.ts';
import { createSession } from './auth.ts';
import { createDb } from './db/client.ts';
import { users } from './db/schema.ts';

export async function createTestApp({ databaseUrl = 'pglite://', now = '2026-03-10T08:00:00+07:00' } = {}) {
  const handle = createDb(databaseUrl);
  await handle.migrate();
  let current = new Date(now);
  const app = createApp({ db: handle.db, clock: () => current });
  const callAs = (session: Record<string, string>) => async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { ...session, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json() as unknown };
  };

  return {
    db: handle.db,
    routes: app.routes,
    close: () => handle.close(),
    /** Gọi API mà không gửi mã phiên nào. */
    asGuest: callAs({}),
    setNow: (at: string) => { current = new Date(at); },
    /** Tạo một người mới và trả hàm gọi API bằng phiên của người đó. */
    async signIn(name: string) {
      const [user] = await handle.db.insert(users).values({ name }).returning();
      if (!user) throw new Error('không tạo được người dùng thử');
      return callAs({ authorization: `Bearer ${await createSession(handle.db, user.id, current)}` });
    },
  };
}
