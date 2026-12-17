import { serve } from '@hono/node-server';
import { z } from 'zod';
import { systemClock } from '../shared/time.ts';
import { createApp } from './app.ts';
import { createDb } from './db/client.ts';

const isProduction = process.env.NODE_ENV === 'production';
const env = z.object({
  PORT: z.coerce.number().int().default(8787),
  // Chạy thật thì phải khai; trên máy người viết code thì dùng PGlite.
  DATABASE_URL: isProduction ? z.string().startsWith('postgres') : z.string().default('pglite://.data'),
}).parse(process.env);

const handle = createDb(env.DATABASE_URL);
await handle.migrate();
const app = createApp({ db: handle.db, clock: systemClock });
const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => console.log(`API: http://localhost:${port}`));

const stop = () => server.close(() => void handle.close().then(() => process.exit(0)));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
