import { defineConfig } from 'vite';

// Chỉ dùng trên máy người viết code: máy chủ dev gắn sẵn phiên của người dùng thử (pnpm db:seed in ra mã).
const token = process.env.DEV_SESSION_TOKEN;

export default defineConfig({
  build: { outDir: 'dist/web' },
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8787', headers: token ? { authorization: `Bearer ${token}` } : {} },
    },
  },
});
