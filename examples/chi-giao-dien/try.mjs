// Bản chạy thử cho app Vite chỉ có giao diện, không có máy chủ riêng. Chép vào bang-chung/try.mjs, rồi trong
// playwright.config.ts đặt webServer.command là "node bang-chung/try.mjs" và bỏ biến TRY_NOW nếu app không dùng.
// Kịch bản tự bấm nút, nên bản này không được chạm tới API thật:
//   - dựng ở chế độ "thu", chỉ đọc tệp .env nằm cạnh tệp này, không đọc .env của app;
//   - không dùng máy chủ của Vite, nên không theo mục proxy trong vite.config;
//   - trình duyệt chỉ được gọi về đúng địa chỉ này (connect-src), địa chỉ thật viết thẳng trong code cũng bị chặn.
// App có gọi API thì viết API giả trong hàm api() ở dưới.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

if (process.env.NODE_ENV === 'production') throw new Error('Bản chạy thử chỉ dùng trên máy phát triển, không chạy với NODE_ENV=production.');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 5180;
const TYPES = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2',
};
const typeOf = (file) => TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream';

/** Đưa dữ liệu giả về như ban đầu. Mỗi ví dụ đã có trình duyệt mới, nên app không có dữ liệu ở máy chủ thì để trống. */
function reset() { /* chưa có gì để đưa về */ }

/** API giả. Trả true nếu đã trả lời, ví dụ: if (url === '/api/gio') { res.end('[]'); return true; } */
function api(_url, _req, _res) { return false; }

/** Dựng app trong bộ nhớ, không ghi ra đĩa: hai bản mở cùng lúc không lẫn vào nhau. Trả { files, base }. */
async function buildApp() {
  let config;
  const built = await build({
    mode: 'thu', envDir: path.dirname(fileURLToPath(import.meta.url)), logLevel: 'warn', build: { write: false },
    plugins: [{ name: 'ban-chay-thu', configResolved(resolved) { config = resolved; } }],
  });
  if (!('output' in built)) throw new Error('vite.config phải dựng đúng một bản web');
  const files = new Map();
  if (config.publicDir && fs.existsSync(config.publicDir)) {
    for (const e of fs.readdirSync(config.publicDir, { recursive: true, withFileTypes: true })) {
      const file = path.join(e.parentPath, e.name);
      if (e.isFile()) files.set(path.relative(config.publicDir, file).replaceAll('\\', '/'), fs.readFileSync(file));
    }
  }
  for (const f of built.output) files.set(f.fileName, f.type === 'chunk' ? f.code : f.source);
  return { files, base: config.base.startsWith('/') ? config.base : '/' };
}

const { files, base } = await buildApp();

function answer(req, res) {
  let url;
  try { url = decodeURIComponent(new URL(req.url, `http://${HOST}`).pathname); } catch { res.writeHead(400).end(); return; }
  // Bộ khung gọi đường này trước mỗi ví dụ. Nó chỉ có ở bản chạy thử, app thật không có.
  if (url === '/__thu/lam-lai') {
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    reset();
    res.writeHead(200, { 'content-type': TYPES.json }).end(JSON.stringify({ ok: true, run: process.env.HARNESS_EVIDENCE_RUN ?? null }));
    return;
  }
  if (api(url, req, res)) return;
  const file = url.startsWith(base) ? url.slice(base.length) : url.slice(1);
  const page = !path.extname(file); // đường của app, ví dụ /gio-hang: trả trang chính để app tự xử lý
  const name = files.has(file) ? file : 'index.html';
  if (!['GET', 'HEAD'].includes(req.method) || (name !== file && !page) || !files.has(name)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': typeOf(name), 'content-security-policy': "connect-src 'self'; form-action 'self'" }).end(files.get(name));
}

const listen = (port) => new Promise((resolve, reject) => {
  const server = http.createServer(answer);
  server.once('error', reject);
  server.listen(port, HOST, () => resolve(server));
});

/** Bộ khung đưa cổng thì phải đúng cổng đó. Người dùng tay thì cổng bận là thử cổng kế. */
async function open() {
  const given = process.env.HARNESS_EVIDENCE_PORT;
  if (given) return listen(Number(given));
  for (let port = DEFAULT_PORT; port < DEFAULT_PORT + 20; port++) {
    try { return await listen(port); } catch (e) { if (!['EADDRINUSE', 'EACCES'].includes(e.code)) throw e; }
  }
  throw new Error(`Các cổng ${DEFAULT_PORT}-${DEFAULT_PORT + 19} đều bận.`);
}

const server = await open();
console.log(`Bản chạy thử: http://${HOST}:${server.address().port}${base} . Bấm Ctrl+C để tắt.`);
