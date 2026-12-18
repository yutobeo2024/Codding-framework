// Dữ liệu giả để máy thử bảng "ai thấy gì" (bang.md). Thêm một đường vào app thì thêm một dòng vào bảng và một mục
// vào requests. Tệp này chỉ dựng và gọi, không tự chấm đúng sai.
import { devices } from '../src/features/loans/data/schema.ts';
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
    const [ofAn, ofBinh, free] = await app.db.insert(devices)
      .values([{ name: 'Máy chiếu An giữ' }, { name: 'Micro Bình giữ' }, { name: 'Chân máy đang rảnh' }]).returning();
    await an('POST', '/api/loans', { deviceId: ofAn!.id, dueOn: DUE });
    await binh('POST', '/api/loans', { deviceId: ofBinh!.id, dueOn: DUE });
    const mine = (await an('GET', '/api/loans')).body as { items: { id: number }[] };
    const data: Data = { freeDeviceId: free!.id, loanId: mine.items[0]!.id };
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
