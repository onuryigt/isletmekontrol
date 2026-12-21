import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AccountingTransferPage, type View } from './AccountingTransferPage';

const { read, put, post, narrow } = vi.hoisted(() => ({ read: vi.fn(), put: vi.fn(), post: vi.fn(), narrow: { value: false } }));
vi.mock('../KitchenPanel', async (orig) => ({
  ...(await orig<typeof import('../KitchenPanel')>()),
  KitchenPanel: ({ children }: { children: (p: { branchId: string }) => ReactNode }) => children({ branchId: 'sube' }),
  useRead: read,
  useSave: () => ({ busy: false, feedback: null, run: async (action: (api: { put: typeof put; post: typeof post }) => Promise<unknown>) => {
    try { return await action({ put, post }); } catch { return undefined; }
  } }),
}));
vi.mock('../common', () => ({ useNarrow: () => narrow.value }));

const settings = { provider: 'FAKE', apiKeySaved: true, autoHourly: false, transferFrom: '2026-12-01', lastTestAt: null, lastTestOk: null, lastTestMessage: null, lastRunAt: null };
const methods = [{ key: 'm-nakit', name: 'Nakit', kind: 'CASH' }, { key: 'm-kart', name: 'Kredi kartı', kind: 'CARD' }];
const base: View = {
  settings, methods, mappings: [{ methodKey: 'm-nakit', type: 'CASH', targetKind: 'KASA', targetCode: '100.01', targetName: 'Merkez kasa' }],
  missing: ['m-kart'], autoBlockers: ['Eşlenmemiş ödeme yöntemi var: Kredi kartı.', 'Bağlantı testi başarılı olmadan otomatik aktarım açılamaz.'],
  runs: [], transfers: [], counts: {}, liveDrivers: [], fakeAvailable: true, maxAutoAttempts: 24,
};
function serve(view: Partial<View> = {}, previewItems: object[] = []) {
  read.mockImplementation((path: string) => {
    if (path === 'accounting/sube') return { data: { ...base, ...view }, isPending: false, isError: false };
    if (path === 'accounting/sube/preview') return { data: { provider: 'FAKE', items: previewItems }, isPending: false, isError: false };
    return { isPending: false, isError: false };
  });
}
beforeEach(() => { read.mockReset(); put.mockReset().mockResolvedValue({}); post.mockReset().mockResolvedValue({}); narrow.value = false; });

it('yükleniyor ve hata durumlarını gösterir', () => {
  read.mockReturnValue({ isPending: true });
  const { unmount } = render(<AccountingTransferPage />);
  expect(screen.getByRole('status')).toHaveTextContent('yükleniyor');
  unmount();
  read.mockReturnValue({ isPending: false, isError: true, refetch: vi.fn() });
  render(<AccountingTransferPage />);
  expect(screen.getByText('Aktarım ayarları alınamadı.')).toBeVisible();
});

it('gerçek sağlayıcı olmadığını söyler; anahtar geri gösterilmez; eksik eşlemede saatlik anahtar kapalıdır', () => {
  serve();
  render(<AccountingTransferPage />);
  expect(screen.getByText(/Gerçek WEGS, Paraşüt ve WeFact gönderimi henüz yok/)).toBeVisible();
  expect(screen.getByLabelText('API anahtarı')).toHaveValue('');
  expect(screen.getByText(/Kayıtlı anahtar var/)).toBeVisible();
  expect(screen.getByRole('switch', { name: 'Kapalı adisyonları saatte bir aktar' })).toBeDisabled();
  const blockers = screen.getByLabelText('Otomatik aktarım engelleri');
  expect(within(blockers).getByText(/Kredi kartı/)).toBeVisible();
  expect(screen.getByLabelText('Eksik eşleme')).toHaveTextContent('Eşlenmemiş 1 ödeme yöntemi var: Kredi kartı.');
});

it('eşlemede hedef hesabı kaydeder; dar ekranda kart görünümü', async () => {
  narrow.value = true;
  serve();
  render(<AccountingTransferPage />);
  const card = within(screen.getByRole('list', { name: 'Eşleme listesi' })).getByRole('listitem', { name: 'Kredi kartı' });
  fireEvent.mouseDown(within(card).getByLabelText('Aktarım tipi · Kredi kartı'));
  fireEvent.click(await screen.findByRole('option', { name: 'Kredi kartı tahsilat' }));
  fireEvent.change(within(card).getByLabelText('Hesap kodu · Kredi kartı'), { target: { value: '102.01' } });
  expect(screen.queryByLabelText('Eksik eşleme')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Eşlemeyi kaydet' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/accounting/sube/mappings', { mappings: [
    { methodKey: 'm-nakit', type: 'CASH', targetKind: 'KASA', targetCode: '100.01', targetName: 'Merkez kasa' },
    { methodKey: 'm-kart', type: 'CARD', targetKind: 'BANKA', targetCode: '102.01', targetName: null },
  ] }));
});

it('WEGS seçilince canlı bağlantı olmadığını uyarır; yeni anahtarla kaydeder', async () => {
  serve();
  render(<AccountingTransferPage />);
  fireEvent.mouseDown(screen.getByLabelText('Muhasebe programı'));
  fireEvent.click(await screen.findByRole('option', { name: 'WEGS' }));
  expect(screen.getByText(/WEGS için canlı bağlantı yok/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('API anahtarı'), { target: { value: 'yeni-anahtar' } });
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/pos/accounting/sube/settings', { provider: 'WEGS', autoHourly: false, transferFrom: '2026-12-01', apiKey: 'yeni-anahtar' }));
});

it('önizleme kalemleri ve aktarım günlüğünü gösterir; şimdi aktar ucu çağrılır', async () => {
  serve({
    missing: [], autoBlockers: [], counts: { OK: 3, FAILED: 1 },
    runs: [{ id: 'r1', trigger: 'AUTO', provider: 'FAKE', startedAt: '2026-12-20T10:00:00Z', finishedAt: '2026-12-20T10:00:05Z', total: 4, sent: 3, failed: 1, message: '1 kayıt: Eşlemesi eksik ödeme yöntemi: Multinet.' }],
    transfers: [{ id: 't1', ticketNumber: 41, seq: 0, kind: 'SALE', status: 'FAILED', provider: 'FAKE', amount: 2000, externalRef: null, error: 'Eşlemesi eksik ödeme yöntemi: Multinet.', attempts: 2, updatedAt: '2026-12-20T10:00:05Z' }],
  }, [{ ticketId: 'x', ticketNumber: 42, seq: 0, kind: 'SALE', amount: 2000, error: null, attempts: 0,
    items: [{ type: 'CASH', method: 'Nakit', amount: 2000, targetKind: 'KASA', targetCode: '100.01' }], skipped: [] }]);
  render(<AccountingTransferPage />);
  expect(screen.getByRole('switch', { name: 'Kapalı adisyonları saatte bir aktar' })).toBeEnabled();
  expect(screen.getByRole('table', { name: 'Aktarım günlüğü' })).toHaveTextContent('Saatlik');
  expect(screen.getByRole('list', { name: 'Son aktarılan adisyonlar' })).toHaveTextContent('2. deneme');
  fireEvent.click(screen.getByRole('button', { name: 'Aktarılacakları önizle' }));
  expect(screen.getByRole('list', { name: 'Aktarılacak adisyonlar' })).toHaveTextContent('Nakit tahsilat · Nakit → Kasa hesabı 100.01');
  fireEvent.click(screen.getByRole('button', { name: 'Şimdi aktar' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/pos/accounting/sube/run', {}));
});
