import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { loanRoutes } from '../features/loans/index.ts';
import type { Clock } from '../shared/time.ts';
import { requireViewer } from './auth.ts';
import type { AppEnv } from './context.ts';
import type { Db } from './db/client.ts';
import { AppError } from './errors.ts';

export function createApp({ db, clock }: { db: Db; clock: Clock }) {
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set('db', db);
    c.set('clock', clock);
    await next();
  });
  app.use('/api/*', requireViewer);
  app.get('/api/me', (c) => c.json({ name: c.get('viewer').name }));
  app.route('/api/loans', loanRoutes);

  app.notFound((c) => c.json({ error: 'not_found', message: 'Không tìm thấy' }, 404));
  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: error.code, message: error.message }, error.status);
    if (error instanceof HTTPException) return c.json({ error: 'bad_request', message: error.message }, error.status);
    console.error(error);
    return c.json({ error: 'internal', message: 'Lỗi máy chủ' }, 500);
  });
  return app;
}
