// Bảng dùng chung cho mọi tính năng. Bảng riêng của một tính năng nằm ở <tính năng>/data/schema.ts.
import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  name: text().notNull(),
});

export const sessions = pgTable('sessions', {
  /** Chỉ lưu mã băm, để lộ bảng này thì cũng không đăng nhập được. */
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});
