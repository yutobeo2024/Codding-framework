// Nhận ra người đang hỏi từ mã phiên. Màn hình đăng nhập không có trong mẫu này; repo tự chọn cách đăng nhập
// rồi gọi createSession.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from './context.ts';
import type { Db } from './db/client.ts';
import { sessions, users } from './db/schema.ts';
import { AppError } from './errors.ts';

const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(db: Db, userId: number, now: Date) {
  const token = randomBytes(32).toString('base64url');
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt: new Date(now.getTime() + SESSION_MS) });
  return token;
}

export const requireViewer = createMiddleware<AppEnv>(async (c, next) => {
  const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
  const [viewer] = token
    ? await c.get('db').select({ id: users.id, name: users.name }).from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, c.get('clock')()))).limit(1)
    : [];
  if (!viewer) throw new AppError(401, 'unauthorized', 'Chưa đăng nhập hoặc phiên đã hết hạn');
  c.set('viewer', viewer);
  await next();
});
