import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import ApprovalRoute from '../app/(personel)/satis-onay';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { PosReport } from '../src/screens/manager/pos/Report';
import { approvalLink } from '../src/screens/manager/pos/links';
import { access, fakeFetch, renderWithSession, seedSession } from '../test/helpers';

const now = '2026-01-05T10:15:00.000Z';
const me = { user: { id: 'u', fullName: 'Deneme Yetkili' }, accounts: [{ id: 'acc-1', name: 'Örnek' }] };
const request = {
  id: 'r', amount: 1234, decision: 'PENDING', action: 'WASTE', branchId: 's', summary: 'Zayi istendi',
  requesterName: 'Görevli', canDecide: true, createdAt: now, expiresAt: '2026-01-05T10:17:00.000Z',
  snapshot: {
    number: 71, branchName: 'Şube A', tableName: 'Masa 5', total: 10000, version: 2, discountTotal: 123,
    discountType: 'PERCENT', discountValue: 1200, unitPrice: 1540, reason: 'Hatalı üretim', note: 'Yenilendi',
    lines: [{ id: 'l', name: 'Ürün', quantity: 2, unitPrice: 1200, selected: true }],
    payments: [{ id: 'p', name: 'Nakit', amount: 100, status: 'SUCCESS' }], voids: { count: 4 }, treats: { count: 3 }, suspicious: true,
  },
};
const branches = [{ id: 's', name: 'Şube A', businessId: 'i', businessName: 'Örnek' }];
const base = {
  'GET /me': me, 'GET /me/access': access({ POS_APPROVE: 'BRANCH', SALES_VIEW: 'BRANCH', ATTENDANCE_VIEW: 'BRANCH' }),
  'GET /me/branches': branches, 'GET /notifications': { items: [], unread: 0 },
  'GET /pos-admin/mobile/notices': { sessions: [], orders: [] },
  'GET /pos/approvals': { branches, rows: [request] }, 'POST /pos/approvals/r/decision': {},
};
const dates = { timezone: 'Europe/Istanbul', localFrom: '2026-01-05T00:00', localTo: '2026-01-06T00:00' };
const router = () => require('expo-router').__router as { push: jest.Mock };

beforeEach(async () => {
  await seedSession();
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now));
});
afterEach(() => { jest.restoreAllMocks(); });

