import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { defaultFilter, type ReceiptDetail, type ReceiptPage } from '../../lib/posD1a';
import { HistoryScreen } from './HistoryScreen';

vi.mock('./FiscalTools', () => ({ FiscalTools: () => null }));
vi.mock('./kds/TerminalKitchen', () => ({
  useStationEvents: () => ({ status: { printers: [{ kind: 'PRINTER' }] }, refresh: vi.fn() }),
}));

it('geçmiş fişine art arda dokununca tek baskı ister ve iş bitince yeniden açar', async () => {
  let finish!: (s: string) => void;
  const pending = new Promise<string>(resolve => { finish = resolve; });
  const onReprint = vi.fn(() => pending);
  const loadDetail = async (id: string) => ({
    id, number: 12, status: 'PAID', ticket: { lines: [], payments: [] },
    priceChanges: [], removedLines: [], events: [], can: { reprint: true },
    paymentDiff: 0, total: 120, productTotal: 120, paymentTotal: 120,
  } as unknown as ReceiptDetail);
  const history = (id: string | null) => <HistoryScreen open filter={defaultFilter(new Date())} detailId={id}
    options={{ tables: [], staff: [], methods: [] }} onFilter={vi.fn()} onDetail={vi.fn()} onClose={vi.fn()}
    load={async () => ({ rows: [], total: 0, summary: { paidCount: 0, total: 0 } } as unknown as ReceiptPage)}
    loadDetail={loadDetail} onReprint={onReprint} />;
  const view = render(history('fis'));
  const button = await screen.findByText('Tekrar yazdır');
  act(() => { button.click(); button.click(); });
  expect(onReprint).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();
  view.rerender(history(null));
  view.rerender(history('diger'));
  await screen.findByText('Tekrar yazdır');
  act(() => { screen.getByText('Tekrar yazdır').click(); });
  expect(onReprint).toHaveBeenNthCalledWith(2, 'diger');
  view.rerender(history('fis'));
  const again = await screen.findByText('Tekrar yazdır');
  act(() => { again.click(); });
  expect(onReprint).toHaveBeenCalledTimes(2);
  await act(async () => { finish('Fiş basıldı.'); });
  expect(again).toBeEnabled();
  expect(screen.getByText('Fiş basıldı.')).toBeVisible();
  await act(async () => { again.click(); });
  expect(onReprint).toHaveBeenNthCalledWith(3, 'fis');
});
