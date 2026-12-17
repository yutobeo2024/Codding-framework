import { expect, test } from 'vitest';
import { addDays, dateKey, formatDate } from './time.ts';

test('ngày tính theo giờ Việt Nam, không theo UTC hay múi giờ của máy', () => {
  expect(dateKey(new Date('2026-03-09T16:59:59Z'))).toBe('2026-03-09');
  expect(dateKey(new Date('2026-03-09T17:00:00Z'))).toBe('2026-03-10');
});

test('cộng ngày qua cuối tháng và năm nhuận', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  expect(formatDate('2028-02-29')).toBe('29/02/2028');
});
