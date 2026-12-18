import { useCallback, useEffect, useRef, useState } from 'react';
import { addDays, dateKey, systemClock } from '../../../shared/time.ts';
import { borrow, giveBack, loadFreeDevices, loadLoans } from './client.ts';
import { LoanList } from './LoanList.tsx';

const DEFAULT_LOAN_DAYS = 7;
/** Danh sách đổi xong, nút của món kế trượt vào đúng chỗ vừa bấm. Khóa thêm chừng này để bấm đúp không chạm nhầm nó. */
const DOUBLE_CLICK_MS = 500;

type Page<T> = { items: T[]; next: number | null };

/**
 * Danh sách tải từng trang. load phải là hàm cố định, không tạo mới mỗi lần vẽ.
 * ready là false khi chưa tải được lần nào: "chưa biết" phải hiện khác với "không có gì".
 */
function usePages<T>(load: (cursor?: number) => Promise<Page<T>>) {
  const [page, setPage] = useState<Page<T> | null>(null);
  const shown = useRef(0);
  const show = useCallback((next: Page<T>) => { shown.current = next.items.length; setPage(next); }, []);
  const append = useCallback(async (page: Page<T>, cursor: number): Promise<Page<T>> => {
    const { items, next } = await load(cursor);
    return { items: [...page.items, ...items], next };
  }, [load]);
  // Tải lại thì tải đủ số dòng người dùng đang xem, không co về trang đầu.
  const reload = useCallback(async () => {
    let fresh = await load();
    while (fresh.next !== null && fresh.items.length < shown.current) fresh = await append(fresh, fresh.next);
    show(fresh);
  }, [load, append, show]);
  const more = async () => {
    if (page && page.next !== null) show(await append(page, page.next));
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
  const workingIn = useRef<HTMLFieldSetElement | null>(null);

  const reloadAll = useCallback(
    () => Promise.all([loans.reload(), devices.reload()]),
    [loans.reload, devices.reload],
  );
  const run = useCallback(async (action: () => Promise<unknown>, lockMs = 0) => {
    workingIn.current = document.activeElement?.closest('fieldset') ?? null;
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Có lỗi, thử lại sau'); }
    if (lockMs) await new Promise((resolve) => setTimeout(resolve, lockMs));
    setBusy(false);
  }, []);
  // Mượn hay trả không thành thì vẫn tải lại, vì thiết bị có thể vừa bị người khác lấy.
  const change = (action: () => Promise<void>) => void run(() => action().finally(reloadAll), DOUBLE_CLICK_MS);
  const borrowDevice = (id: number) => {
    if (dueOn) change(() => borrow(id, dueOn));
    else setError('Chọn ngày trả trước khi mượn');
  };

  useEffect(() => { void run(reloadAll); }, [run, reloadAll]);
  // Nút vừa bấm bị khóa rồi biến mất, nên người dùng bàn phím mất chỗ đang đứng: đưa họ về khung vừa thao tác.
  useEffect(() => {
    if (!busy && document.activeElement === document.body) workingIn.current?.focus({ preventScroll: true });
  }, [busy]);
  const notReady = <p>{error ? 'Chưa tải được danh sách.' : 'Đang tải…'}</p>;

  return (
    <main>
      <h1>Mượn thiết bị</h1>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy} tabIndex={-1}>
        <legend>Thiết bị đang rảnh</legend>
        <label>Ngày trả <input type="date" value={dueOn} min={today} onChange={(e) => setDueOn(e.target.value)} /></label>
        {devices.ready ? (
          <ul>
            {devices.items.map((d) => (
              <li key={d.id}>{d.name} <button type="button" onClick={() => borrowDevice(d.id)}>Mượn</button></li>
            ))}
          </ul>
        ) : notReady}
        {devices.ready && !devices.items.length && <p>Không còn thiết bị rảnh.</p>}
        {devices.next !== null && <button type="button" onClick={() => void run(devices.more)}>Xem thêm thiết bị</button>}
      </fieldset>
      <fieldset disabled={busy} tabIndex={-1}>
        <legend>Tôi đang mượn</legend>
        {loans.ready ? <LoanList loans={loans.items} today={today} onReturn={(id) => change(() => giveBack(id))} /> : notReady}
        {loans.next !== null && <button type="button" onClick={() => void run(loans.more)}>Xem thêm lượt mượn</button>}
      </fieldset>
    </main>
  );
}
