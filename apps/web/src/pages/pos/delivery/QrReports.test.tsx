import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { feedbackCsv, Reports } from './DeliveryPanel';

const report = {
  timezone: 'UTC', range: { from: '2026-01-01', to: '2026-01-30' }, answerSeconds: 40,
  totals: { opens: 10, clicks: 25, sessions: 8, feedback: 2, avgStars: 3, recommendBp: 5000, moods: { GOOD: 1, OK: 0, BAD: 1 }, complaints: 1 },
  categories: [{ name: 'Çorbalar', clicks: 20, shareBp: 8000 }, { name: null, clicks: 5, shareBp: 2000 }],
  hours: [{ hour: 12, opens: 4, clicks: 6, occupancyBp: null, shareBp: 2857 }],
  products: [{ name: 'Mercimek', category: 'Çorbalar', clicks: 20, views: 5, bought: 2, missedBp: 6000 }],
  feedback: [
    { id: 'f1', stars: 5, mood: 'GOOD', recommend: true, comment: 'Harika', createdAt: '2026-01-02T10:00:00Z', table: 'M2', complaint: null },
    { id: 'f2', stars: 1, mood: 'BAD', recommend: false, comment: 'Soğuk; "geç" geldi', createdAt: '2026-01-03T10:00:00Z', table: null, complaint: null },
  ],
};

it('özet kartları, kategori payı ve olumsuz görüş süzgeci', async () => {
  const api = { get: vi.fn().mockResolvedValue(report), post: vi.fn() };
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  expect(await screen.findByLabelText('QR özet')).toHaveTextContent('Menü açılışı10');
  expect(screen.getByText('3 / 5')).toBeVisible();
  expect(screen.getByText('%50')).toBeVisible();
  expect(screen.getByText('Kategorisiz')).toBeVisible();
  expect(screen.getByText('%80')).toBeVisible();
  expect(api.get).toHaveBeenCalledWith('/report');
  fireEvent.click(screen.getByRole('button', { name: 'Olumsuz' }));
  expect(screen.queryByText('Harika')).toBeNull();
  expect(screen.getByText(/Soğuk/)).toBeVisible();
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-01-10' } });
  await waitFor(() => expect(api.get).toHaveBeenCalledWith('/report?from=2026-01-10&to=2026-01-30'));
});

it('görüşü bir kez şikâyete çevirir ve raporu yeniler', async () => {
  const api = { get: vi.fn().mockResolvedValue(report), post: vi.fn() };
  const convert = vi.fn().mockResolvedValue({ id: 'c', created: true });
  render(<MemoryRouter><Reports api={api} convert={convert} /></MemoryRouter>);
  const buttons = await screen.findAllByRole('button', { name: 'Şikâyete çevir' });
  api.get.mockResolvedValue({ ...report, feedback: [report.feedback[0], { ...report.feedback[1], complaint: { id: 'c', number: 3 } }] });
  fireEvent.click(buttons[1]);
  expect(await screen.findByRole('status')).toHaveTextContent('şikâyet kaydına çevrildi');
  expect(convert).toHaveBeenCalledExactlyOnceWith('f2');
  expect(screen.getByRole('link', { name: 'Şikâyet #3' })).toBeVisible();
});

it('CSV ayırıcıyı ve tırnağı kaçırır, Excel için BOM ekler', () => {
  const csv = feedbackCsv(report.feedback, 'UTC');
  expect(csv.startsWith('\uFEFFTarih;Masa;Yıldız')).toBe(true);
  expect(csv).toContain('"Soğuk; ""geç"" geldi"');
  expect(csv).toContain(';M2;5;İyi;Evet;Harika;');
});

it('tarihler değiştiğinde eski raporu, müşteri yorumlarını ve indirmeyi kapatır', async () => {
  const api = { get: vi.fn().mockResolvedValue(report), post: vi.fn() };
  render(<MemoryRouter><Reports api={api}/></MemoryRouter>);
  await screen.findByText('Harika');
  const start = screen.getByLabelText('Başlangıç');
  const end = screen.getByLabelText('Bitiş');
  fireEvent.change(start, { target: { value: '2026-01-08' } });
  expect(screen.queryByText('Harika')).toBeNull();
  expect(await screen.findByText('Raporun tarih aralığı doğrulanamadı.')).toBeVisible();
  expect(screen.queryByText('CSV indir')).toBeNull();
  expect(screen.queryByLabelText('QR özet')).toBeNull();
  api.get.mockResolvedValue({ ...report, range: { from: '2026-01-08', to: '2026-01-15' } });
  fireEvent.change(end, { target: { value: '2026-01-15' } });
  expect(await screen.findByText('CSV indir')).toBeVisible();
  api.get.mockClear();
  fireEvent.change(start, { target: { value: '2026-01-20' } });
  expect(api.get).not.toHaveBeenCalled();
  expect(screen.queryByText('CSV indir')).toBeNull();
  expect(screen.queryByText('Harika')).toBeNull();
});

