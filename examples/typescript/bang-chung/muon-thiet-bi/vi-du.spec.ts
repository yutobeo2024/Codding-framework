// Làm lại từng ví dụ trong vi-du.md trên app thật. Ở đây chỉ có thao tác; bộ khung tự chụp và tự so với ví dụ.
import { test, type Page } from '@playwright/test';
import { evidence } from '../../harness/evidence/index.mjs';
import { openAs } from '../nguoi.ts';

const { step } = evidence(test);

const borrowProjector = (page: Page) =>
  page.getByRole('listitem').filter({ hasText: 'Máy chiếu' }).getByRole('button', { name: 'Mượn' }).click();

test('V1 Mượn một thiết bị đang rảnh', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'chọn ngày trả 15/03/2026', () => lan.page.getByLabel('Ngày trả').fill('2026-03-15'));
  await step(lan.page, 'Lan', 'bấm Mượn ở Máy chiếu', () => borrowProjector(lan.page));
});

test('V2 Trả thiết bị', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'bấm Mượn ở Máy chiếu', () => borrowProjector(lan.page));
  await step(lan.page, 'Lan', 'bấm Trả', () => lan.page.getByRole('button', { name: 'Trả' }).click());
});

test('V3 Hẹn trả quá 14 ngày', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'chọn ngày trả 25/03/2026', () => lan.page.getByLabel('Ngày trả').fill('2026-03-25'));
  await step(lan.page, 'Lan', 'bấm Mượn ở Máy chiếu', () => borrowProjector(lan.page));
});

test('K1 Thấy lượt mượn của người khác', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  const minh = await openAs(browser, 'minh');
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'bấm Mượn ở Máy chiếu', () => borrowProjector(lan.page));
  await step(minh.page, 'Minh', 'mở trang', () => minh.enter());
});

test('K2 Hai người cùng mượn được một thiết bị', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  const minh = await openAs(browser, 'minh');
  await step(minh.page, 'Minh', 'mở trang', () => minh.enter());
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'bấm Mượn ở Máy chiếu', () => borrowProjector(lan.page));
  await step(minh.page, 'Minh', 'bấm Mượn ở Máy chiếu', () => borrowProjector(minh.page));
});

test('K3 Bấm đúp thì mượn luôn cả món kế bên', async ({ browser }) => {
  const lan = await openAs(browser, 'lan');
  await step(lan.page, 'Lan', 'mở trang', () => lan.enter());
  await step(lan.page, 'Lan', 'bấm đúp nút Mượn ở Micro không dây', async () => {
    const button = lan.page.getByRole('listitem').filter({ hasText: 'Micro không dây' }).getByRole('button', { name: 'Mượn' });
    // Bấm theo chỗ trên màn hình, không theo nút: lần bấm thứ hai của người thật rơi vào bất cứ thứ gì đang nằm ở đó.
    await button.hover();
    const at = await button.boundingBox();
    if (!at) throw new Error('không thấy nút Mượn');
    await lan.page.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 2, { delay: 120 });
  });
});
