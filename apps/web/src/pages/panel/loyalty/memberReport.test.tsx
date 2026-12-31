/** Üye raporu, dönem dökümü, kişisel alanlar ve sadakat kayıtlarının yeni süzgeçleri (docs/sozlesme/uye-raporlari.md). */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { fmtMoney } from '../../../lib/format';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const ID = '77777777-7777-4777-8777-777777777777';
const owner = ownerAccess();
const access = { ...owner, modules: { POS: true, LOYALTY: true }, permissions: { ...owner.permissions, POS_MANAGE: 'ACCOUNT', LOYALTY_MANAGE: 'ACCOUNT', MOBILE_NOTIFY: 'ACCOUNT' } } as MyAccess;
const SECOND = '22222222-2222-4222-8222-222222222222';

const scope = (over: object = {}) => ({
  items: [BRANCH_ID, SECOND].map((branchId, i) => ({ branchId, branchName: ['Kadıköy', 'Moda'][i], businessId: BUSINESS_ID, businessName: 'Kafe', canManage: true })),
  businesses: [{ id: BUSINESS_ID, name: 'Kafe', canManage: true, programActive: true, programType: 'POINTS', programName: 'Puan' }],
  smsEnabled: true, memberReport: true, ...over,
});
const row = (over: object = {}) => ({
  id: ID, name: 'Ayşe Üye', code: '12345678', phone: '0532 123 45 67', visits: 6, receipts: 6, manualVisits: 0, spend: 115000, refunds: 30000, average: 19167, manualSpend: 0,
  earned: 11500, redeemed: 5000, adjusted: 0, expired: 0, balance: 6500, lifetimeVisits: 14, lastVisitAt: '2026-12-20T14:05:00.000Z', ...over,
});
const report = (over: object = {}) => ({
  from: '2026-12-01', to: '2026-12-31', timezone: 'Europe/Istanbul', currency: 'TRY', list: 'all', total: 120, counts: { all: 120, once: 7 },
  sales: { net: 160000, receipts: 9, members: { net: 119000, receipts: 6 }, others: { net: 41000, receipts: 3 } },
  totals: { visits: 7, spend: 119000, manualSpend: 40000, earned: 15900, redeemed: 5000, adjusted: 0, expired: 0 }, items: [row()], ...over,
});
const summary = { from: '2026-12-01', to: '2026-12-31', programType: 'POINTS', programActive: true, totalMembers: 1, newMembers: 0, activeMembers: 1, visits: 1, returningMembers: 0, returnRate: 0, earned: 0, redeemed: 0, redemptions: 0, expired: 0, discountGiven: 0, memberSpend: 0, outstandingBalance: 0, daily: [], topMembers: [] };
const series = {
  memberId: ID, size: 'day', from: '2026-12-01', to: '2026-12-02', currency: 'TRY',
  points: [
    { key: '2026-12-01', from: '2026-12-01', to: '2026-12-01', visits: 2, spend: 8000, manualSpend: 0, earned: 800, redeemed: 0 },
    { key: '2026-12-02', from: '2026-12-02', to: '2026-12-02', visits: 0, spend: 0, manualSpend: 0, earned: 0, redeemed: 0 },
  ],
  totals: { visits: 2, spend: 8000, manualSpend: 0, earned: 800, redeemed: 0 },
};
const base = { ...signedInRoutes(access), 'GET /loyalty/scope': scope(), 'GET /loyalty/report': summary, 'GET /loyalty/member-report': report(), [`GET /loyalty/members/${ID}/series`]: series };
const open = (path: string, extra: Record<string, unknown> = {}) => renderApp(path, { ...signedIn, routes: { ...base, ...extra } });