it('eksik tarih için varsayılan raporu istemez, düzeltildiğinde yalnız seçili dönemi getirir', async () => {
  const api = { get: vi.fn().mockResolvedValue(report), post: vi.fn() };
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Harika');
  const end = screen.getByLabelText('Bitiş');
  fireEvent.change(end, { target: { value: '2026-01-15' } });
  await screen.findByText('Raporun tarih aralığı doğrulanamadı.');
  api.get.mockClear();
  fireEvent.change(end, { target: { value: '' } });
  expect(api.get).not.toHaveBeenCalled();
  expect(screen.queryByText('CSV indir')).toBeNull();
  fireEvent.change(end, { target: { value: '2026-01-30' } });
  expect(await screen.findByText('Harika')).toBeVisible();
  expect(api.get).toHaveBeenCalledExactlyOnceWith('/report?from=2026-01-01&to=2026-01-30');
});

it('tarih silindikten sonra geç gelen rapor eski yorumu ve indirmeyi geri açmaz', async () => {
  let finish!: (value: typeof report) => void;
  const slow = new Promise<typeof report>(resolve => { finish = resolve; });
  const api = { get: vi.fn().mockResolvedValueOnce(report).mockReturnValueOnce(slow), post: vi.fn() };
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Harika');
  const start = screen.getByLabelText('Başlangıç');
  fireEvent.change(start, { target: { value: '2026-01-10' } });
  fireEvent.change(start, { target: { value: '' } });
  await act(async () => { finish({ ...report, range: { ...report.range, from: '2026-01-10' } }); });
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('Harika')).toBeNull();
  expect(screen.queryByText('CSV indir')).toBeNull();
});

