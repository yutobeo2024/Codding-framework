// Chạy các kịch bản trong bang-chung/. Bình thường gọi qua: node harness/check.mjs --evidence
import { defineConfig, devices } from '@playwright/test';
import { NOW } from './bang-chung/nguoi.ts';

// Bộ khung chọn cổng rảnh cho mỗi lần chạy, nên không bao giờ chụp nhầm máy chủ ai đó đang mở sẵn.
const port = process.env.HARNESS_EVIDENCE_PORT ?? '5181';
const reporter = process.env.HARNESS_EVIDENCE_REPORTER;
// Dùng trình duyệt có sẵn trên máy, không tải thêm.
const channel = process.platform === 'win32' ? 'msedge' : 'chrome';

export default defineConfig({
  testDir: 'bang-chung',
  outputDir: 'bang-chung/ket-qua/tam',
  // Các ví dụ dùng chung một máy chủ và một bộ dữ liệu giả, nên chạy lần lượt.
  workers: 1,
  fullyParallel: false,
  // Chạy lại cho tới khi xanh là giấu lỗi lúc được lúc không.
  retries: 0,
  reporter: reporter ? [['line'], [reporter]] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, channel, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' },
  projects: [
    { name: 'may-tinh', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'dien-thoai', use: { ...devices['Pixel 7'], channel } },
  ],
  webServer: {
    command: 'node src/server/try.ts',
    url: `http://127.0.0.1:${port}/`,
    env: { HARNESS_EVIDENCE_PORT: port, TRY_NOW: NOW },
    timeout: 120_000,
  },
});
