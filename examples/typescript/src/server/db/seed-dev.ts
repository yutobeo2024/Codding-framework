// Dữ liệu giả cho máy của người viết code. Chỉ ghi vào PGlite, không nhận địa chỉ cơ sở dữ liệu nào khác.
import { sql } from 'drizzle-orm';
import { systemClock } from '../../shared/time.ts';
import { createSession } from '../auth.ts';
import { createDb } from './client.ts';
import { users } from './schema.ts';

const handle = createDb('pglite://.data');
await handle.migrate();
const [user] = await handle.db.insert(users).values({ name: 'Người dùng thử' }).returning();
if (!user) throw new Error('không tạo được người dùng thử');
await handle.db.execute(sql`insert into devices (name) values ('Máy chiếu'), ('Micro không dây'), ('Chân máy ảnh')`);
const token = await createSession(handle.db, user.id, systemClock());
await handle.close();
console.log(`Đặt biến môi trường DEV_SESSION_TOKEN=${token} rồi chạy pnpm dev:web.`);
