// Dữ liệu giả đóng vai "dữ liệu đã có" khi máy thử một migration mới. Bảng nào để trống thì ràng buộc mới trên bảng đó
// chưa được thử, nên thêm bảng là thêm vài dòng ở đây, gồm cả trường hợp lạ: ô trống, giá trị trùng, hạn dài nhất.
import { sql } from 'drizzle-orm';
import { createDb } from './client.ts';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('Cần DATABASE_URL_TEST trỏ tới Postgres dành riêng cho test');
const handle = createDb(url);
try {
  await handle.db.execute(sql`insert into users (name) values ('Nguyễn An'), ('Trần Bình')`);
  await handle.db.execute(sql`insert into sessions (token_hash, user_id, expires_at) select 'phien-gia-' || id, id, '2026-03-17T01:00:00Z' from users`);
  await handle.db.execute(sql`insert into devices (name) values ('Máy chiếu'), ('Máy chiếu'), ('Micro không dây')`);
  await handle.db.execute(sql`insert into loans (device_id, borrower_id, borrowed_at, due_on, returned_at) values
    (1, 1, '2026-03-01T01:00:00Z', '2026-03-15', '2026-03-05T01:00:00Z'), (1, 2, '2026-03-10T01:00:00Z', '2026-03-24', null), (2, 1, '2026-03-10T01:00:00Z', '2026-03-10', null)`);
} finally { await handle.close(); }
