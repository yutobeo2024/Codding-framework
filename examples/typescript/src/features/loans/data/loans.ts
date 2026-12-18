// Nơi duy nhất của tính năng này gọi cơ sở dữ liệu.
import { and, asc, desc, eq, gt, isNull, lt } from 'drizzle-orm';
import type { Viewer } from '../../../server/context.ts';
import { violatedConstraint, type Db } from '../../../server/db/client.ts';
import { DEVICE_EXISTS, devices, loans, ONE_OPEN_LOAN } from './schema.ts';

/** Lượt mượn của chính người đang hỏi, mới nhất trước. */
export function listLoans(db: Db, viewer: Viewer, page: { limit: number; before?: number | undefined }) {
  return db
    .select({ id: loans.id, device: devices.name, dueOn: loans.dueOn, returnedAt: loans.returnedAt })
    .from(loans)
    .innerJoin(devices, eq(devices.id, loans.deviceId))
    .where(and(eq(loans.borrowerId, viewer.id), page.before ? lt(loans.id, page.before) : undefined))
    .orderBy(desc(loans.id))
    .limit(page.limit);
}

/** Thiết bị đang rảnh. Không nhận người đang hỏi vì ai đăng nhập cũng được xem, và không lộ ai đang mượn. */
export function listFreeDevices(db: Db, page: { limit: number; after?: number | undefined }) {
  return db
    .select({ id: devices.id, name: devices.name })
    .from(devices)
    .leftJoin(loans, and(eq(loans.deviceId, devices.id), isNull(loans.returnedAt)))
    .where(and(isNull(loans.id), page.after ? gt(devices.id, page.after) : undefined))
    .orderBy(asc(devices.id))
    .limit(page.limit);
}

export async function borrowDevice(db: Db, viewer: Viewer, input: { deviceId: number; dueOn: string }, now: Date) {
  try {
    await db.insert(loans).values({ ...input, borrowerId: viewer.id, borrowedAt: now });
    return 'borrowed';
  } catch (error) {
    const constraint = violatedConstraint(error);
    if (constraint === ONE_OPEN_LOAN) return 'taken';
    if (constraint === DEVICE_EXISTS) return 'unknown_device';
    throw error;
  }
}

/** Trả false khi không có lượt mượn nào đang mở với mã này của người đang hỏi. */
export async function returnDevice(db: Db, viewer: Viewer, loanId: number, now: Date) {
  const returned = await db
    .update(loans)
    .set({ returnedAt: now })
    .where(and(eq(loans.id, loanId), eq(loans.borrowerId, viewer.id), isNull(loans.returnedAt)))
    .returning({ id: loans.id });
  return returned.length > 0;
}
