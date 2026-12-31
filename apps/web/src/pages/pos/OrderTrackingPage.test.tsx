import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { OrderTrackingPage } from './OrderTrackingPage';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const token = 'a'.repeat(112);
const open = (value = token) => render(<MemoryRouter initialEntries={['/siparis-takip#' + value]}><OrderTrackingPage /></MemoryRouter>);

it('kişisel bilgiler olmadan izler, tamamlanınca sorguları keser', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(Response.json({ status: 'PREPARING', name: 'Özel bilgi' }))
    .mockResolvedValueOnce(Response.json({ status: 'COMPLETED' }));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(fetch).toHaveBeenCalledWith('/api/pos/qr/receipt-status', expect.objectContaining({ method: 'POST', credentials: 'omit', body: JSON.stringify({ token }) }));
  expect(screen.getByText('Siparişiniz hazırlanıyor')).toBeVisible();
  expect(screen.queryByText('Özel bilgi')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(60000); });
  expect(screen.getByText('Siparişiniz tamamlandı')).toBeVisible();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/pos/qr/receipt', '/api/pos/qr/receipt-status', '/api/pos/qr/receipt-status']);
});

it('bozuk bağlantıda sunucuya istek göndermez', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  open('bozuk');
  expect(screen.getByRole('alert')).toHaveTextContent('geçersiz');
  expect(fetch).not.toHaveBeenCalled();
});

it('süresi dolan bağlantıda yalnız genel bir uyarı gösterir', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 404 })));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('süresi dolmuş');
});

const bill = {
  fiscal: false, status: 'PAID', business: { name: 'Kıyı', phone: 'gizli' }, branchName: 'Merkez',
  ticketNumber: 42, tableName: 'Teras 1', timezone: 'Europe/Istanbul', currency: 'TRY',
  openedAt: '2026-01-01T10:00:00Z', closedAt: '2026-01-01T11:00:00Z', footer: 'Teşekkürler',
  customerName: 'gizli', staffName: 'gizli', wifi: [{ password: 'gizli' }],
  lines: [
    { name: 'Tatlı', quantity: 0.25, unit: 'kg', unitPrice: 40000, total: 10000, discount: 1000,
      detail: [{ name: 'Fıstıklı', kind: 'OPTION' }], note: 'gizli' },
    { name: 'Çay', quantity: 1, unitPrice: 1000, total: 1000, treat: true, detail: [] },
  ],
  subtotal: 11000, discountTotal: 1000, treatTotal: 1000, serviceCharge: 900, total: 9900,
  taxes: [{ rateBp: 1000, base: 9000, tax: 900 }], payments: [{ name: 'Nakit', amount: 9900, tip: 1200 }],
  paidTotal: 9900, refundedTotal: 0,
};
it('ödenen fişi kişisel alanlar olmadan açar, iade için yeniler ve kodsuz yazdırır', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(bill))
    .mockResolvedValueOnce(Response.json({ ...bill, refundedTotal: 1500 }));
  vi.stubGlobal('fetch', fetch);
  const url = location.href;
  history.replaceState(null, '', '/siparis-takip#' + token);
  const print = vi.fn(() => expect(location.hash).toBe(''));
  vi.stubGlobal('print', print);
  try {
    open();
    expect(await screen.findByText('Mali değeri yoktur')).toBeVisible();
    expect(fetch).toHaveBeenCalledWith('/api/pos/qr/receipt', expect.objectContaining({
      method: 'POST', credentials: 'omit', cache: 'no-store', body: JSON.stringify({ token }),
    }));
    expect(document.body).not.toHaveTextContent(/gizli|İade edilen/);
    expect(document.body).toHaveTextContent(/0,25 kg × .*Fıstıklı/);
    expect(document.body).toHaveTextContent(/İkram.*KDV %10.*Nakit/);
    expect(screen.getByText('Bahşiş').parentElement).toHaveTextContent(/12[,.]00/);
    expect(screen.getByText('Ödenen').parentElement).toHaveTextContent(/99[,.]00/);
    fireEvent.click(screen.getByText('Yazdır / PDF kaydet'));
    expect(print).toHaveBeenCalledOnce();
    expect(location.hash).toBe('#' + token);
    fireEvent.click(screen.getByText('Fişi yenile'));
    expect((await screen.findByText('İade edilen')).parentElement).toHaveTextContent(/15[,.]00/);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally { history.replaceState(null, '', url); }
});

it('kısmen ödenen açık hesapta kalan tutarı yazar; ödenmiş ya da hiç ödenmemiş hesapta yazmaz', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...bill, status: 'OPEN', closedAt: null, paidTotal: 2500 }))
    .mockResolvedValueOnce(Response.json({ ...bill, status: 'OPEN', closedAt: null, payments: [], paidTotal: 0 }))
    .mockResolvedValueOnce(Response.json(bill));
  vi.stubGlobal('fetch', fetch);
  open();
  expect((await screen.findByText('Kalan')).parentElement).toHaveTextContent(/74[,.]00/);
  expect(screen.getByText('Kalan').nextElementSibling).toHaveAttribute('dir', 'ltr');
  for (const paid of [/^Ödenen.*0[,.]00/, /99[,.]00/]) {
    fireEvent.click(screen.getByText('Fişi yenile'));
    await waitFor(() => expect(screen.getByText('Ödenen').parentElement).toHaveTextContent(paid));
    expect(screen.queryByText('Kalan')).toBeNull();
  }
});