it('F·M-01/01–11,13–24,30,34–35,39–40 · listeden karta, çekerek yenileme ve iki aşamalı ret', async () => {
  const f = fakeFetch(base);
  await renderWithSession(<ApprovalRoute />, f.impl);
  await screen.findByText('Bekleyenler (1)');
  expect(screen.getByText('Bekliyor')).toBeTruthy();
  for (const text of [/Zayi ·/, /Şube A · Masa 5 · #71/, /Görevli ·/, /Kalan süre · 2 dk/, /Zayi istendi/]) expect(screen.getByText(text)).toBeTruthy();
  await act(async () => { screen.getByTestId('screen-scroll').props.refreshControl.props.onRefresh(); });
  await waitFor(() => expect(f.calls.filter(c => c.path === '/pos/approvals').length).toBeGreaterThan(1));
  await fireEvent.press(screen.getByText('Geçmiş'));
  expect(screen.getByText(/Son 30 günde/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Bekleyenler (1)'));
  await fireEvent.press(screen.getByText('Talep ayrıntısı'));
  for (const text of [/Ürün/, /Nakit/, /İstenen indirim %12/, /Yeni fiyat/, /Hatalı üretim · Yenilendi/, /Şüpheli işlem/]) expect(screen.getByText(text)).toBeTruthy();
  await fireEvent.press(screen.getByText('Onayla'));
  await fireEvent.changeText(screen.getByLabelText('Karar notu'), 'a'.repeat(501));
  await fireEvent.press(screen.getByText('Reddet'));
  expect(f.calls.some(c => c.method === 'POST')).toBe(false);
  await fireEvent.press(screen.getByText('Reddetmeyi doğrula'));
  await waitFor(() => expect(f.calls.find(c => c.method === 'POST')).toMatchObject({
    path: '/pos/approvals/r/decision', headers: { 'X-Account-Id': 'acc-1' }, body: { channel: 'APP', decision: 'REJECTED', note: 'a'.repeat(500) },
  }));
});

it('F·M-01/12,19,22 ve D·P1/53 · uygulamadan onay, iade izni ve karar geçmişi', async () => {
  let done = false;
  const f = fakeFetch({ ...base,
    'GET /pos/approvals': () => ({ body: { branches, rows: [{ ...request, action: 'REFUND',
      ...(done && { decision: 'APPROVED', decidedVia: 'APP', decidedAt: now, decisionNote: 'İncelendi', result: 'APPLIED' }) }] } }),
    'POST /pos/approvals/r/decision': () => { done = true; return { body: {} }; },
  });
  await renderWithSession(<ApprovalRoute />, f.impl);
  await fireEvent.press(await screen.findByText('Talep ayrıntısı'));
  await fireEvent.press(screen.getByText('Onayla'));
  await screen.findByText('İade izni verildi');
  expect(screen.getByText(/Yönetici uygulaması.*İncelendi/)).toBeTruthy();
  expect(f.calls.find(c => c.method === 'POST')?.body).toMatchObject({ channel: 'APP', decision: 'APPROVED' });
});

it('puanlı iade talebinde tutar puan dahil yazar, puan ve nakit payı ayrılır', async () => {
  const payments = [{ id: 'n', name: 'Nakit', kind: 'CASH', amount: 2800, status: 'SUCCESS', selected: true, requestedRefund: 834 },
    { id: 'p', name: 'Sadakat', kind: 'LOYALTY', amount: 400, status: 'SUCCESS', selected: true, requestedRefund: 400 }];
  const f = fakeFetch({ ...base, 'GET /pos/approvals': { branches, rows: [{ ...request, action: 'REFUND', snapshot: { ...request.snapshot, payments } }] } });
  await renderWithSession(<ApprovalRoute />, f.impl);
  await fireEvent.press(await screen.findByText('Talep ayrıntısı'));
  expect(screen.getByText(/İade · .*12,34 \(puan dahil\)/)).toBeTruthy();
  expect(screen.getByText(/Sadakat.*Puan olarak dönecek ₺4/)).toBeTruthy();
  expect(screen.getByText(/Nakit.*İade talebi .*8,34/)).toBeTruthy();
});

it('yetkisiz kişi satış onaylarını sorgulamaz', async () => {
  const f = fakeFetch({ ...base, 'GET /me/access': access({}) });
  await renderWithSession(<ApprovalRoute />, f.impl);
  await screen.findByText(/talebe erişilemiyor/);
  expect(f.calls.some(c => c.path === '/pos/approvals')).toBe(false);
});

it('F·M-01/34–35 · başka hesaba ait bağlantıyı açmaz', async () => {
  const params = require('expo-router').useLocalSearchParams as jest.Mock;
  params.mockReturnValue({ hesap: 'acc-2', id: 'r' });
  try {
    const f = fakeFetch(base);
    await renderWithSession(<ApprovalRoute />, f.impl);
    await screen.findByText(/talebe erişilemiyor/);
    expect(f.calls.some(c => c.path === '/pos/approvals')).toBe(false);
  } finally { params.mockReturnValue({}); }
});

it('F·M-01/11–12 · başarısız iade izin rozeti ve karar düğmesi göstermez', async () => {
  const f = fakeFetch({ ...base, 'GET /pos/approvals': { branches, rows: [{ ...request, action: 'REFUND',
    decision: 'APPROVED', result: 'FAILED', failureCode: 'targets_changed', decidedAt: now }] } });
  await renderWithSession(<ApprovalRoute />, f.impl);
  await fireEvent.press(await screen.findByText('Geçmiş'));
  await fireEvent.press(await screen.findByText('Talep ayrıntısı'));
  expect(screen.getByText(/Adisyon değişti/)).toBeTruthy();
  expect(screen.queryByText('İade izni verildi')).toBeNull();
  expect(screen.queryByText('Onayla')).toBeNull();
});

it('F·M-01/36–38 · üç uyarı tercihi bu hesap ve kullanıcı için saklanır', async () => {
  const kinds = ['POS_DRAWER_OPEN', 'POS_DELIVERY', 'SALES_SUSPICIOUS'];
  const f = fakeFetch({ ...base, 'GET /notifications': { unread: 1, items: [{ id: 'n', kind: kinds[2], title: 'Şüpheli kayıt', read: false }] },
    'GET /pos-admin/mobile/notices': { sessions: [{ branchId: 's', openedAt: now }], orders: [{ branchId: 's', count: 2 }] },
  });
  await renderWithSession(<ApprovalRoute />, f.impl);
  await fireEvent.press(await screen.findByText('Bildirim tercihleri'));
  const alerts = [/Kasa açıldı/, /Bekleyen paket 2/, /Şüpheli kayıt/];
  for (const text of alerts) await screen.findByText(text);
  for (const label of ['Kasa açılışı', 'Paket servis', 'Şüpheli işlem']) await fireEvent(screen.getByLabelText(label), 'valueChange', false);
  expect(require('expo-secure-store').__store.get('ik.pos.notices.acc-1.u')).toBe(kinds.join(','));
  for (const text of alerts) expect(screen.queryByText(text)).toBeNull();
});

it('F·M-01/41 · aynı bildirime 3 saniyede bir geçiş, hesaplar bağımsız', async () => {
  const link = approvalLink();
  expect(link('a', 'r', 0)).toBe('/satis-onay?hesap=a&id=r');
  expect(link('a', 'r', 2999)).toBeUndefined();
  expect(link('b', 'r', 2999)).toContain('hesap=b');
  expect(link('a', 'r', 3000)).toBeTruthy();
  const f = fakeFetch({ ...base, 'GET /notifications': { unread: 0, items: [{ id: 'n', read: true, title: 'Talep', createdAt: now, kind: 'POS_APPROVAL', entityId: 'r' }] } });
  await renderWithSession(<NotificationsScreen />, f.impl);
  await fireEvent.press(await screen.findByText('Talep'));
  await fireEvent.press(screen.getByText('Talep'));
  expect(router().push.mock.calls).toEqual([['/satis-onay?hesap=acc-1&id=r']]);
});

const ref = { ticketId: 't', number: 7, currency: 'TRY' };
const sales = {
  ...dates, currency: 'TRY', currencies: ['TRY'], currencyTotals: [{ currency: 'TRY', revenue: 4000, receipts: 2 }], revenue: 4000, receipts: 2, perReceipt: 1.5, cost: { amount: 800, missing: 0, untracked: 0 },
  open: [{ ...ref, at: now, name: 'Salon', staff: 'Görevli', total: 4000, unpaid: 200 }],
  losses: ['İptal', 'Zayi', 'İndirim', 'İkram'].map(kind => ({ ...ref, kind, name: 'Ürün', quantity: 1, at: now, staff: 'Görevli', reason: 'Neden', note: 'Not', total: 300 })),
  lossTotals: [], orders: [{ ...ref, channel: 'Paket', createdAt: now, note: 'Kapıya', status: 'READY', total: 4200 }],
  payments: [{ ...ref, name: 'Puan', staffName: 'Görevli', status: 'SUCCESS', kind: 'STAFF_POINTS', amount: 1200, createdAt: now }],
  breakdowns: { Kanallar: [{ name: 'POS', quantity: 1, total: 4000, percent: 100, currency: 'TRY' }] },
};

it('F·M-02/07–29,30–33,45–47 · dönem, satış, kayıp, paket, personel alımı ve kart geçmişi', async () => {
  const f = fakeFetch({ ...base, 'GET /pos-admin/mobile/s/sales': sales, 'GET /pos-admin/tickets/t': { ticket: {
    number: 7, total: 4000, paidTotal: 3800, remaining: 200, pendingTotal: 0, serviceChargeTotal: 250, lines: [], removed: [],
    discountTotal: 0, promoTotal: 0, treatTotal: 0, payments: [{ id: 'p', status: 'SUCCESS', name: 'Kart', cardLast4: '0123', amount: 3800, createdAt: now }],
  } } });
  await renderWithSession(<PosReport attendance={false} />, f.impl);
  await screen.findByText(/Net ciro/);
  for (const day of ['Dün', 'Bu hafta', 'Bu ay', 'Bugün']) {
    await fireEvent.press(screen.getByText(day));
    await screen.findByText(/Net ciro/);
  }
  await fireEvent.press(screen.getByText('Özel tarih'));
  await fireEvent.changeText(screen.getByLabelText('Başlangıç'), '2026-01-05 12:30');
  await fireEvent.press(screen.getByText('Dönemi uygula'));
  await screen.findByText(/Stok hareketi maliyeti/);
  expect(f.calls.some(c => c.path.includes('from=2026-01-05T12%3A30'))).toBe(true);
  for (const kind of ['İptal', 'Zayi', 'İndirim', 'İkram']) {
    await fireEvent.press(screen.getByText(kind));
    expect(screen.getByText(/Görevli · Neden · Not/)).toBeTruthy();
  }
  await fireEvent.press(screen.getByText('Paketler'));
  expect(screen.getByText(/Hazır.*Kapıya/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Personel alımı'));
  expect(screen.getByText(/Alındı · Görevli/)).toBeTruthy();
  await fireEvent.press(screen.getByText(/#7 · Puan/));
  await fireEvent.press(await screen.findByText('Listeye dön'));
  expect(screen.getByText(/Alındı · Görevli/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Kanallar'));
  expect(screen.getByText(/Pay %100/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Açık adisyonlar'));
  await fireEvent.press(screen.getByText(/#7 · Salon/));
  await screen.findByText(/•••• 0123/);
  for (const text of [/Servis/, /Kart.*Alındı/, /Kalan/, /Ödeme geçmişi/]) expect(screen.getByText(text)).toBeTruthy();
});

it('E·S-05/05–11 · şubede mola, net süre, eksik çıkış ve gecikme', async () => {
  const f = fakeFetch({ ...base, 'GET /pos-admin/mobile/s/attendance': { ...dates, rows: [
    { id: 'v', name: 'Görevli', start: now, minutes: 20, pause: 5, resting: true, late: 2, missing: false },
  ] } });
  await renderWithSession(<PosReport attendance />, f.impl);
  await screen.findByText(/Görevli · Net 20 dk/);
  for (const text of [/13:15.*Çıkış —/, /Molada · 5 dk/, /Geç giriş 2 dk/]) expect(screen.getByText(text)).toBeTruthy();
  expect(f.calls.some(c => c.path.includes('/sales'))).toBe(false);
});

describe('bütün şubelerin toplamı', () => {
  const two = [...branches, { id: 's2', name: 'Şube B', businessId: 'i', businessName: 'Örnek' }];
  const row = (branchId: string, branch: string, revenue: number, currency = 'TRY') => ({
    ...dates, branchId, branch, businessId: 'i', business: 'Örnek', currency, currencies: [currency], revenue, receipts: 2, currencyTotals: [{ currency, revenue, receipts: 2 }],
  });
  const total = (over: object) => ({ accountId: 'acc-1', period: 'today', receipts: 4, currency: 'TRY', currencies: ['TRY'], currencyTotals: [], revenue: 500000,
    branches: [row('s', 'Şube A', 200000), row('s2', 'Şube B', 300000)], ...over });
  const open = async (reply: unknown, more: object = {}) => {
    const f = fakeFetch({ ...base, 'GET /me/branches': two, 'GET /pos-admin/mobile/s/sales': sales, 'GET /pos-admin/mobile/s2/sales': sales, ...(reply ? { 'GET /pos-admin/mobile/total': reply } : {}), ...more });
    await renderWithSession(<PosReport attendance={false} />, f.impl);
    await fireEvent.press(await screen.findByText('Bütün şubeler'));
    return f;
  };

  it('toplam ve şube satırları gelir, satıra dokununca o şube açılır', async () => {
    const f = await open(total({}));
    await screen.findByText('Net ciro ₺5.000');
    expect(screen.getByText('4 fiş · 2 şube')).toBeTruthy();
    await fireEvent.press(screen.getByText('Dün'));
    await waitFor(() => expect(f.calls.some(c => c.path.startsWith('/pos-admin/mobile/total') && c.path.includes('period=yesterday'))).toBe(true));
    await fireEvent.press(await screen.findByLabelText('Şube B, ₺3.000'));
    await waitFor(() => expect(f.calls.some(c => c.path.startsWith('/pos-admin/mobile/s2/sales'))).toBe(true));
  });

  it('iki para birimi toplanmaz, ayrı yazılır', async () => {
    await open(total({ currency: null, revenue: null, currencyTotals: [{ currency: 'EUR', revenue: 20000, receipts: 1 }, { currency: 'TRY', revenue: 150000, receipts: 3 }], branches: [row('s', 'Şube A', 150000), row('s2', 'Şube B', 20000, 'EUR')] }));
    await screen.findByText('Net ciro 200,00 EUR + ₺1.500');
    expect(screen.getByLabelText('Şube B, 200,00 EUR')).toBeTruthy();
  });

  /** Verilen birimdeki şube raporu; ayrıntıya kadar bütün tutarlar o birimde beklenir. */
  const inUnit = (currency: string) => ({ ...sales, currency, currencies: [currency], revenue: 20000, currencyTotals: [{ currency, revenue: 20000, receipts: 2 }],
    ...Object.fromEntries((['open', 'losses', 'orders', 'payments'] as const).map(k => [k, sales[k].map(r => ({ ...r, currency }))])),
    lossTotals: [{ name: 'İptal', quantity: 1, total: 300, percent: 100, currency }], breakdowns: { Kanallar: [{ name: 'POS', quantity: 1, total: 20000, percent: 100, currency }] } });
  const ticket = (currency?: string) => ({ currency, ticket: { number: 7, total: 4000, paidTotal: 3800, remaining: 200, pendingTotal: 0, serviceChargeTotal: 0, removed: [],
    lines: [{ id: 'l', name: 'Ürün', quantity: 1, netTotal: 4000, children: [] }], discountTotal: 0, promoTotal: 0, treatTotal: 0,
    payments: [{ id: 'p', status: 'SUCCESS', name: 'Kart', amount: 3800, createdAt: now, refundedAmount: 100 }] } });
  const euroRow = total({ branches: [row('s', 'Şube A', 150000), row('s2', 'Şube B', 20000, 'EUR')] });

  it('avrolu şubeye dokununca toplam, listeler ve adisyon ayrıntısı avro yazar', async () => {
    await open(euroRow, { 'GET /pos-admin/mobile/s2/sales': inUnit('EUR'), 'GET /pos-admin/tickets/t': ticket('EUR') });
    await fireEvent.press(await screen.findByLabelText('Şube B, 200,00 EUR'));
    await screen.findByText('Net ciro 200,00 EUR');
    expect(screen.getByText(/Stok hareketi maliyeti 8,00 EUR/)).toBeTruthy();
    for (const tab of ['İptal 3,00 EUR', 'Paketler', 'Ödemeler', 'Kanallar', 'Açık adisyonlar']) {
      await fireEvent.press(screen.getByText(tab));
      expect(screen.queryAllByText(/ EUR/).length).toBeGreaterThan(1);
      expect(screen.queryByText(/₺/)).toBeNull();
    }
    await fireEvent.press(screen.getByText(/#7 · Salon · 40,00 EUR/));
    await screen.findByText(/Toplam 40,00 EUR · Ödenen 38,00 EUR/);
    expect(screen.queryByText(/₺/)).toBeNull();
  });

  it('karışık birimli şubede birimler toplanmaz, her satır kendi birimindedir', async () => {
    const parts = [{ currency: 'EUR', revenue: 20000, receipts: 1 }, { currency: 'TRY', revenue: 150000, receipts: 1 }];
    const mixed = { currency: null, currencies: ['EUR', 'TRY'], revenue: null, currencyTotals: parts };
    const group = (unit: string, amount: number) => ({ name: 'POS', quantity: 1, total: amount, percent: 100, currency: unit });
    await open(total({ ...mixed, branches: [row('s', 'Şube A', 1000), { ...row('s2', 'Şube B', 0), ...mixed }] }), { 'GET /pos-admin/mobile/s2/sales': { ...sales, ...mixed, cost: null,
      breakdowns: { Kanallar: [group('EUR', 20000), group('TRY', 150000)] }, lossTotals: ['EUR', 'TRY'].map(unit => ({ ...group(unit, 500), name: 'İptal' })) } });
    await fireEvent.press(await screen.findByLabelText('Şube B, 200,00 EUR + ₺1.500'));
    await screen.findByText('Açık adisyonlar');
    expect(screen.getByText('Net ciro 200,00 EUR + ₺1.500')).toBeTruthy();
    expect(screen.getByText('İptal 5,00 EUR + ₺5')).toBeTruthy();
    await fireEvent.press(screen.getByText('Kanallar'));
    expect(screen.getByText('POS · 200,00 EUR')).toBeTruthy();
    expect(screen.getByText('POS · ₺1.500')).toBeTruthy();
  });

  it('bin liranın üstünde ve eksi tutarda kuruş yuvarlanmaz: toplam, şube, fiş listesi ve ayrıntı', async () => {
    const detail = ticket('TRY');
    Object.assign(detail.ticket, { total: 150075, paidTotal: 100050, remaining: 50025 });
    await open(total({ revenue: 150075, branches: [row('s', 'Şube A', -100025), row('s2', 'Şube B', 250100)] }), {
      'GET /pos-admin/mobile/s/sales': { ...sales, revenue: -100025, open: [{ ...sales.open[0], total: 150075, unpaid: 100050 }] }, 'GET /pos-admin/tickets/t': detail });
    await screen.findByText('Net ciro ₺1.500,75');
    expect(screen.getByLabelText('Şube B, ₺2.501')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('Şube A, -₺1.000,25'));
    await screen.findByText('Net ciro -₺1.000,25');
    await fireEvent.press(screen.getByText('#7 · Salon · ₺1.500,75'));
    await screen.findByText('Toplam ₺1.500,75 · Ödenen ₺1.000,50');
  });

  it('birim gelmezse lira varsayılmaz: satışsız toplam ve eski sunucu yalnız sayı yazar', async () => {
    const none = { currency: null, currencies: [], revenue: 0, receipts: 0, currencyTotals: [] };
    const bare = JSON.parse(JSON.stringify(inUnit('EUR'), (k, v) => k.startsWith('currenc') ? undefined : v));
    await open(total({ ...none, branches: [{ ...row('s', 'Şube A', 0), ...none }, { ...row('s2', 'Şube B', 0), ...none }] }),
      { 'GET /pos-admin/mobile/s2/sales': bare, 'GET /pos-admin/tickets/t': ticket() });
    await screen.findByText('Net ciro 0,00');
    await fireEvent.press(screen.getByLabelText('Şube B, 0,00'));
    await screen.findByText('Net ciro 200,00');
    expect(screen.getByText(/Tutarlar birimsiz yazıldı/)).toBeTruthy();
    await fireEvent.press(screen.getByText(/#7 · Salon · 40,00/));
    await screen.findByText(/Toplam 40,00 · Ödenen 38,00/);
    expect(screen.queryByText(/₺|EUR|TRY/)).toBeNull();
  });

  it('eski sunucuda açıklama yazar', async () => {
    await open(null);
    await screen.findByText(/bu sunucuda henüz yok/);
  });
});
