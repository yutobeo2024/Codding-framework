import { useCallback, useEffect, useState } from 'react';
import { addDays, dateKey, systemClock } from '../../../shared/time.ts';
import { borrow, giveBack, loadFreeDevices, loadLoans } from './client.ts';
import { LoanList } from './LoanList.tsx';

const DEFAULT_LOAN_DAYS = 7;

/**
 * Danh sách tải từng trang. load phải là hàm cố định, không tạo mới mỗi lần vẽ.
 * ready là false khi chưa tải được lần nào: "chưa biết" phải hiện khác với "không có gì".
 */
function usePages<T>(load: (cursor?: number) => Promise<{ items: T[]; next: number | null }>) {
  const [page, setPage] = useState<{ items: T[]; next: number | null } | null>(null);
  const reload = useCallback(async () => setPage(await load()), [load]);
  const more = async () => {
    if (!page || page.next === null) return;
    const { items, next } = await load(page.next);
    setPage({ items: [...page.items, ...items], next });
  };
  return { items: page?.items ?? [], next: page?.next ?? null, ready: page !== null, reload, more };
}

export function LoansPage() {
  const loans = usePages(loadLoans);
  const devices = usePages(loadFreeDevices);
  const today = dateKey(systemClock());
  const [dueOn, setDueOn] = useState(() => addDays(today, DEFAULT_LOAN_DAYS));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const reloadAll = useCallback(
    () => Promise.all([loans.reload(), devices.reload()]),
    [loans.reload, devices.reload],
  );
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Có lỗi, thử lại sau'); }
    setBusy(false);
  }, []);
  // Mượn hay trả không thành thì vẫn tải lại, vì thiết bị có thể vừa bị người khác lấy.
  const change = (action: () => Promise<void>) => void run(() => action().finally(reloadAll));

  useEffect(() => { void run(reloadAll); }, [run, reloadAll]);
  const notReady = <p>{error ? 'Chưa tải được danh sách.' : 'Đang tải…'}</p>;

  return (
    <main>
      <h1>Mượn thiết bị</h1>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        <legend>Thiết bị đang rảnh</legend>
        <label>Ngày trả <input type="date" value={dueOn} min={today} onChange={(e) => setDueOn(e.target.value)} /></label>
        {devices.ready ? (
          <ul>
            {devices.items.map((d) => (
              <li key={d.id}>{d.name} <button type="button" onClick={() => change(() => borrow(d.id, dueOn))}>Mượn</button></li>
            ))}
          </ul>
        ) : notReady}
        {devices.next !== null && <button type="button" onClick={() => void run(devices.more)}>Xem thêm thiết bị</button>}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Tôi đang mượn</legend>
        {loans.ready ? <LoanList loans={loans.items} today={today} onReturn={(id) => change(() => giveBack(id))} /> : notReady}
        {loans.next !== null && <button type="button" onClick={() => void run(loans.more)}>Xem thêm lượt mượn</button>}
      </fieldset>
    </main>
  );
}
