// Bản chạy thử: cả máy chủ lẫn màn hình, một lệnh, một địa chỉ, dữ liệu giả nằm trong bộ nhớ.
// Người dùng tay: node src/server/try.ts. Kịch bản bằng chứng cũng dùng đúng bản này.
// Nó đi qua createApp, luật và kiểm phiên thật; chỉ dữ liệu và cách vào là giả. Nó không nhận địa chỉ cơ sở dữ liệu
// nào, và bản chạy thật (index.ts) không có đường nào bắt đầu bằng /__thu.
import { createAdaptorServer } from '@hono/node-server';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { build } from 'vite';
import { systemClock, type Clock } from '../shared/time.ts';
import { createApp } from './app.ts';
import { createSession } from './auth.ts';
import { createDb, type Db } from './db/client.ts';
import { users } from './db/schema.ts';

if (process.env.NODE_ENV === 'production') throw new Error('Bản chạy thử chỉ dùng trên máy phát triển, không chạy với NODE_ENV=production.');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 5180;
const COOKIE = 'thu';
/** Người giả: khóa là chữ trong đường /__thu/vao/<khóa>. */
const PEOPLE = { lan: 'Lan', minh: 'Minh' };

/** Dữ liệu giả ban đầu. Thêm bảng mới thì thêm vài dòng của nó ở đây. */
async function seed(db: Db) {
  await db.execute(sql`insert into devices (name) values ('Máy chiếu'), ('Micro không dây'), ('Chân máy ảnh')`);
}

/** Xóa sạch mọi bảng trong bộ nhớ rồi tạo lại. Trả mã phiên của từng người giả. */
async function reset(db: Db, now: Date) {
  await db.execute(sql`do $$ declare names text; begin
    select string_agg(format('%I.%I', schemaname, tablename), ', ') into names from pg_tables where schemaname = 'public';
    if names is not null then execute 'truncate ' || names || ' restart identity cascade'; end if;
  end $$`);
  const tokens = new Map<string, string>();
  for (const [key, name] of Object.entries(PEOPLE)) {
    const [user] = await db.insert(users).values({ name }).returning();
    if (!user) throw new Error('không tạo được người dùng giả');
    tokens.set(key, await createSession(db, user.id, now));
  }
  await seed(db);
  return tokens;
}

/** Dựng màn hình trong bộ nhớ, không ghi ra đĩa. */
async function buildWeb() {
  const built = await build({ logLevel: 'warn', build: { write: false } });
  if (!('output' in built)) throw new Error('vite.config.ts phải dựng đúng một bản web');
  return new Map(built.output.map((f) => [`/${f.fileName}`, f.type === 'chunk' ? f.code : f.source]));
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2',
};
const typeOf = (file: string) => TYPES[file.split('.').pop() ?? ''] ?? 'application/octet-stream';

// TRY_NOW: giờ cố định cho kịch bản, để hạn trả trong ảnh không đổi theo ngày chạy. Không đặt thì là giờ thật.
const fixed = process.env.TRY_NOW ? new Date(process.env.TRY_NOW) : null;
if (fixed && Number.isNaN(fixed.getTime())) throw new Error('TRY_NOW không phải là một thời điểm');
const clock: Clock = fixed ? () => fixed : systemClock;
// TRY_DELAY_MS: trả lời chậm đi, để thấy màn hình lúc đang tải.
const delayMs = Number(process.env.TRY_DELAY_MS ?? 0);

const web = await buildWeb();
const handle = createDb('pglite://');
await handle.migrate();
let tokens = await reset(handle.db, clock());
const app = createApp({ db: handle.db, clock });

const server = new Hono();
server.get('/__thu/vao/:ai', (c) => {
  const who = c.req.param('ai');
  if (!tokens.has(who)) return c.text(`Chỉ có: ${Object.keys(PEOPLE).join(', ')}`, 404);
  setCookie(c, COOKIE, who, { path: '/', httpOnly: true, sameSite: 'Lax' });
  return c.redirect('/');
});
server.post('/__thu/lam-lai', async (c) => {
  tokens = await reset(handle.db, clock());
  return c.json({ ok: true, run: process.env.HARNESS_EVIDENCE_RUN ?? null });
});
server.all('/api/*', async (c) => {
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  // Đổi người giả thành mã phiên của họ, rồi yêu cầu đi qua đúng chỗ kiểm phiên của bản thật.
  const headers = new Headers(c.req.raw.headers);
  const token = tokens.get(getCookie(c, COOKIE) ?? '');
  if (token) headers.set('authorization', `Bearer ${token}`);
  const hasBody = !['GET', 'HEAD'].includes(c.req.method);
  return app.request(c.req.url, { method: c.req.method, headers, ...(hasBody ? { body: await c.req.arrayBuffer() } : {}) });
});
server.get('*', (c) => {
  const file = web.has(c.req.path) ? c.req.path : '/index.html';
  const body = web.get(file);
  if (body === undefined || (file !== c.req.path && /\.\w+$/.test(c.req.path))) return c.notFound();
  return c.body(typeof body === 'string' ? body : new Uint8Array(body), 200, { 'content-type': typeOf(file) });
});

const listen = (port: number) => new Promise<ReturnType<typeof createAdaptorServer>>((resolve, reject) => {
  const http = createAdaptorServer({ fetch: server.fetch });
  http.once('error', reject);
  http.listen(port, HOST, () => resolve(http));
});
const isBusy = (e: unknown) => e instanceof Error && 'code' in e && (e.code === 'EADDRINUSE' || e.code === 'EACCES');

/** Bộ khung đưa cổng thì phải đúng cổng đó. Người dùng tay thì cổng bận là thử cổng kế. */
async function open() {
  const given = process.env.HARNESS_EVIDENCE_PORT;
  if (given) return listen(Number(given));
  for (let port = DEFAULT_PORT; port < DEFAULT_PORT + 20; port++) {
    try { return await listen(port); } catch (e) { if (!isBusy(e)) throw e; }
  }
  throw new Error(`Các cổng ${DEFAULT_PORT}-${DEFAULT_PORT + 19} đều bận.`);
}

const http = await open();
const address = http.address();
const origin = `http://${HOST}:${typeof address === 'object' && address ? address.port : ''}`;
console.log('Bản chạy thử, dữ liệu giả, tắt đi là mất. Mở một trong các địa chỉ này:');
for (const [key, name] of Object.entries(PEOPLE)) console.log(`  Vào làm ${name}: ${origin}/__thu/vao/${key}`);
console.log('Muốn thấy hai người cùng lúc thì mở người thứ hai ở cửa sổ ẩn danh. Bấm Ctrl+C để tắt.');

const stop = () => { http.close(); void handle.close().finally(() => process.exit(0)); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
