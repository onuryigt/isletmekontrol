import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyFilters, historyQuery, OrderHistory, type HistoryPage } from './OrderHistory';

const now = new Date(2026, 11, 21, 12);
const row = (id: string, number: number, extra: object = {}) => ({
  id, number, total: 12500, createdAt: '2026-12-20T10:00:00Z', completedAt: '2026-12-20T10:40:00Z', channel: 'GETIR', status: 'DELIVERED', group: 'DONE',
  paymentChannel: 'CASH', collected: true, courier: 'OWN', courierName: 'Kurye A', courierState: 'DELIVERED', externalId: 'GT-1', name: 'Örnek müşteri', ...extra,
});
const page = (extra: Partial<HistoryPage> = {}): HistoryPage => ({
  page: 0, pageSize: 25, total: 2, range: { from: '2026-11-22', to: '2026-12-21' }, timezone: 'Europe/Istanbul', labels: { GETIR: 'Getir', DELIVERY: 'Paket' },
  channels: ['DELIVERY', 'GETIR'], branch: { assign: true }, canFixPayment: true,
  orders: [row('d1', 101), row('d2', 102, { status: 'CANCELLED', group: 'CANCELLED', courierState: 'NONE', channel: 'DELIVERY', name: null })] as HistoryPage['orders'],
  stats: { count: 2, delivered: 1, cancelled: 1, revenue: 12500, averageBasket: 12500, cancelBp: 5000, byChannel: [{ key: 'GETIR', count: 1, revenue: 12500 }], byStatus: [{ key: 'DONE', count: 1, revenue: 12500 }], byPayment: [{ key: 'CASH', count: 2, revenue: 12500 }] },
  ...extra,
});
const detail = {
  id: 'd1', number: 101, total: 12500, orderType: 'DELIVERY', channel: 'GETIR', status: 'DELIVERED', group: 'DONE', paymentChannel: 'CASH', collected: true,
  name: 'Örnek müşteri', courier: 'OWN', shiftId: 's1', shift: { id: 's1', name: 'Kurye A' }, courierState: 'DELIVERED', createdAt: '2026-12-20T10:00:00Z', completedAt: '2026-12-20T10:40:00Z',
  scheduled: false, age: 0, late: false, urgent: false, nextActions: [], reasons: [], timeline: [], lines: [{ name: 'Örnek ürün', quantity: 1, total: 12500 }], canFixPayment: true,
};
function setup(get = vi.fn(async (path: string) => path.startsWith('/history/') ? detail : page())) {
  const post = vi.fn(async () => ({ id: 'd1', paymentChannel: 'CARD' }));
  const download = vi.fn(async () => ({ blob: new Blob(['x']), filename: 'a.xlsx' }));
  render(<OrderHistory api={{ get, post } as never} download={download} />);
  return { get, post, download };
}
const lastPath = (get: ReturnType<typeof vi.fn>) => get.mock.calls.map(c => c[0] as string).filter(p => p.startsWith('/history?')).at(-1)!;

describe('Geçmiş paket siparişleri', () => {
  it('sorgu dizgesi: dönem, çoklu süzgeç ve arama', () => {
    const f = emptyFilters(now);
    expect(historyQuery(f, 0, now)).toBe('from=2026-11-22&to=2026-12-21');
    expect(historyQuery({ ...f, period: 'all', channels: ['GETIR', 'DELIVERY'], status: ['DONE'], courier: ['ROAD'], payment: ['CARD'], q: ' 1234 ' }, 2, now))
      .toBe('all=1&channel=GETIR%2CDELIVERY&status=DONE&courier=ROAD&payment=CARD&q=1234&page=2');
    expect(historyQuery({ ...f, period: 'custom', from: '2026-01-01', to: '2026-01-31' }, 0, now)).toBe('from=2026-01-01&to=2026-01-31');
  });

  it('özet, liste, süzgeç çipleri ve tümünü temizle', async () => {
    const { get } = setup();
    expect(await screen.findByRole('list', { name: 'Geçmiş sipariş listesi' })).toBeVisible();
    const summary = screen.getByLabelText('Geçmiş sipariş özeti');
    expect(within(summary).getByText('%50')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Tüm zamanlar' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Kanal' })).getByRole('button', { name: 'Getir' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Kurye' })).getByRole('button', { name: 'Kurye yolda' }));
    fireEvent.change(screen.getByLabelText('Ara'), { target: { value: '4455' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ara' }));
    await waitFor(() => expect(lastPath(get)).toBe('/history?all=1&channel=GETIR&courier=ROAD&q=4455'));
    expect(screen.getByRole('button', { name: 'Getir' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: /Tümünü temizle \(4\)/ }));
    await waitFor(() => expect(lastPath(get)).toMatch(/^\/history\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/));
    expect(screen.queryByRole('button', { name: /Tümünü temizle/ })).toBeNull();
  });

  it('boş sonuç, hata ve yeniden deneme', async () => {
    const get = vi.fn().mockRejectedValueOnce(new TypeError('ağ')).mockResolvedValue(page({ total: 0, orders: [], stats: { ...page().stats, count: 0 } }));
    setup(get);
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Yeniden dene' }));
    expect(await screen.findByText('Bu aralıkta paket sipariş yok.')).toBeVisible();
    expect(screen.getByRole('button', { name: "Excel'e aktar" })).toBeDisabled();
  });

  it('satırdan ayrıntı ve ödeme atama', async () => {
    const { get, post } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Sipariş 101, Getir, Teslim edildi/ }));
    expect(await screen.findByRole('heading', { name: 'Ödeme atama' })).toBeVisible();
    expect(screen.getByText('Örnek ürün', { exact: false })).toBeVisible();
    const select = screen.getByLabelText('Doğru ödeme yöntemi');
    expect(within(select).queryByRole('option', { name: 'Kapıda nakit' })).toBeNull();
    fireEvent.change(select, { target: { value: 'CARD' } });
    fireEvent.change(screen.getByLabelText('Gerekçe (isteğe bağlı)'), { target: { value: 'Kurye kartla aldı' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ödemeyi düzelt' }));
    expect(await screen.findByText('Ödeme yöntemi Kapıda kart olarak düzeltildi.')).toBeVisible();
    expect(post).toHaveBeenCalledWith('/history/d1/payment', { paymentChannel: 'CARD', reason: 'Kurye kartla aldı' });
    expect(get.mock.calls.filter(c => (c[0] as string).startsWith('/history?')).length).toBeGreaterThanOrEqual(2);
  });

  it("Excel'e aktarma aynı süzgeçleri kullanır", async () => {
    const { download } = setup();
    fireEvent.click(await screen.findByRole('button', { name: "Excel'e aktar" }));
    await waitFor(() => expect(download).toHaveBeenCalledWith(expect.stringMatching(/^from=.*&to=/)));
  });

  it('siparişin teslimat bölgesi ayrıntıda yazar', async () => {
    setup(vi.fn(async (path: string) => path.startsWith('/history/') ? { ...detail, zoneName: 'Yakın', deliveryFee: 2990 } : page()));
    fireEvent.click(await screen.findByRole('button', { name: /Sipariş 101/ }));
    expect(await screen.findByText(/Teslimat bölgesi: Yakın/)).toHaveTextContent('29,90');
  });
});
