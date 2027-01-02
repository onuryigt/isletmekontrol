import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RatingsTab, type RatingList } from './AppRatings';
import { type AppReport, ReportsTab } from './AppReport';

const session = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), download: vi.fn() }, accountId: 'a', user: { id: 'u' }, view: false }));
vi.mock('../../../lib/session', () => ({ useSession: () => session }));
const { get, post, download } = session.api;

const figures = {
  activeMembers: 12, newUsers: 4, installs: 3, notificationsSent: 40, notificationsOpened: 10, storyViews: 80,
  inAppOrders: 5, cancelledOrders: 2, inAppSales: 50000, inAppRefunds: 12000, openOrders: 1, openOrderTotal: 3000, inAppOrderTotal: 41000, giftsRedeemed: 1, ratings: 2,
};
const period = { ...figures, openRate: 0.25, ratingAvg: 4.5 };
const fresh: AppReport = {
  customRange: true, fromDay: '2027-03-01', toDay: '2027-03-30', current: period, previous: { ...period, activeMembers: 10, inAppSales: 20000, inAppRefunds: 0 }, devices: 9,
  daily: [{ ...figures, day: '2027-03-01', activeMembers: 7 }, { ...figures, day: '2027-03-02', activeMembers: 8, inAppSales: 0, inAppRefunds: 5000 }],
  payments: { count: 4, total: 40000, payers: 3, average: 10000, refunds: 1, refundTotal: 5000, net: 35000, pendingRefunds: 1, pendingRefundTotal: 2500 },
  firstSaleStaff: { total: 3, items: [{ membershipId: 'm1', staffName: 'Ayşe Garson', count: 2 }, { membershipId: null, staffName: null, count: 1 }] },
  topContents: [],
};
const { newUsers: _n, cancelledOrders: _c, inAppSales: _s, inAppRefunds: _r, openOrders: _o, openOrderTotal: _t, ...oldPeriod } = period;
const old: AppReport = { current: oldPeriod, previous: oldPeriod, devices: 9, daily: [{ day: '2027-03-01', activeMembers: 7, storyViews: 3, inAppOrders: 1 }], topContents: [] };

const mount = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>,
);
const paths = () => get.mock.calls.map((c) => String(c[0]));

beforeEach(() => { get.mockReset(); post.mockReset().mockResolvedValue({ notified: true }); download.mockReset().mockResolvedValue({ blob: new Blob(['x']), filename: 'rapor.xlsx' }); });

