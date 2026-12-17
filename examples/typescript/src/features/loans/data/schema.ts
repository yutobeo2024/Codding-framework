import { sql } from 'drizzle-orm';
import { check, date, index, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from '../../../server/db/schema.ts';

export const devices = pgTable('devices', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
});

export const ONE_OPEN_LOAN = 'loans_one_open_per_device';
export const DEVICE_EXISTS = 'loans_device_id_devices_id_fk';

export const loans = pgTable('loans', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  deviceId: integer('device_id').notNull().references(() => devices.id),
  borrowerId: integer('borrower_id').notNull().references(() => users.id),
  borrowedAt: timestamp('borrowed_at', { withTimezone: true }).notNull(),
  dueOn: date('due_on').notNull(),
  returnedAt: timestamp('returned_at', { withTimezone: true }),
}, (t) => [
  // Hai người bấm mượn cùng lúc thì cơ sở dữ liệu chỉ nhận một; kiểm trước rồi mới ghi là không đủ.
  uniqueIndex(ONE_OPEN_LOAN).on(t.deviceId).where(sql`${t.returnedAt} is null`),
  check('loans_returned_after_borrowed', sql`${t.returnedAt} >= ${t.borrowedAt}`),
  index('loans_borrower').on(t.borrowerId, t.id),
]);
