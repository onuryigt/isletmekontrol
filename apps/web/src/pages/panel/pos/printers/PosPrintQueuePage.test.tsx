import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { PosPrintQueuePage } from './PosPrintQueuePage';

const { read, get, post, refresh } = vi.hoisted(() => ({ read: vi.fn(), get: vi.fn(), post: vi.fn(), refresh: vi.fn() }));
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
  names: () => ({ stove: 'Ocak', bar: 'Bar' }),
  useRead: read,
  useSave: () => ({ busy: false, run: async (action: (api: { get: typeof get; post: typeof post }) => Promise<unknown>) => {
    try { return await action({ get, post }); } catch { return undefined; }
  } }),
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

const failed = {
  revision: 'r2', id: 'x', status: 'FAILED', kind: 'KITCHEN', errorCode: 'PAPER_OUT', printerId: 'stove',
  printerName: 'Ocak', nextAttemptAt: null, attempts: 2, maxAttempts: 2, copies: 1,
};
function open(job: object = failed, detail: object = job) {
  get.mockReset().mockResolvedValue(job);
  post.mockReset().mockResolvedValue({});
  refresh.mockReset();
  read.mockImplementation((path: string) => {
    if (path.startsWith('print-jobs?')) return { data: { items: [job] }, refetch: refresh };
    if (path === 'print-jobs/x') return { data: { ...detail, content: 'Pide' } };
    return {};
  });
  const view = render(<PosPrintQueuePage />);
  fireEvent.click(screen.getByRole('button', { name: 'Fişi göster' }));
  return view;
}
const button = (name: string) => screen.getByRole('button', { name });
function retry() {
  fireEvent.click(button('Yeniden dene'));
  const submit = button('Yeniden kuyruğa al');
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Mutfakla doğruladım/ }));
  return submit;
}

it.each([
  { ...failed, errorCode: 'DELIVERY_UNKNOWN' },
  { ...failed, status: 'DISPATCHED' },
  { ...failed, nextAttemptAt: '2026-05-01T12:00:00Z' },
])('teslim belirsizken, gönderim sürerken veya otomatik denemede yeni baskı başlatmaz ($status / $errorCode / $nextAttemptAt)', job => {
  open(job);
  expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Aktar' })).toBeNull();
  if (job.errorCode === 'DELIVERY_UNKNOWN') expect(screen.getByText(/Aynı siparişi tekrar göndermeyin/)).toBeVisible();
  fireEvent.click(button('İptal et'));
  expect(screen.getByText(/Sipariş iptal edilmez/)).toBeVisible();
  expect(button('İptali onayla')).toBeDisabled();
  fireEvent.click(button('Vazgeç'));
  expect(post).not.toHaveBeenCalled();
});

it('mutfak kontrolü sonrası çift dokunuş tek deneme başlatır', async () => {
  open();
  const submit = retry();
  act(() => { submit.click(); submit.click(); });
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/pos/print-jobs/x/retry', { expectedRevision: 'r2' }));
  expect(get).toHaveBeenCalledExactlyOnceWith('/pos/print-jobs/x');
});

it('onay sırasında köprü baskıyı bildirdiyse eski iş gönderilmez', async () => {
  open();
  get.mockResolvedValue({ ...failed, status: 'PRINTED' });
  fireEvent.click(retry());
  expect(await screen.findByText(/Komut gönderilmedi/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  expect(refresh).toHaveBeenCalledOnce();
});

it('yanıt kaybolunca otomatik tekrar etmez ve yeni denemede yeniden onay ister', async () => {
  open();
  post.mockRejectedValue(new Error('Bağlantı kesildi'));
  fireEvent.click(retry());
  expect(await screen.findByText(/İşlem sonucu doğrulanamadı/)).toBeVisible();
  expect(post).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledOnce();
  fireEvent.click(button('Fişi göster'));
  fireEvent.click(button('Yeniden dene'));
  expect(button('Yeniden kuyruğa al')).toBeDisabled();
});

it('liste ile ayrıntı çelişirken deneme ve iptal kapalıdır', () => {
  open(failed, { ...failed, status: 'PRINTED' });
  expect(button('Yeniden dene')).toBeDisabled();
  expect(button('İptal et')).toBeDisabled();
});

it('yedek yazıcıya aktarım da doğrulama ister', async () => {
  open();
  fireEvent.change(screen.getByLabelText('Başka yazıcı'), { target: { value: 'bar' } });
  fireEvent.click(button('Aktar'));
  expect(button('Aktarımı onayla')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button('Aktarımı onayla'));
  await waitFor(() => expect(post).toHaveBeenCalledExactlyOnceWith('/pos/print-jobs/x/reroute', { printerId: 'bar', expectedRevision: 'r2' }));
});