it.each([Response.json({}, { status: 500 }), Response.json({ ...bill, fiscal: true }),
  Response.json({ ...bill, total: 1.1 })])('hatalı yanıtta takibe geçmez, tekrar fiş ister', async response => {
  const fetch = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json(bill));
  vi.stubGlobal('fetch', fetch);
  open();
  fireEvent.click(await screen.findByText('Yenile'));
  expect(await screen.findByText('Kıyı')).toBeVisible();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/pos/qr/receipt', '/api/pos/qr/receipt']);
});

it('açık fişi günceller, geçersizleşince eski tutarı kaldırır ve takibe düşmez', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...bill, status: 'OPEN', closedAt: null }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText(/Hesap açık/)).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(45000); });
  expect(screen.queryByText('Kıyı')).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('geçersiz');
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('ödenmiş fişte sorguyu keser ve sadece istendiğinde sipariş takibini açar', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(bill))
    .mockResolvedValueOnce(Response.json({ status: 'PREPARING' }));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(45000); });
  expect(fetch).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Sipariş takibi'));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText('Siparişiniz hazırlanıyor')).toBeVisible();
  expect(screen.getByText('Kıyı')).toBeVisible();
  fireEvent.click(screen.getByText('Takibi gizle'));
  await act(async () => { await vi.advanceTimersByTimeAsync(45000); });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('zaman aşımında izleme uç noktasını denemez', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn((_, { signal }) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason))));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(12001); });
  expect(screen.getByRole('alert')).toHaveTextContent('güncellenemedi');
  expect(fetch).toHaveBeenCalledOnce();
});

it('açık fiş güncellenemezse eski tutarla yazdırmaya izin vermez', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...bill, status: 'OPEN', closedAt: null }))
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(Response.json(bill));
  vi.stubGlobal('fetch', fetch);
  open();
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText('Yazdır / PDF kaydet')).toBeVisible();
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(screen.queryByText('Yazdır / PDF kaydet')).toBeNull();
  expect(screen.queryByText('Toplam')).toBeNull();
  fireEvent.click(screen.getByText('Yenile'));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByText(/Ödendi/)).toBeVisible();
  expect(fetch.mock.calls.every(([url]) => url === '/api/pos/qr/receipt')).toBe(true);
});

it('dijital fişte bileşen ve seçenek adetlerini ürün başına gösterir', async () => {
  const detail = [
    { kind: 'COMPONENT', name: 'Köfte', quantity: 3, group: 'Ana yemek' },
    { kind: 'OPTION', name: 'Sos', quantity: 1.5, group: null },
    { kind: 'PORTION', name: 'Büyük', quantity: 1 },
  ];
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    ...bill, lines: [{ ...bill.lines[0], name: 'Menü', quantity: 2, unit: null, unitPrice: 5000, detail }, bill.lines[1]],
  })));
  open();
  await screen.findByText('Mali değeri yoktur');
  expect(document.body).toHaveTextContent(/2 adet × .*3 × Köfte · 1,5 × Sos · Büyük/);
});

it('geçersiz bileşen miktarını tek adet gibi göstermez', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
    ...bill, lines: [{ ...bill.lines[0], detail: [{ name: 'Çikolata', quantity: -1 }] }],
  })));
  open();
  await screen.findByText(/Durum güncellenemedi|Mali değeri yoktur/);
  expect(screen.queryByText('Yazdır / PDF kaydet')).toBeNull();
  expect(screen.getByText('Yenile')).toBeVisible();
});

const phone = (tag: string) => { const spy = vi.spyOn(navigator, 'languages', 'get').mockReturnValue([tag]); return () => spy.mockRestore(); };

it('dijital fiş ve takip misafirin telefonunun dilinde açılır; ürün adı ve tutar değişmez', async () => {
  const done = phone('de-DE');
  try {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(bill)).mockResolvedValueOnce(Response.json({ status: 'PREPARING' })));
    open();
    expect(await screen.findByText('Kein Steuerbeleg')).toBeVisible();
    expect(document.body).toHaveTextContent(/Digitaler Beleg · Bezahlt/);
    expect(document.body).toHaveTextContent(/Beleg Nr\. 42.*Tatlı.*Aufs Haus.*MwSt\. 10 %.*Bar/);
    expect(document.body).not.toHaveTextContent(/Dijital|Adisyon|Ödenen|Nakit|Matrah|Kapanış/);
    fireEvent.click(screen.getByRole('button', { name: 'Bestellstatus' }));
    expect(await screen.findByText('Ihre Bestellung wird zubereitet')).toBeVisible();
  } finally { done(); }
});

it('Arapça telefonda sayfa sağdan sola akar, geçersiz bağlantı kendi dilinde yazar', () => {
  const done = phone('ar');
  try {
    open('bozuk');
    expect(screen.getByRole('main')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByRole('main')).toHaveAttribute('lang', 'ar');
    expect(screen.getByRole('alert')).toHaveTextContent('رابط');
  } finally { done(); }
});