describe('üye raporu', () => {
  it('çok harcayan, çok gelen ve bir kez gelenleri sunucuda sıralar; süzgeç değişince ilk sayfaya döner', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/rapor');
    await user.click(await screen.findByRole('tab', { name: 'Üye raporu' }));
    const table = await screen.findByRole('table', { name: 'Üye raporu' });
    const last = () => api.find('GET', '/loyalty/member-report').at(-1)!.query;
    expect(last().get('sort')).toBe('spend');
    expect(within(table).getByText(fmtMoney(115000))).toBeVisible();
    expect(screen.getByRole('region', { name: 'Üye olmayanların harcaması' })).toHaveTextContent(fmtMoney(41000));
    // Elle işlenen tutar harcamaya katılmaz; ekran bunu söyler.
    expect(screen.getByText(/kasa cirosunda olmadığı için/)).toHaveTextContent(fmtMoney(40000));

    await user.click(screen.getByRole('button', { name: 'Sonraki' }));
    await waitFor(() => expect(last().get('offset')).toBe('50'));
    await user.click(within(await screen.findByRole('table', { name: 'Üye raporu' })).getByRole('button', { name: 'Ziyaret' }));
    await waitFor(() => expect([last().get('sort'), last().get('dir'), last().get('offset')]).toEqual(['visits', 'desc', '0']));
    await user.click(screen.getByRole('button', { name: 'Bir kez gelenler (7)' }));
    await waitFor(() => expect(last().get('list')).toBe('once'));
  }, 20000);

  it('gelmeyi bırakanlar: sıklığı, gelmediği gün ve aylık harcaması yazar; eski sunucuda seçenek çıkmaz', async () => {
    const user = userEvent.setup();
    const lost = report({ list: 'lost', total: 1, from: '2026-07-05', counts: { all: 120, once: 7, lost: 1 }, totals: { visits: 5, spend: 50000, manualSpend: 0, earned: 0, redeemed: 0, adjusted: 0, expired: 0, monthlySpend: 42900 }, items: [row({ usualGapDays: 7, awayDays: 40, monthlySpend: 42900 })] });
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler', {
      'GET /loyalty/scope': scope({ lostMembers: true }),
      'GET /loyalty/member-report': (r: FakeRequest) => reply(200, r.query.get('list') === 'lost' ? lost : report()),
    });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    const cell = await screen.findByText('7 günde bir');
    const line = cell.closest('tr')!;
    expect(line).toHaveTextContent('40 gün');
    expect(line).toHaveTextContent(fmtMoney(42900));
    expect(line).toHaveTextContent('0532 123 45 67');
    expect(screen.getByRole('region', { name: 'Düzenli gelirken ayda harcadıkları' })).toHaveTextContent(fmtMoney(42900));
    expect(screen.getByRole('button', { name: 'Gelmeyi bırakanlar (1)' })).toBeVisible();
    // Aralık kısaysa söylenir (burada 179 gün).
    expect(screen.getByText(/En az 185 gün seçin/)).toBeVisible();
    // Öteki listelerin sayısı 30 günlüktür; bir yıllık aralıkta yazılmaz.
    expect(screen.getByRole('button', { name: 'Bir kez gelenler' })).toBeVisible();
    const last = () => api.find('GET', '/loyalty/member-report').at(-1)!.query;
    expect([last().get('sort'), last().get('from')]).toEqual(['monthly', null]);
    await user.click(screen.getByRole('button', { name: 'Kaç gündür yok' }));
    await waitFor(() => expect(last().get('sort')).toBe('away'));
    await user.click(screen.getByRole('button', { name: 'Bir kez gelenler' }));
    await waitFor(() => expect([last().get('list'), last().get('sort')]).toEqual(['once', 'spend']));
  }, 20000);

  const lostRoutes = (total = 1) => ({
    'GET /loyalty/scope': scope({ lostMembers: true }),
    'GET /loyalty/member-report': (r: FakeRequest) => {
      if (r.query.get('list') !== 'lost') return reply(200, report());
      const from = Number(r.query.get('offset') ?? 0);
      const n = Math.max(0, Math.min(Number(r.query.get('limit')), total - from));
      const items = Array.from({ length: n }, (_, i) => row({ id: `uye-${from + i}`, name: `Üye ${from + i + 1}`, usualGapDays: 7, awayDays: 40, monthlySpend: 42900 }));
      return reply(200, report({ list: 'lost', total, counts: { all: 120, once: 7, lost: total }, totals: { visits: 5, spend: 50000, manualSpend: 0, earned: 0, redeemed: 0, adjusted: 0, expired: 0, monthlySpend: 42900 }, items }));
    },
    'GET /loyalty/members': { items: [], total: 0 },
  });

  it('yetkisi tek şubede olana düğmeler çıkmaz; liste okunurken başka sayfaya geçen oradan alınmaz', async () => {
    const user = userEvent.setup();
    const limited = { ...access, role: 'MANAGER', permissions: { ...access.permissions, POS_MANAGE: 'BRANCH', MOBILE_NOTIFY: 'BRANCH' } } as unknown as MyAccess;
    open('/panel/sadakat/rapor?gorunum=uyeler', { ...signedInRoutes(limited), ...lostRoutes(3) });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    await screen.findByText('Üye 1');
    expect(screen.queryByRole('button', { name: 'İndirim tanımla' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bildirim hazırla' })).toBeNull();
    cleanup();
    // Bildirim yetkisi geniş, sadakat yetkisi tek şubede: üye seçemez, düğme de çıkmaz.
    const half = { ...limited, permissions: { ...limited.permissions, LOYALTY_MANAGE: 'BRANCH', MOBILE_NOTIFY: 'BUSINESS' } } as unknown as MyAccess;
    open('/panel/sadakat/rapor?gorunum=uyeler', { ...signedInRoutes(half), ...lostRoutes(3) });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    await screen.findByText('Üye 1');
    expect(screen.queryByRole('button', { name: 'Bildirim hazırla' })).toBeNull();
    cleanup();

    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });
    const routes = lostRoutes(3);
    const answer = routes['GET /loyalty/member-report'];
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler', { ...routes, 'GET /loyalty/member-report': async (r: FakeRequest) => { if (r.query.get('limit') === '200') await wait; return answer(r); } });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    await user.click(await screen.findByRole('button', { name: 'Bildirim hazırla' }));
    await waitFor(() => expect(api.find('GET', '/loyalty/member-report').at(-1)!.query.get('limit')).toBe('200'));
    await user.click(screen.getByRole('tab', { name: 'Özet' }));
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 50)); });
    expect(api.find('GET', '/mobile-admin')).toHaveLength(0);
  }, 20000);

  it('gelmeyi bırakanlara indirim: üyeler seçili, müşteri başına bir kez, bir ay geçerli taslak açılır', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler', {
      ...lostRoutes(250),
      'GET /pos/ops/promotions': { business: { id: BUSINESS_ID, name: 'Kafe', timezone: 'Europe/Istanbul' }, promotions: [] },
      'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Kafe' }],
      'GET /pos/menu': { business: { id: BUSINESS_ID, name: 'Kafe', currency: 'TRY' }, canEditCatalog: true, branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }], productCategories: [], categories: [], items: [] },
      'POST /pos/ops/promotions': { id: 'yeni' },
    });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    expect(await screen.findByText(/listenin ilk 200 üyesi/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'İndirim tanımla' }));
    const dialog = await screen.findByRole('dialog', {}, { timeout: 8000 });
    expect(within(dialog).getByDisplayValue('Seni özledik')).toBeVisible();
    expect(within(dialog).getByText(/Seçilen: 200/)).toBeVisible();
    // Oran boş gelir: indirimi işletme yazar, kendiliğinden kaydedilmez.
    expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(0);
    const asked = api.find('GET', '/loyalty/member-report').at(-1)!.query;
    expect([asked.get('limit'), asked.get('offset')]).toEqual(['200', '0']);
    fireEvent.change(within(dialog).getByLabelText(/^Oran/), { target: { value: '15' } });
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    const body = api.find('POST', '/pos/ops/promotions')[0].body as { memberIds: string[]; customerLimit: number; effectValue: number; startsAt: string; endsAt: string };
    expect(body).toMatchObject({ customerLimit: 1, effectValue: 1500 });
    expect(body.memberIds).toHaveLength(200);
    expect(Math.round((Date.parse(body.endsAt) - Date.parse(body.startsAt)) / 86_400_000)).toBe(29); // iki uç da dahil: 30 gün
  }, 30000);

  it('gelmeyi bırakanlara bildirim: müşteri uygulamasında üyeler seçili taslak açılır, gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler', {
      ...lostRoutes(250),
      'GET /mobile-admin': { business: 'Kafe', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], intro: [], articles: [], campaigns: [], permissions: { content: true, notify: true, payment: true, loyalty: true }, features: { selectedMembers: true } },
      'GET /mobile-admin/audience': { members: 5, withDevice: 1 },
      'POST /mobile-admin/audience': { members: 240, withDevice: 90, selected: 250, noConsent: 10 },
    });
    await user.click(await screen.findByRole('button', { name: 'Gelmeyi bırakanlar' }));
    await user.click(await screen.findByRole('button', { name: 'Bildirim hazırla' }));
    await waitFor(() => expect(api.find('POST', '/mobile-admin/audience').at(-1)?.body).toMatchObject({ businessId: BUSINESS_ID }), { timeout: 8000 });
    expect((api.find('POST', '/mobile-admin/audience').at(-1)!.body as { memberIds: string[] }).memberIds).toHaveLength(250);
    expect(screen.getByLabelText(/^Başlık/)).toHaveValue('Seni özledik');
    expect(api.find('POST', '/mobile-admin/campaigns')).toHaveLength(0);
  }, 30000);

  it('eski sunucuda gelmeyi bırakanlar çıkmaz', async () => {
    open('/panel/sadakat/rapor?gorunum=uyeler');
    await screen.findByRole('button', { name: 'Bir kez gelenler (7)' });
    expect(screen.queryByRole('button', { name: /Gelmeyi bırakanlar/ })).toBeNull();
  });

  it('satışları göremeyene üye olmayanların cirosunu ve payı göstermez', async () => {
    open('/panel/sadakat/rapor?gorunum=uyeler', { 'GET /loyalty/member-report': report({ sales: { members: { net: 119000, receipts: 6 } } }) });
    expect(await screen.findByRole('region', { name: 'Üyelerin harcaması' })).toHaveTextContent(fmtMoney(119000));
    expect(screen.queryByRole('region', { name: 'Üye olmayanların harcaması' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Üyelerin cirodaki payı' })).toBeNull();
  });

  it('dönem dökümü raporun aralığını kullanır, boş dönemi tabloya yazmaz', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler');
    await user.click(await screen.findByRole('button', { name: 'Ayşe Üye dönem dökümü' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ayşe Üye' });
    const table = await within(dialog).findByRole('table', { name: 'Dönem dökümü' });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    const q = api.find('GET', `/loyalty/members/${ID}/series`)[0].query;
    expect([q.get('size'), q.get('from'), q.get('to')]).toEqual(['day', '2026-12-01', '2026-12-31']);
    await user.click(within(dialog).getByRole('button', { name: 'Ay' }));
    await waitFor(() => expect(api.find('GET', `/loyalty/members/${ID}/series`).at(-1)!.query.get('size')).toBe('month'));
    expect(within(dialog).getByRole('link', { name: 'Üye kartını aç' })).toHaveAttribute('href', `/panel/sadakat/uyeler?uye=${ID}`);
  }, 20000);

  it('birden çok para biriminde toplam yerine açıklama gösterir; eski sunucuda bölüm yoktur', async () => {
    const { unmount } = open('/panel/sadakat/rapor?gorunum=uyeler', { 'GET /loyalty/member-report': () => reply(409, { statusCode: 409, code: 'MIXED_CURRENCY', message: 'x', currencies: ['EUR', 'TRY'] }) });
    expect(await screen.findByText(/Birden çok para birimi/)).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Üyelerin harcaması' })).toBeNull();
    unmount();
    const { api } = open('/panel/sadakat/rapor?gorunum=uyeler', { 'GET /loyalty/scope': scope({ memberReport: undefined }) });
    expect(await screen.findByRole('region', { name: 'Etkin üye' })).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Üye raporu' })).toBeNull();
    expect(api.find('GET', '/loyalty/member-report')).toHaveLength(0);
  });
});

describe('sadakat hareketleri', () => {
  const list = { total: 1, from: '2026-12-01', to: '2026-12-31', items: [{ id: 't1', memberId: ID, memberName: 'Ayşe Üye', kind: 'REDEEM', points: -2000, amount: 2000, branchId: BRANCH_ID, branchName: 'Kadıköy', fromSale: true, verifiedBy: 'CARD', note: null, reversed: false, createdByName: null, createdAt: '2026-12-20T10:00:00Z', source: 'GIFT', ticketNumber: 12, items: [{ name: 'Çay', quantity: 1, total: 0 }] }] };

  it('kaynağa göre süzer; eski sunucuda süzgeç yoktur', async () => {
    const user = userEvent.setup();
    const { api, unmount } = open('/panel/sadakat/hareketler', { 'GET /loyalty/transactions': list });
    expect(await screen.findByText('Kullanım · Hediye #12 · Kart kodu')).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Kaynak' }));
    await user.click(await screen.findByRole('option', { name: 'Doğum günü' }));
    await waitFor(() => expect(api.find('GET', '/loyalty/transactions').at(-1)!.query.get('source')).toBe('BIRTHDAY'));
    unmount();
    open('/panel/sadakat/hareketler', { 'GET /loyalty/scope': scope({ memberReport: undefined }), 'GET /loyalty/transactions': { ...list, items: [{ ...list.items[0], source: undefined, items: undefined, ticketNumber: undefined }] } });
    expect(await screen.findByText('Kullanım (satıştan) · Kart kodu')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Kaynak' })).toBeNull();
  }, 20000);
});

describe('paket ve kart hareketleri', () => {
  const line = (over: object) => ({ id: 'x', type: 'PACKAGE_SALE', at: '2026-12-20T10:00:00Z', memberId: ID, memberName: 'Ayşe Üye', name: '3 kahve paketi', product: null, quantity: 3, amount: 12000, balanceAfter: null, ticketId: 'f1', ticketNumber: 12, branchId: BRANCH_ID, branchName: 'Kadıköy', byName: 'Ali Kasiyer', note: null, reversed: false, ...over });
  const activity = (over: object = {}) => ({
    total: 60, from: '2026-12-01', to: '2026-12-31', cards: true,
    items: [
      line({ id: 'a', type: 'CARD_SPEND', name: '•••• 4321', quantity: null, amount: -2500, balanceAfter: 7500 }),
      line({ id: 'b', type: 'PACKAGE_USE', product: 'Kahve', quantity: -2, amount: null, byName: null, reversed: true }),
      line({ id: 'c' }),
    ], ...over,
  });
  const on = { 'GET /loyalty/scope': scope({ memberActivity: true }), 'GET /loyalty/transactions': { total: 0, from: '2026-12-01', to: '2026-12-31', items: [] }, 'GET /loyalty/activity': activity() };

  it('ikinci sekmede paket satışı, hak kullanımı ve kart harcaması görünür; türe göre süzülür, sayfalanır', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/hareketler', on);
    await user.click(await screen.findByRole('tab', { name: 'Paket ve hediye kartı' }));
    const table = await screen.findByRole('table', { name: 'Paket ve hediye kartı hareketleri' });
    const [, spend, use, sale] = within(table).getAllByRole('row');
    expect(spend).toHaveTextContent('Harcama');
    expect(spend).toHaveTextContent('•••• 4321');
    expect(spend).toHaveTextContent('−' + fmtMoney(2500));
    expect(use).toHaveTextContent('Paket kullanımı');
    expect(use).toHaveTextContent('Kahve');
    expect(use).toHaveTextContent('−2 hak');
    expect(within(use).getByText('Geri alındı')).toBeVisible();
    expect(sale).toHaveTextContent('+3 hak');
    expect(sale).toHaveTextContent(fmtMoney(12000));
    expect(screen.queryByRole('combobox', { name: 'Kaynak' })).toBeNull();
    const last = () => api.find('GET', '/loyalty/activity').at(-1)!.query;
    await user.click(screen.getByRole('button', { name: 'Sonraki' }));
    await waitFor(() => expect(last().get('offset')).toBe('50'));
    await user.click(screen.getByRole('combobox', { name: 'İşlem' }));
    await user.click(await screen.findByRole('option', { name: 'Paket satışı' }));
    await waitFor(() => expect([last().get('type'), last().get('offset') ?? '0']).toEqual(['PACKAGE_SALE', '0']));
  }, 20000);

  it('üye adıyla aranır: iki sekmede aynı arama, ilk sayfa; tek üye açıkken ve eski sunucuda kutu yoktur', async () => {
    const user = userEvent.setup();
    const search = { ...on, 'GET /loyalty/scope': scope({ memberActivity: true, movementSearch: true }) };
    const { api, unmount } = open('/panel/sadakat/hareketler?gorunum=paket-kart', search);
    await user.click(await screen.findByRole('button', { name: 'Sonraki' }));
    const last = (path: string) => api.find('GET', path).at(-1)!.query;
    await waitFor(() => expect(last('/loyalty/activity').get('offset')).toBe('50'));
    await user.type(screen.getByRole('textbox', { name: 'Üye ara' }), ' ayşe ');
    await waitFor(() => expect([last('/loyalty/activity').get('q'), last('/loyalty/activity').get('offset') ?? '0']).toEqual(['ayşe', '0']));
    await user.click(screen.getByRole('tab', { name: 'Puan' }));
    await waitFor(() => expect(last('/loyalty/transactions').get('q')).toBe('ayşe'));
    unmount();
    const one = open(`/panel/sadakat/hareketler?gorunum=paket-kart&uye=${ID}`, search);
    expect(await screen.findByRole('table', { name: 'Paket ve hediye kartı hareketleri' })).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Üye ara' })).toBeNull();
    one.unmount();
    open('/panel/sadakat/hareketler', on);
    expect(await screen.findByText('Bu aralıkta hareket yok')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Üye ara' })).toBeNull();
  }, 20000);

  it('kart kayıtlarını göremeyene kart türleri sunulmaz; bağlantıyla tek üye açılır; eski sunucuda sekme yoktur', async () => {
    const user = userEvent.setup();
    const { api, unmount } = open(`/panel/sadakat/hareketler?gorunum=paket-kart&uye=${ID}`, { ...on, 'GET /loyalty/activity': activity({ cards: false, total: 1, items: [line({})] }) });
    expect(await screen.findByRole('table', { name: 'Paket ve hediye kartı hareketleri' })).toBeVisible();
    expect(api.find('GET', '/loyalty/activity').at(-1)!.query.get('memberId')).toBe(ID);
    await user.click(screen.getByRole('combobox', { name: 'İşlem' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Hepsi', 'Paket satışı', 'Paket kullanımı']);
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Bütün üyeleri göster' }));
    await waitFor(() => expect(api.find('GET', '/loyalty/activity').at(-1)!.query.get('memberId')).toBeNull());
    unmount();
    const old = open('/panel/sadakat/hareketler?gorunum=paket-kart', { ...on, 'GET /loyalty/scope': scope() });
    expect(await screen.findByText('Bu aralıkta hareket yok')).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Paket ve hediye kartı' })).toBeNull();
    expect(old.api.find('GET', '/loyalty/activity')).toHaveLength(0);
  }, 20000);
});

describe('üyenin kişisel alanları', () => {
  const program = { businessId: BUSINESS_ID, type: 'POINTS', name: 'Puan', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, minSpend: 0, canEdit: true };
  const member = { ...row(), businessId: BUSINESS_ID, hasPhone: true, consentAt: '2026-12-01T09:00:00Z', partyId: null, available: 0, earnedTotal: 0, redeemedTotal: 0, visitCount: 1, expiresAt: null, note: null, archivedAt: null, deleted: false, program, transactions: [] };
  const birthday = { memberId: ID, birthMonth: 5, birthDay: 3, contactConsentAt: null, optedOut: false, hasPhone: true, sends: [] };
  const members = (b: object) => ({
    'GET /loyalty/members': { total: 1, items: [member], searchOnly: false }, [`GET /loyalty/members/${ID}`]: member,
    [`GET /loyalty/members/${ID}/birthday`]: b, [`PUT /loyalty/members/${ID}/birthday`]: b,
  });
  const edit = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Doğum günü ve izni düzenle' }));
    return screen.findByRole('dialog', { name: 'Doğum günü ve iletişim izni' });
  };

  it('üye kartından paket ve kart hareketlerine geçilir', async () => {
    open(`/panel/sadakat/uyeler?uye=${ID}`, { ...members(birthday), 'GET /loyalty/program': program, 'GET /loyalty/scope': scope({ memberActivity: true }) });
    expect(await screen.findByRole('link', { name: 'Paket ve kart hareketleri' })).toHaveAttribute('href', `/panel/sadakat/hareketler?gorunum=paket-kart&uye=${ID}`);
  });

  describe('hediye kartı ve bonus bakiye', () => {
    const GROUP = '88888888-8888-4888-8888-888888888888', CARD = '99999999-9999-4999-8999-999999999999';
    const group = { id: GROUP, name: 'Bonus', branchIds: [], validDays: null, smsRequired: false, dailyAmount: null, archived: false, cards: 0, balance: 0, loaded: 0, granted: 0, spent: 0 };
    const card = { id: CARD, number: '12345678', groupId: GROUP, groupName: 'Bonus', holderName: 'Ayşe Üye', phone: '905321234567', balance: 2500, dailyAmount: null, expiresOn: null, state: 'ACTIVE', blockedReason: null, createdAt: '2026-12-01T09:00:00Z' };
    const money = { ...access, modules: { ...access.modules, FINANCE: true }, permissions: { ...access.permissions, FINANCE_VIEW: 'ACCOUNT', FINANCE_MANAGE: 'ACCOUNT' } } as MyAccess;
    const page = (items: object[]) => ({ items, page: 1, pageSize: 50, total: items.length, canManage: true });
    const routes = (extra: object, canManage = true) => ({ ...signedInRoutes(money), ...members(birthday), 'GET /finance/gift-cards/groups': { items: [group, { ...group, id: CARD, name: 'Günlük yemek', dailyAmount: 1000 }], balance: 0, canManage, smsEnabled: true }, ...extra });

    it('kartı olan üyeye nedenini yazarak bakiye verilir; başkasının kartı gösterilmez', async () => {
      const user = userEvent.setup();
      const { api } = open(`/panel/sadakat/uyeler?uye=${ID}`, routes({
        'GET /finance/gift-cards/cards': page([card, { ...card, id: 'z', number: '55554444', phone: '905321234568', balance: 99900 }]), 'POST /finance/gift-cards/cards/grant': { batchId: 'b', count: 1, amount: 1000 },
      }));
      const box = await screen.findByRole('region', { name: 'Hediye kartı ve bonus bakiye' });
      expect(await within(box).findByText(fmtMoney(2500))).toBeVisible();
      expect(box).not.toHaveTextContent(fmtMoney(99900));
      expect(api.find('GET', '/finance/gift-cards/cards')[0].query.get('q')).toBe('05321234567');
      expect(within(box).queryByRole('button', { name: 'Üyeye kart aç' })).toBeNull();
      await user.click(within(box).getByRole('button', { name: 'Bakiye ver' }));
      const dialog = await screen.findByRole('dialog', { name: /bakiye ver/ });
      await user.type(within(dialog).getByRole('textbox', { name: /Kart başına tutar/ }), '10');
      await user.type(within(dialog).getByRole('textbox', { name: /Neden/ }), 'Doğum günü');
      await user.click(within(dialog).getByRole('button', { name: 'Bakiye ver' }));
      await waitFor(() => expect(api.find('POST', '/finance/gift-cards/cards/grant')[0]?.body).toMatchObject({ groupId: GROUP, cardIds: [CARD], amount: 1000, note: 'Doğum günü' }));
    }, 20000);

    it('kartı olmayan üyeye kart kodu ve telefonuyla kart açılır; bakiye yazılmaz', async () => {
      const user = userEvent.setup();
      let made = false;
      const { api } = open(`/panel/sadakat/uyeler?uye=${ID}`, routes({
        'GET /finance/gift-cards/cards': () => page(made ? [{ ...card, balance: 0 }] : []), 'POST /finance/gift-cards/cards/import': () => { made = true; return { batchId: 'b', count: 1, amount: 0 }; },
      }));
      const box = await screen.findByRole('region', { name: 'Hediye kartı ve bonus bakiye' });
      await user.click(await within(box).findByRole('button', { name: 'Üyeye kart aç' }));
      await waitFor(() => expect(api.find('POST', '/finance/gift-cards/cards/import')[0]?.body).toMatchObject({ groupId: GROUP, cards: [{ number: '12345678', holderName: 'Ayşe Üye', phone: '0532 123 45 67' }] }));
      expect(await within(box).findByRole('button', { name: 'Bakiye ver' })).toBeVisible();
    }, 20000);

    it('finansı göremeyene çıkmaz; yalnız görebilen bakiye veremez', async () => {
      const cards = { 'GET /finance/gift-cards/cards': page([card]) };
      const { unmount } = open(`/panel/sadakat/uyeler?uye=${ID}`, routes(cards, false));
      const box = await screen.findByRole('region', { name: 'Hediye kartı ve bonus bakiye' });
      expect(await within(box).findByText(fmtMoney(2500))).toBeVisible();
      expect(within(box).queryByRole('button')).toBeNull();
      unmount();
      const { api } = open(`/panel/sadakat/uyeler?uye=${ID}`, { ...members(birthday), ...cards });
      expect(await screen.findByRole('button', { name: 'Doğum günü ve izni düzenle' })).toBeVisible();
      expect(screen.queryByRole('region', { name: 'Hediye kartı ve bonus bakiye' })).toBeNull();
      expect(api.find('GET', '/finance/gift-cards/cards')).toHaveLength(0);
    }, 20000);
  });

  it('doğum yılı ve cinsiyet isteğe bağlıdır; geçersiz yıl gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = open(`/panel/sadakat/uyeler?uye=${ID}`, members({ ...birthday, birthYear: 1990, gender: null }));
    const dialog = await edit(user);
    const year = within(dialog).getByLabelText('Doğum yılı');
    await user.clear(year);
    await user.type(year, '1800');
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.clear(year);
    await user.click(within(dialog).getByRole('combobox', { name: 'Cinsiyet' }));
    await user.click(await screen.findByRole('option', { name: 'Kadın' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/loyalty/members/${ID}/birthday`)[0]?.body).toEqual({ birthMonth: 5, birthDay: 3, contactConsent: false, birthYear: null, gender: 'FEMALE' }));
  }, 20000);

  it('eski sunucuda sorulmaz ve gönderilmez', async () => {
    const user = userEvent.setup();
    const { api } = open(`/panel/sadakat/uyeler?uye=${ID}`, members(birthday));
    const dialog = await edit(user);
    expect(within(dialog).queryByLabelText('Doğum yılı')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', `/loyalty/members/${ID}/birthday`)[0]?.body).toEqual({ birthMonth: 5, birthDay: 3, contactConsent: false }));
  }, 20000);
});

describe('kasada sadakat kayıtları', () => {
  const T = '99999999-9999-4999-8999-999999999999';
  const kasa = (over: object = {}) => ({
    'GET /loyalty/program': { businessId: BUSINESS_ID, type: 'POINTS', name: 'Puan', active: true, stampThreshold: 10, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'QR' },
    'GET /pos-admin/loyalty': { items: [], canEdit: true, qr: 'data:image/png;base64,AA==', methods: [], count: 2, balance: 10, qrTopUp: false, ...over },
    'GET /pos-admin/loyalty/records': (r: FakeRequest) => r.query.get('view') === 'products' ? { items: [], total: 0, categories: [] } : {
      items: [{ id: 'h1', name: 'Ayşe Üye', createdAt: '2026-12-20T10:00:00Z', kind: 'REDEEM', status: 'SUCCESS', points: -2000, amount: 2000, source: 'SALE', branchName: 'Moda', ticketId: T, ticketNumber: 12, items: [{ name: 'Kebap', quantity: 2, total: 30000 }] }],
    },
    'GET /pos-admin/loyalty/records/export': 'Ürün\r\n',
    [`GET /pos-admin/loyalty/records/tickets/${T}`]: {
      id: T, number: 12, status: 'PAID', createdAt: '2026-12-20T10:00:00Z', branchName: 'Moda', name: 'Ayşe Üye', total: 36000, refundedTotal: 6000, amount: 4333, productDiscount: 2000, ticketDiscount: 2333,
      items: [{ name: 'Kebap', quantity: 1, total: 30000 }],
      discounts: [{ paymentId: 'p1', type: 'PRODUCT', amount: 2000, net: 2000, products: [{ name: 'Çay', quantity: 1, amount: 2000 }] }, { paymentId: 'p1', type: 'TICKET', amount: 3333, net: 2333, products: [] }],
      movements: [{ id: 'm1', kind: 'REDEEM', source: 'SALE', points: -2000, amount: 2000, reversed: true, createdAt: '2026-12-20T10:00:00Z' }],
    },
  });

  it('kaynak ve şubeye göre süzer, adisyonun dökümünü açar, ürünleri dosyaya aktarır', async () => {
    const user = userEvent.setup();
    const { api } = open('/panel/sadakat/kasa', kasa({ recordFilters: ['branchId', 'source'] }));
    await screen.findByText('2 etkin üye');
    await user.click(screen.getByRole('tab', { name: 'Hareketler' }));
    const table = await screen.findByRole('table', { name: 'Sadakat hareketleri' });
    expect(within(table).getByText('Moda · Kebap × 2')).toBeVisible();
    expect(within(table).getByText(`−${fmtMoney(2000)}`)).toBeVisible();
    await user.click(screen.getByRole('combobox', { name: 'Kaynak' }));
    await user.click(await screen.findByRole('option', { name: 'Hediye' }));
    await user.click(screen.getByRole('combobox', { name: 'Şube' }));
    await user.click(await screen.findByRole('option', { name: 'Moda' }));
    await waitFor(() => {
      const q = api.find('GET', '/pos-admin/loyalty/records').at(-1)!.query;
      expect([q.get('source'), q.get('branchId')]).toEqual(['GIFT', SECOND]);
    });
    await user.click(await screen.findByRole('button', { name: 'Adisyon #12 dökümü' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adisyon #12' });
    expect(within(dialog).getByRole('region', { name: 'Sadakat indirimleri' })).toHaveTextContent(fmtMoney(2333));
    expect(within(dialog).getByRole('region', { name: 'Puan hareketleri' })).toHaveTextContent('Geri alındı');
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('tab', { name: 'Ürünler' }));
    await user.click(await screen.findByRole('button', { name: 'Dışa aktar' }));
    await user.click(await screen.findByRole('menuitem', { name: 'CSV' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/loyalty/records/export')[0]?.query.get('view')).toBe('products'));
    expect(api.find('GET', '/pos-admin/loyalty/records/export')[0].query.has('source')).toBe(false);
  }, 30000);

  it('eski sunucuda yeni süzgeç, sütun ve ürün dosyası yoktur', async () => {
    const user = userEvent.setup();
    open('/panel/sadakat/kasa', kasa());
    await screen.findByText('2 etkin üye');
    await user.click(screen.getByRole('tab', { name: 'Hareketler' }));
    const table = await screen.findByRole('table', { name: 'Sadakat hareketleri' });
    expect(within(table).queryByText(/Moda/)).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Kaynak' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Ürünler' }));
    await screen.findByText(/indirim uygulanmış ürün yok/);
    expect(screen.queryByRole('button', { name: 'Dışa aktar' })).toBeNull();
  }, 20000);
});