describe('uygulama raporu', () => {
  it('net satışı, tahsilatı, bekleyen iadeyi ve ilk satışı yapan personeli gösterir', async () => {
    get.mockResolvedValue(fresh);
    mount(<ReportsTab businessId="b1" />);
    const sales = within(await screen.findByRole('region', { name: 'Uygulama siparişlerinin satışı' }).catch(() => screen.getByText('Uygulama siparişlerinin satışı').closest('section, .MuiCard-root') as HTMLElement));
    expect(sales.getByText('Net satış').parentElement).toHaveTextContent('380,00');
    expect(sales.getByText(/Henüz ödenmemiş sipariş: 1/)).toHaveTextContent('30,00');
    expect(sales.getByText(/İptal ya da reddedilen sipariş: 2/)).toBeInTheDocument();
    expect(screen.getByText('Net tahsilat').parentElement).toHaveTextContent('350,00');
    expect(screen.getByText(/Bankadan sonucu beklenen iade: 1/)).toHaveTextContent('25,00');
    expect(screen.getByText('Personel yazılmamış')).toBeInTheDocument();
    // İade günü satıştan sonraysa günün neti eksidir; toplam satırı dönemindir, satırların toplamı değil.
    const table = within(screen.getByRole('table', { name: 'Günlük seyir' }));
    expect(table.getByText(/50,00/)).toHaveTextContent(/[-−]/);
    expect(table.getByText('Bütün dönem').closest('tr')).toHaveTextContent(/12.*380,00/);
    expect(paths()).toEqual(['/mobile-admin/reports?businessId=b1&days=30']);
  });

  it('kartlara yüklenen, harcanan ve duran para ile şube şube bahşişi gösterir; hareket yoksa bölümler çıkmaz', async () => {
    get.mockResolvedValue({ ...fresh, prepaid: { loads: 2, loaded: 50000, granted: 0, spent: 20000, balance: 35000, cards: 3 }, tips: { total: 2200, count: 2, branches: [{ branchId: 'x', name: 'Moda', total: 1500, count: 1 }, { branchId: 'y', name: 'Bebek', total: 700, count: 1 }] } });
    const { unmount } = mount(<ReportsTab businessId="b1" />);
    expect((await screen.findByText('Yüklenen (2 yükleme)')).parentElement).toHaveTextContent('500,00');
    expect(screen.getByText('Bugün kartlarda duran (3 kart)').parentElement).toHaveTextContent('350,00');
    expect(screen.queryByText('Bedelsiz verilen')).toBeNull();
    expect(screen.getByText('Moda').parentElement).toHaveTextContent('15,00');
    expect(screen.getByText('2 adisyonda bahşiş bırakıldı.')).toBeInTheDocument();
    unmount();
    get.mockResolvedValue({ ...fresh, prepaid: { loads: 0, loaded: 0, granted: 0, spent: 0, balance: 0, cards: 0 }, tips: { total: 0, count: 0, branches: [] } });
    mount(<ReportsTab businessId="b1" />);
    await screen.findByText('Net tahsilat');
    expect(screen.queryByText('Ön ödemeli ve hediye kart')).toBeNull();
    expect(screen.queryByText('Uygulama siparişlerinde bahşiş')).toBeNull();
  });

  it('kart yüklemelerini ödeme yöntemine göre dönem dönem gösterir; yükleme olmayan gün yazılmaz', async () => {
    const card = { method: 'CARD', label: 'Kredi kartı', loads: 1, amount: 40000 }, cash = { method: 'CASH', label: 'Nakit', loads: 2, amount: 15000 }; // i18n-ignore: test verisi
    const none = [{ method: 'CARD', loads: 0, amount: 0 }, { method: 'CASH', loads: 0, amount: 0 }];
    get.mockResolvedValue({ ...fresh, cardLoads: { methods: [card, cash], groups: [
      { key: '2027-03-01', from: '2027-03-01', to: '2027-03-01', loads: 3, amount: 55000, methods: [card, cash] },
      { key: '2027-03-02', from: '2027-03-02', to: '2027-03-02', loads: 0, amount: 0, methods: none },
    ] } });
    mount(<ReportsTab businessId="b1" />);
    const table = within(await screen.findByRole('table', { name: 'Ödeme yöntemine göre kart yüklemeleri' }));
    expect(table.getAllByRole('row')).toHaveLength(3);
    expect(table.getAllByRole('row')[1]).toHaveTextContent(/400,00 \(1\).*150,00 \(2\).*550,00 \(3\)/);
    expect(table.getByText('Bütün dönem').closest('tr')).toHaveTextContent(/550,00 \(3\)/);
  });

  it('hafta seçilince dönemin günleriyle okur ve dosya aynı dönem ve dağılımla iner', async () => {
    get.mockImplementation((p: string) => Promise.resolve(p.includes('group=') ? { ...fresh, groups: [{ ...figures, key: '2027-03-01', from: '2027-03-01', to: '2027-03-07', ratingAvg: null }] } : fresh));
    mount(<ReportsTab businessId="b1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hafta' }));
    expect(await screen.findByRole('table', { name: 'Haftalık seyir' })).toBeInTheDocument();
    expect(paths()).toContain('/mobile-admin/reports?businessId=b1&from=2027-03-01&to=2027-03-30&group=week');
    fireEvent.click(screen.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(download).toHaveBeenCalledWith('/mobile-admin/reports/export?businessId=b1&from=2027-03-01&to=2027-03-30&group=week&format=xlsx', expect.any(String)));
  });

  it('iki yılı bildiren sunucuda uzun hazır aralıklar ve yıl görünümü çıkar', async () => {
    const wide = { ...fresh, maxDays: 731, toDay: '2027-03-30' };
    get.mockImplementation((p: string) => Promise.resolve(p.includes('group=') ? { ...wide, groups: [
      { ...figures, key: '2025', from: '2025-03-31', to: '2025-12-31', ratingAvg: null }, { ...figures, key: '2026', from: '2026-01-01', to: '2026-12-31', ratingAvg: null },
    ] } : wide));
    mount(<ReportsTab businessId="b1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Yıl' }));
    const table = within(await screen.findByRole('table', { name: 'Yıllık seyir' }));
    // Tam yıl adıyla, dönemin kenarında kalan yıl gün aralığıyla yazılır.
    expect(table.getByRole('cell', { name: '2026' })).toBeInTheDocument();
    expect(table.queryByRole('cell', { name: '2025' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tarih aralığı/ }));
    expect(await screen.findByText('Son 24 ay')).toBeInTheDocument();
    expect(screen.getByText('Son 12 ay')).toBeInTheDocument();
  });

  it('sınırı bildirmeyen sunucuda yıl ve 24 ay seçeneği çıkmaz', async () => {
    get.mockResolvedValue(fresh);
    mount(<ReportsTab businessId="b1" />);
    fireEvent.click(await screen.findByRole('button', { name: /Tarih aralığı/ }));
    expect(await screen.findByText('Son 12 ay')).toBeInTheDocument();
    expect(screen.queryByText('Son 24 ay')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yıl', hidden: true })).toBeNull();
  });

  it('eski sunucuda yalnız gün düğmeleri vardır; tarih, dağılım ve dosya gösterilmez', async () => {
    get.mockResolvedValue(old);
    mount(<ReportsTab businessId="b1" />);
    fireEvent.click(await screen.findByRole('button', { name: '90 gün' }));
    await waitFor(() => expect(paths()).toContain('/mobile-admin/reports?businessId=b1&days=90'));
    expect(await screen.findByRole('table', { name: 'Günlük seyir' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excel indir' })).toBeNull();
    expect(screen.queryByText('Net satış')).toBeNull();
    expect(paths().every((p) => !p.includes('group') && !p.includes('from'))).toBe(true);
  });
});

describe('uygulama değerlendirmeleri', () => {
  const row = { kind: 'ORDER' as const, reply: null, branchName: 'Merkez', createdAt: '2027-03-02T10:00:00Z' };
  const items = [
    { ...row, id: 'r1', stars: 1, comment: 'Soğuktu', memberName: 'Ece', receipt: { receiptNo: 'A-41', ticketNumber: 41, link: '/panel/fisler?fis=s1' } },
    { ...row, id: 'r2', stars: 5, comment: null, memberName: 'Can', receipt: { receiptNo: null, ticketNumber: 42, link: null } },
  ];
  const list: RatingList = { paged: true, average: 4.6, count: 60, distribution: { 1: 10, 5: 50 }, total: 60, items };

  it('yıldız ve şube süzgecini sunucuya gönderir, sayfayı başa alır, fişe bağlar', async () => {
    get.mockResolvedValue(list);
    mount(<RatingsTab businessId="b1" branches={[{ id: 'x', name: 'Merkez' }, { id: 'y', name: 'Sahil' }]} />);
    expect(await screen.findByRole('link', { name: 'Fiş A-41' })).toHaveAttribute('href', '/panel/fisler?fis=s1');
    expect(screen.getByText('Adisyon 42').closest('a')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /next|sonraki/i }));
    await waitFor(() => expect(paths().at(-1)).toContain('page=2'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Yalnız 1-2 yıldız' }));
    await waitFor(() => expect(paths().at(-1)).toBe('/mobile-admin/ratings?businessId=b1&maxStars=2&page=1&pageSize=25'));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sahil' }));
    await waitFor(() => expect(paths().at(-1)).toContain('branchId=y'));
  });

  it('ürün ve servis puanını ayrı gösterir, satırda alınan ürünleri ve bahşişi yazar', async () => {
    get.mockResolvedValue({ ...list, parts: { product: { average: 3.5, count: 12 }, service: { average: 4.8, count: 9 } }, items: [{ ...items[0], productStars: 1, serviceStars: 5, products: ['Çorba', 'Pide'], tip: { amount: 2500, currency: 'TRY' } }, { ...items[1], productStars: null, serviceStars: null, products: [] }] });
    mount(<RatingsTab businessId="b1" />);
    expect(await screen.findByRole('region', { name: 'Ürünlere verilen puan' })).toHaveTextContent('3,5');
    expect(screen.getByRole('region', { name: 'Servise verilen puan' })).toHaveTextContent('4,8');
    expect(screen.getByText('Ürün 1 · Servis 5')).toBeInTheDocument();
    expect(screen.getByText('Çorba, Pide')).toBeInTheDocument();
    expect(screen.getAllByText(/^Bahşiş/).map((e) => e.textContent)).toEqual([expect.stringMatching(/^Bahşiş .*25,00/)]);
  });

  it('düşük puanların fişlerinde öne çıkanı gösterir; az düşük puanda sormaz', async () => {
    const lowScores = { bills: 24, low: 5, products: [{ itemId: 'u2', name: 'Köfte', bills: 8, low: 4 }], hours: [{ from: 21, to: 24, bills: 6, low: 3 }], wait: { low: 34, others: 18 } };
    get.mockImplementation((p: string) => Promise.resolve(p.includes('/causes') ? { days: 90, lowScores } : { ...list, causes: true }));
    const first = mount(<RatingsTab businessId="b1" editItems />);
    const box = await screen.findByRole('region', { name: 'Düşük puanlarda öne çıkanlar' });
    expect(box).toHaveTextContent('Son 90 gün. Puan alan 24 fişin 5 tanesi 1-2 yıldız.');
    expect(within(box).getByRole('link', { name: 'Köfte' })).toHaveAttribute('href', '/panel/satis-ekrani/katalog/urun/u2?isletme=b1');
    expect(box).toHaveTextContent('8 fişin 4 tanesi düşük puan aldı.');
    expect(box).toHaveTextContent('21.00–00.00 arası açılan hesaplar');
    expect(box).toHaveTextContent('düşük puanlı fişlerde 34 dk, ötekilerde 18 dk');
    expect(paths()).toContain('/mobile-admin/ratings/causes?businessId=b1');
    first.unmount();
    get.mockClear();
    get.mockResolvedValue({ ...list, causes: true, distribution: { 1: 2, 5: 58 } });
    mount(<RatingsTab businessId="b1" />);
    await screen.findByRole('link', { name: 'Fiş A-41' });
    expect(paths().filter((p) => p.includes('/causes'))).toEqual([]);
  });

  it('memnun kalmayanların tekrar eden konusu listeyi daraltır; dönem ya da şube değişince seçim kalkar', async () => {
    get.mockResolvedValue({ ...list, topics: { comments: 7, topics: [{ key: 'WAIT', count: 4 }, { key: 'STAFF', count: 3 }] } });
    mount(<RatingsTab businessId="b1" branches={[{ id: 'x', name: 'Merkez' }, { id: 'y', name: 'Sahil' }]} />);
    const box = await screen.findByRole('region', { name: 'Memnun kalmayanlar en çok hangi konuyu yazdı' });
    expect(box).toHaveTextContent('7 yoruma bakıldı');
    fireEvent.click(within(box).getByRole('button', { name: 'Bekleme süresi (4)' }));
    await waitFor(() => expect(paths().at(-1)).toContain('topic=WAIT'));
    expect(screen.getByRole('button', { name: 'Bekleme süresi (4)' })).toHaveAttribute('aria-pressed', 'true');
    // Konu 3 yıldız ve altından sayılır: yıldız süzgeciyle birlikte sayı listeyi tutmazdı, biri ötekini kaldırır.
    const low = screen.getByRole('checkbox', { name: 'Yalnız 1-2 yıldız' });
    fireEvent.click(low);
    await waitFor(() => expect(paths().at(-1)).toContain('maxStars=2'));
    expect(paths().at(-1)).not.toContain('topic');
    fireEvent.click(screen.getByRole('button', { name: 'Garson ve hizmet (3)' }));
    await waitFor(() => expect(paths().at(-1)).toContain('topic=STAFF'));
    expect(paths().at(-1)).not.toContain('maxStars');
    expect(low).not.toBeChecked();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Şube' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sahil' }));
    await waitFor(() => expect(paths().at(-1)).toContain('branchId=y'));
    expect(paths().at(-1)).not.toContain('topic');
  });

  it('eski sunucuda süzgeç göndermez, düşük yıldızı gelen kayıtlardan seçer; yanıt gönderir', async () => {
    get.mockResolvedValue({ average: 3, count: 2, items: items.map(({ receipt: _x, ...r }) => r) });
    mount(<RatingsTab businessId="b1" branches={[{ id: 'x', name: 'Merkez' }, { id: 'y', name: 'Sahil' }]} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Yalnız 1-2 yıldız' }));
    expect(screen.queryByText('Can')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yanıtla' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Yanıt/ }), { target: { value: 'Özür dileriz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/mobile-admin/ratings/r1/reply', { businessId: 'b1', reply: 'Özür dileriz' }));
    expect(new Set(paths())).toEqual(new Set(['/mobile-admin/ratings?businessId=b1']));
  });
});
