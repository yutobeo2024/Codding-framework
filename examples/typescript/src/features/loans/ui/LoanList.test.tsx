import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { LoanList } from './LoanList.tsx';

const render = (loan: { dueOn: string; returnedAt: string | null }) => renderToStaticMarkup(
  <LoanList loans={[{ id: 1, device: 'Máy chiếu', ...loan }]} today="2026-03-10" onReturn={() => {}} />,
);

test('tới hạn đúng hôm nay thì chưa quá hạn, qua hôm sau mới quá hạn', () => {
  expect(render({ dueOn: '2026-03-10', returnedAt: null })).toContain('hạn 10/03/2026, đang mượn');
  expect(render({ dueOn: '2026-03-09', returnedAt: null })).toContain('quá hạn');
});

test('đã trả thì không còn nút trả', () => {
  const html = render({ dueOn: '2026-03-09', returnedAt: '2026-03-09T01:00:00.000Z' });
  expect(html).toContain('đã trả');
  expect(html).not.toContain('<button');
});
