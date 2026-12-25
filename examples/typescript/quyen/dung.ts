// Dữ liệu giả để máy thử bảng "ai thấy gì" (bang.md). Thêm một đường vào app thì thêm một dòng vào bảng và một mục
// vào requests. Tệp này chỉ dựng và gọi, không tự chấm đúng sai.
import { sql } from 'drizzle-orm';
import { createTestApp } from '../src/server/test-app.ts';

const DUE = '2026-03-12';

interface Data { freeDeviceId: number; loanId: number }
interface Request { params?: Record<string, string | number>; query?: Record<string, string>; body?: unknown; readBack?: string[]; shared?: string[] }

export default {
  // app.use hiện ra trong app.routes như một đường ALL; khai ở đây để máy biết đó không phải đường thật.
  middleware: ['ALL /*', 'ALL /api/*'],

  /** Máy gọi lại trước mỗi lời gọi, nên không lời gọi nào thấy dữ liệu do lời gọi trước để lại. */
  async open() {
    const app = await createTestApp();
    const [an, binh] = [await app.signIn('Nguyễn An'), await app.signIn('Trần Bình')];
    await app.db.execute(sql`insert into devices (name) values ('Máy chiếu An giữ'), ('Micro Bình giữ'), ('Chân máy đang rảnh')`);
    const list = async (path: string) => ((await an('GET', path)).body as { items: { id: number }[] }).items.map((i) => i.id);
    const [ofAn, ofBinh, free] = await list('/api/loans/free-devices');
    await an('POST', '/api/loans', { deviceId: ofAn, dueOn: DUE });
    await binh('POST', '/api/loans', { deviceId: ofBinh, dueOn: DUE });
    const [loanId] = await list('/api/loans');
    if (!free || !loanId) throw new Error('không dựng được dữ liệu giả');
    const data: Data = { freeDeviceId: free, loanId };
    return {
      routes: app.routes,
      as: { 'Chưa đăng nhập': app.asGuest, 'Chủ của dữ liệu': an, 'Người dùng khác': binh },
      // Chữ chỉ có trong dữ liệu của từng người. Máy tìm chúng trong lời đáp để biết có lộ hay không.
      marks: { 'Chủ của dữ liệu': ['Nguyễn An', 'Máy chiếu An giữ'], 'Người dùng khác': ['Trần Bình', 'Micro Bình giữ'] },
      data,
      close: app.close,
    };
  },

  // Lời gọi hợp lệ, nhắm vào dữ liệu của chủ. Đường ghi thì khai readBack: chỗ xem lại dữ liệu có đổi không.
  requests: {
    'GET /api/me': () => ({}),
    'GET /api/loans': () => ({}),
    'GET /api/loans/free-devices': () => ({ shared: ['Chân máy đang rảnh'] }),
    'POST /api/loans': (data) => ({ body: { deviceId: data.freeDeviceId, dueOn: DUE }, readBack: ['/api/loans'] }),
    'POST /api/loans/:id/return': (data) => ({ params: { id: data.loanId }, readBack: ['/api/loans'] }),
  } satisfies Record<string, (data: Data) => Request>,
};
