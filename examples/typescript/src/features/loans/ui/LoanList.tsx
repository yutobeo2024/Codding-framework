import { formatDate } from '../../../shared/time.ts';
import type { Loan } from './client.ts';

function status(loan: Loan, today: string) {
  if (loan.returnedAt) return 'đã trả';
  return loan.dueOn < today ? 'quá hạn' : 'đang mượn';
}

export function LoanList({ loans, today, onReturn }: { loans: Loan[]; today: string; onReturn: (id: number) => void }) {
  if (!loans.length) return <p>Chưa mượn gì.</p>;
  return (
    <ul>
      {loans.map((loan) => (
        <li key={loan.id}>
          {`${loan.device}, hạn ${formatDate(loan.dueOn)}, ${status(loan, today)} `}
          {!loan.returnedAt && <button type="button" onClick={() => onReturn(loan.id)}>Trả</button>}
        </li>
      ))}
    </ul>
  );
}
