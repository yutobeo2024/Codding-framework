// Nâng cấp cơ sở dữ liệu thử ở DATABASE_URL_TEST, bằng đúng hàm mà bản chạy thật gọi lúc khởi động.
import { createDb } from './client.ts';

const url = process.env.DATABASE_URL_TEST;
if (!url) throw new Error('Cần DATABASE_URL_TEST trỏ tới Postgres dành riêng cho test');
const handle = createDb(url);
try { await handle.migrate(); } finally { await handle.close(); }