it('çok bakılıp az satılan ürün eksikleriyle yazar ve ürün sayfasına götürür; eski sunucuda bölüm yoktur', async () => {
  const looked = [{ itemId: 'u1', name: 'Levrek', views: 80, sold: 6, usual: 40, reasons: ['PHOTO', 'PRICE'], price: 45000, categoryPrice: 20000 }, { itemId: 'u2', name: 'Köfte', views: 40, sold: 5, usual: 20, reasons: [] }];
  const api = { get: vi.fn().mockResolvedValue({ ...report, looked }), post: vi.fn() };
  const view = render(<MemoryRouter><Reports api={api} search="?isletme=b1" /></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Çok bakılıp az satılanlar' });
  expect(box).toHaveTextContent('80 ziyarette bakıldı, 6 satıldı; bu ilgiyle olağanı 40.Fotoğrafı yok. Fiyatı ₺450,00; kategorisinde olağan fiyat ₺200,00.');
  expect(screen.getByRole('link', { name: 'Levrek' })).toHaveAttribute('href', '/panel/satis-ekrani/katalog/urun/u1?isletme=b1');
  expect(box).not.toHaveTextContent('Açıklaması yok');
  view.unmount();
  api.get.mockResolvedValue(report);
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Ürün ilgisi');
  expect(screen.queryByText('Çok bakılıp az satılanlar')).toBeNull();
});

it('düşük puanın hesabı görüşte yazar, öne çıkan ürün ve bekleme gösterilir; eski sunucuda bölüm yoktur', async () => {
  const feedback = [{ id: 'f1', stars: 1, createdAt: '2026-12-20T18:00:00Z', table: 'M4', bill: { number: 41, products: ['Köfte', 'Ayran'], wait: 35 } }, { id: 'f2', stars: 5, createdAt: '2026-12-20T17:00:00Z', table: 'M5', bill: null }];
  const lowScores = { bills: 24, low: 5, products: [{ itemId: 'u2', name: 'Köfte', bills: 8, low: 4 }], hours: [{ from: 21, to: 24, bills: 6, low: 3 }], wait: { low: 34, others: 18 } };
  const api = { get: vi.fn().mockResolvedValue({ ...report, feedback, lowScores }), post: vi.fn() };
  const view = render(<MemoryRouter><Reports api={api} search="?isletme=b1" /></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Düşük puanlarda öne çıkanlar' });
  expect(box).toHaveTextContent('Puan veren 24 hesabın 5 tanesi düşük.');
  expect(box).toHaveTextContent('8 hesabın 4 tanesi düşük puan verdi.');
  expect(box).toHaveTextContent('21.00–00.00 · 6 hesabın 3 tanesi');
  expect(box).toHaveTextContent('düşük puan verenlerde 34 dk, ötekilerde 18 dk');
  expect(screen.getByRole('link', { name: 'Köfte' })).toHaveAttribute('href', '/panel/satis-ekrani/katalog/urun/u2?isletme=b1');
  expect(screen.getAllByText(/^Adisyon #/)).toHaveLength(1);
  expect(screen.getByText(/^Adisyon #41/)).toHaveTextContent('Adisyon #41 · Köfte, Ayran · mutfakta 35 dk');
  view.unmount();
  api.get.mockResolvedValue({ ...report, lowScores: { bills: 24, low: 3, products: [], hours: [], wait: null } });
  const plain = render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  expect(await screen.findByText('Belirgin bir ürün, saat ya da bekleme farkı yok.')).toBeVisible();
  plain.unmount();
  api.get.mockResolvedValue(report);
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Ürün ilgisi');
  expect(screen.queryByText('Düşük puanlarda öne çıkanlar')).toBeNull();
});

it('memnun kalmayanların konuları sayısıyla yazar, dokununca o yorumlar süzülür; eski sunucuda bölüm yoktur', async () => {
  const feedback = [{ id: 'f1', stars: 1, comment: 'Soğuk geldi', topics: ['COLD'], createdAt: '2026-12-20T18:00:00Z' }, { id: 'f2', stars: 5, comment: 'Harika', topics: [], createdAt: '2026-12-20T17:00:00Z' }];
  const api = { get: vi.fn().mockResolvedValue({ ...report, totals: { ...report.totals, feedback: 400 }, feedback, topics: { comments: 7, topics: [{ key: 'COLD', count: 4 }, { key: 'WAIT', count: 3 }] } }), post: vi.fn() };
  const view = render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  const box = within(await screen.findByRole('region', { name: 'Memnun kalmayanlar en çok hangi konuyu yazdı' }));
  expect(box.getByText(/olumsuz 7 yoruma/)).toBeVisible();
  const cold = box.getByRole('button', { name: 'Yemeğin sıcaklığı (4)' });
  expect(box.getByRole('button', { name: 'Bekleme süresi (3)' })).toBeVisible();
  fireEvent.click(cold);
  expect(cold).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Soğuk geldi')).toBeVisible();
  expect(screen.getByText(/Liste yalnız son 2 görüşü taşır/)).toBeVisible();
  expect(screen.queryByText('Harika')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Tümü' }));
  expect(cold).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByText('Harika')).toBeVisible();
  view.unmount();
  api.get.mockResolvedValue({ ...report, feedback: feedback.map(({ topics: _t, ...f }) => f) });
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Harika');
  expect(screen.queryByText('Memnun kalmayanlar en çok hangi konuyu yazdı')).toBeNull();
});

it('önerinin sonucu: kanal, ödenen tutar, ürün payı ve hiç alınmayan; eski sunucuda bölüm yoktur', async () => {
  const offers = { channels: [{ kiosk: false, orders: 200, taken: 46 }, { kiosk: true, orders: 40, taken: 10 }], revenue: 345000, products: [
    { itemId: 'u1', name: 'Kola', shown: 180, taken: 45, revenue: 300000, ignored: false, beside: [] },
    { itemId: 'u2', name: 'Ayran', shown: 60, taken: 0, revenue: 0, ignored: true, beside: [{ itemId: 'u3', name: 'Burger' }] }] };
  const api = { get: vi.fn().mockResolvedValue({ ...report, offers }), post: vi.fn() };
  const view = render(<MemoryRouter><Reports api={api} search="?isletme=b1" /></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Önerilerin sonucu' });
  expect(box).toHaveTextContent('QR menü: öneri gösterilen 200 siparişin 46 tanesinde alındı (%23).');
  expect(box).toHaveTextContent('Kiosk: öneri gösterilen 40 siparişin 10 tanesinde alındı (%25).');
  expect(box).toHaveTextContent('Öneri gösterildikten sonra eklenip ödenen: ₺3.450,00');
  expect(box).toHaveTextContent('180 siparişte gösterildi, 45 siparişte alındı (%25). ₺3.000,00');
  expect(box).toHaveTextContent('Ayran · 60 siparişte gösterildi.');
  expect(screen.getByRole('link', { name: 'Burger' })).toHaveAttribute('href', '/panel/satis-ekrani/katalog/urun/u3?isletme=b1');
  view.unmount();
  api.get.mockResolvedValue(report);
  render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
  await screen.findByText('Ürün ilgisi');
  expect(screen.queryByText('Önerilerin sonucu')).toBeNull();
});

it('karekodu az okutulan masa beklenen açılışla yazar ve kodların indirildiği yere götürür; sorun yoksa bölüm yoktur', async () => {
  const tableCodes = { since: '2026-12-01T09:00:00Z', scans: 90, seated: 140, rare: [{ id: 't4', name: 'M4', area: 'Teras', seated: 40, scans: 2, usual: 22 }] };
  const api = { get: vi.fn().mockResolvedValue({ ...report, tableCodes }), post: vi.fn() };
  const view = render(<MemoryRouter><Reports api={api} search="?isletme=b1" /></MemoryRouter>);
  const box = await screen.findByRole('region', { name: 'Karekodu az okutulan masalar' });
  expect(box).toHaveTextContent('M4 Teras40 hesapta menü 2 kez açıldı; olağanı 22.');
  expect(screen.getByRole('link', { name: 'Masa kodlarını indir' })).toHaveAttribute('href', '/panel/satis-ekrani/paket/menu?isletme=b1');
  view.unmount();
  for (const other of [{ ...report, tableCodes: { ...tableCodes, rare: [] } }, { ...report, tableCodes: null }, report]) {
    api.get.mockResolvedValue(other);
    const plain = render(<MemoryRouter><Reports api={api} /></MemoryRouter>);
    await screen.findByText('Ürün ilgisi');
    expect(screen.queryByText('Karekodu az okutulan masalar')).toBeNull();
    plain.unmount();
  }
});
