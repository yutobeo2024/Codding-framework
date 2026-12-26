// Bản chạy thử cho app Vite chỉ có giao diện, không có máy chủ riêng. Chép vào bang-chung/try.mjs, rồi trong
// playwright.config.ts đặt webServer.command là "node bang-chung/try.mjs" và bỏ biến TRY_NOW nếu app không dùng.
// App có gọi API thì API đó cũng phải là bản giả: thêm đường trả dữ liệu giả vào đây và đưa nó về ban đầu trong reset().
import { build, preview } from 'vite';

if (process.env.NODE_ENV === 'production') throw new Error('Bản chạy thử chỉ dùng trên máy phát triển, không chạy với NODE_ENV=production.');

const HOST = '127.0.0.1';
const RESET = '/__thu/lam-lai';
const OUT = 'node_modules/.ban-chay-thu'; // không ghi đè dist của bản build thật

/** Đưa dữ liệu giả về như ban đầu. Mỗi ví dụ đã có trình duyệt mới, nên app không có dữ liệu ở máy chủ thì để trống. */
function reset() { /* chưa có gì để đưa về */ }

/** Bộ khung gọi đường này trước mỗi ví dụ. Nó chỉ có ở bản chạy thử, app thật không có. */
const resetRoute = {
  name: 'ban-chay-thu',
  configurePreviewServer(server) {
    server.middlewares.use(RESET, (req, res) => {
      if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
      reset();
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, run: process.env.HARNESS_EVIDENCE_RUN ?? null }));
    });
  },
};

// Bộ khung đưa cổng thì phải đúng cổng đó. Người dùng tay thì cổng bận là Vite tự thử cổng kế.
const given = process.env.HARNESS_EVIDENCE_PORT;
await build({ logLevel: 'warn', build: { outDir: OUT, emptyOutDir: true } });
const server = await preview({
  logLevel: 'warn',
  plugins: [resetRoute],
  build: { outDir: OUT },
  preview: { host: HOST, port: Number(given ?? 5180), strictPort: Boolean(given), open: false },
});
console.log(`Bản chạy thử: http://${HOST}:${server.httpServer.address().port}/ . Bấm Ctrl+C để tắt.`);
