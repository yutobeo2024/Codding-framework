// Gọi API của tính năng. Chỉ lấy kiểu từ api/, nên mã máy chủ không theo vào trình duyệt.
import { hc } from 'hono/client';
import type { LoanRoutes } from '../api/routes.ts';

/** Không tới được máy chủ thì trình duyệt báo bằng tiếng Anh: đổi thành lời người dùng hiểu. */
const reach: typeof fetch = (...args) => fetch(...args).catch(() => { throw new Error('Không nối được tới máy chủ, thử lại sau'); });

const api = hc<LoanRoutes>('/api/loans', { fetch: reach });

/** Ném lỗi kèm lời của máy chủ khi gọi không thành công. */
async function ensureOk<R extends Response>(res: R): Promise<R> {
  if (res.ok) return res;
  const body: unknown = await res.json().catch(() => null);
  const hasMessage = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string';
  throw new Error(hasMessage ? String(body.message) : `Máy chủ báo lỗi ${res.status}`);
}

export const loadLoans = async (before?: number) => (await ensureOk(await api.index.$get({ query: { before: before?.toString() } }))).json();
export const loadFreeDevices = async (after?: number) => (await ensureOk(await api['free-devices'].$get({ query: { after: after?.toString() } }))).json();
export const borrow = async (deviceId: number, dueOn: string) => { await ensureOk(await api.index.$post({ json: { deviceId, dueOn } })); };
export const giveBack = async (id: number) => { await ensureOk(await api[':id'].return.$post({ param: { id: String(id) } })); };

export type Loan = Awaited<ReturnType<typeof loadLoans>>['items'][number];
