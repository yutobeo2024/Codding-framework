// Dùng chung cho mọi kịch bản: giờ cố định và cách mở trang cho một người giả.
import type { Browser } from '@playwright/test';

/** Giờ của cả trình duyệt lẫn máy chủ khi chạy kịch bản, để ngày tháng trong ví dụ không đổi theo ngày chạy. */
export const NOW = '2026-03-10T08:00:00+07:00';

/** Mở trang cho một người, ở một trình duyệt riêng của người đó. Tên lấy theo PEOPLE trong src/server/try.ts. */
export async function openAs(browser: Browser, who: 'lan' | 'minh') {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  return { page, enter: () => page.goto(`/__thu/vao/${who}`) };
}
