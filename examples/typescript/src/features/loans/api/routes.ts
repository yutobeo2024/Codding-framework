import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../../server/context.ts';
import { AppError } from '../../../server/errors.ts';
import { id, idText, pageSize, validate } from '../../../server/validate.ts';
import { addDays, dateKey } from '../../../shared/time.ts';
import { borrowDevice, listFreeDevices, listLoans, returnDevice } from '../data/loans.ts';

const MAX_LOAN_DAYS = 14;

/** Xin dư một dòng để biết còn trang kế hay không. next là mã để xin trang kế; null là đã hết. */
async function toPage<T extends { id: number }, P extends { limit: number }>(page: P, list: (page: P) => PromiseLike<T[]>) {
  const found = await list({ ...page, limit: page.limit + 1 });
  const items = found.slice(0, page.limit);
  return { items, next: found.length > page.limit ? (items.at(-1)?.id ?? null) : null };
}

export const loanRoutes = new Hono<AppEnv>()
  .get('/', validate('query', z.object({ limit: pageSize, before: idText.optional() })), async (c) => {
    return c.json(await toPage(c.req.valid('query'), (page) => listLoans(c.get('db'), c.get('viewer'), page)));
  })
  .get('/free-devices', validate('query', z.object({ limit: pageSize, after: idText.optional() })), async (c) => {
    return c.json(await toPage(c.req.valid('query'), (page) => listFreeDevices(c.get('db'), page)));
  })
  .post('/', validate('json', z.object({ deviceId: id, dueOn: z.iso.date() })), async (c) => {
    const input = c.req.valid('json');
    const now = c.get('clock')();
    const today = dateKey(now);
    if (input.dueOn < today || input.dueOn > addDays(today, MAX_LOAN_DAYS)) {
      throw new AppError(400, 'invalid_due_date', `Ngày trả phải từ hôm nay tới ${MAX_LOAN_DAYS} ngày nữa`);
    }
    const result = await borrowDevice(c.get('db'), c.get('viewer'), input, now);
    if (result === 'taken') throw new AppError(409, 'device_taken', 'Thiết bị vừa có người khác mượn');
    if (result === 'unknown_device') throw new AppError(404, 'unknown_device', 'Không có thiết bị này');
    return c.json({ ok: true }, 201);
  })
  .post('/:id/return', validate('param', z.object({ id: idText })), async (c) => {
    const done = await returnDevice(c.get('db'), c.get('viewer'), c.req.valid('param').id, c.get('clock')());
    if (!done) throw new AppError(404, 'no_open_loan', 'Không có lượt mượn nào đang mở với mã này');
    return c.json({ ok: true });
  });

export type LoanRoutes = typeof loanRoutes;
