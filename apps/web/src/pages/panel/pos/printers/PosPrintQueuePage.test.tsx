import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PosPrintQueuePage } from './PosPrintQueuePage';

const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../KitchenPanel', () => ({
  KitchenPanel: ({ children }: { children: (p: { branchId: string }) => ReactNode }) => children({ branchId: 'şube' }),
  Section: ({ children }: { children: ReactNode }) => children,
  Row: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pick: ({ label, value, onChange, options }: {
    label: string; value: string; onChange: (next: string) => void; options: Record<string, string>;
  }) => <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
    <option value="">Tümü</option>
    {Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select>,
  date: () => '',
  names: () => ({}),
  useRead: read,
  useSave: () => ({ busy: false }),
}));

it('teslimi belirsiz işleri sunucuda süzer ve tekrar baskı düğmesi göstermez', () => {
  read.mockImplementation((path: string) => {
    if (path.includes('errorCode=DELIVERY_UNKNOWN')) {
      return { data: { items: [{ id: 'x', status: 'FAILED', errorCode: 'DELIVERY_UNKNOWN', printerName: 'Bar' }] } };
    }
    if (path === 'print-jobs/x') return { data: { content: 'Bar fişi' } };
    return {};
  });
  render(<PosPrintQueuePage />);
  fireEvent.change(screen.getByLabelText('Durum'), { target: { value: 'DELIVERY_UNKNOWN' } });
  expect(read).toHaveBeenCalledWith('print-jobs?branchId=%C5%9Fube&status=FAILED&errorCode=DELIVERY_UNKNOWN', 4000);
  fireEvent.click(screen.getByRole('button', { name: 'Fişi göster' }));
  expect(screen.getByText('Bar fişi')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('Otomatik tekrar durdu.');
  expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
});
