import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin } from '../../../lib/pos';
import { draftOf, EMPTY_DRAFT, type PromoDraft, promoBody, promoSummary, PROMO_TEMPLATES, type Promotion, startsInText, weekdaysText, zonedIso, zonedOf } from '../../../lib/posPromos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const PAGE = '/panel/satis-ekrani/promosyonlar';
const CAT_DRINK = '88888888-8888-4888-8888-888888888888';
const CAT_FOOD = '99999999-9999-4999-8999-999999999999';
const ITEM_COLA = '77777777-7777-4777-8777-777777777777';
const ITEM_BURGER = '66666666-6666-4666-8666-666666666666';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const menu = {
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', currency: 'TRY' },
  canEditCatalog: true,
  branches: [{ id: BRANCH_ID, name: 'Kadıköy', editable: true }],
  productCategories: [],
  categories: [
    { id: CAT_DRINK, name: 'İçecekler', color: null, sortOrder: 0, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} },
    { id: CAT_FOOD, name: 'Yemekler', color: null, sortOrder: 1, productCategoryId: null, archived: false, itemCount: 1, parentId: null, showOnPos: true, nameI18n: {} },
  ],
  items: [
    { id: ITEM_COLA, name: 'Kola', menuCategoryId: CAT_DRINK, archived: false },
    { id: ITEM_BURGER, name: 'Burger', menuCategoryId: CAT_FOOD, archived: false },
  ],
} as unknown as MenuAdmin;

const stats = (tickets: number) => ({ tickets, items: tickets * 2, discount: tickets * 1000, revenue: tickets * 25000, avgTicket: tickets ? 25000 : null, avgBasketDiff: tickets ? 3500 : null });

const promo = (over: Partial<Promotion> = {}): Promotion => ({
  id: 'p1',
  name: 'Happy hour',
  description: null,
  active: true,
  priority: 10,
  stackable: false,
  itemIds: [],
  categoryIds: [CAT_DRINK],
  triggerItemIds: [],
  triggerCategoryIds: [],
  triggerQty: 1,
  minSubtotal: null,
  orderTypes: [],
  branchIds: [],
  requireCustomer: false,
  startsAt: null,
  endsAt: null,
  weekdays: [1, 2, 3, 4, 5],
  dailyStart: '17:00',
  dailyEnd: '19:00',
  effectType: 'PERCENT',
  effectValue: 2000,
  buyQty: null,
  payQty: null,
  scope: 'LINE',
  updatedByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-10T09:00:00.000Z',
  createdAt: '2026-12-01T09:00:00.000Z',
  archived: false,
  activeNow: true,
  applyMode: 'AUTO',
  couponCode: null,
  usageLimit: null,
  conditions: null,
  schedule: null,
  status: 'ACTIVE',
  statusLabel: 'Etkin',
  startsInMinutes: null,
  stats: { last30: stats(4), allTime: stats(10) },
  usage: { used: 10, limit: null, left: null },
  endSummary: null,
  ...over,
});

const ACTIVE = [
  promo(),
  promo({
    id: 'p2',
    name: '3 al 2 öde',
    priority: 5,
    activeNow: false,
    status: 'SCHEDULED',
    startsInMinutes: 200,
    weekdays: [],
    dailyStart: null,
    dailyEnd: null,
    categoryIds: [],
    itemIds: [ITEM_COLA],
    effectType: 'BUY_X_PAY_Y',
    effectValue: 0,
    buyQty: 3,
    payQty: 2,
    applyMode: 'COUPON',
    couponCode: 'UCAL',
    usageLimit: 50,
    usage: { used: 12, limit: 50, left: 38 },
    stats: { last30: stats(0), allTime: stats(12) },
  }),
  promo({ id: 'p3', name: 'Kış indirimi', active: false, activeNow: false, status: 'INACTIVE', priority: 0 }),
  promo({ id: 'p5', name: 'Yılbaşı', activeNow: false, status: 'ENDED', priority: -1, endSummary: { tickets: 30, items: 45, discount: 90000, revenue: 600000 } }),
];
const ARCHIVED = [promo({ id: 'p4', name: 'Eski kampanya', archived: true, activeNow: false, status: 'ARCHIVED', archivedAt: '2026-11-01T00:00:00.000Z' })];

const promos = (req?: FakeRequest) => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' },
  promotions: req?.query.get('includeArchived') === 'true' ? [...ACTIVE, ...ARCHIVED] : ACTIVE,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu,
  'GET /pos/ops/promotions': promos,
  ...extra,
});

const names = new Map([
  [CAT_DRINK, 'İçecekler'],
  [ITEM_COLA, 'Kola'],
  [ITEM_BURGER, 'Burger'],
]);

const TZ = 'Europe/Istanbul';

describe('promosyon yardımcıları', () => {
  it('özet metni; sunucunun display alanı varsa dönem ondan', () => {
    const plain = { ...promo(), display: undefined };
    expect(promoSummary(plain, names)).toBe('Hafta içi 17:00–19:00, İçecekler %20');
    expect(promoSummary({ ...plain, weekdays: [], dailyStart: null, dailyEnd: null, categoryIds: [], itemIds: [ITEM_COLA], effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2 }, names)).toBe('Her gün, Kola 3 al 2 öde');
    expect(promoSummary({ ...plain, weekdays: [6, 7], triggerItemIds: [ITEM_BURGER], effectValue: 5000 }, names)).toBe('Hafta sonu 17:00–19:00, İçecekler %50 · Burger alana');
    expect(promoSummary(promo({ startsAt: '2026-12-01T09:00:00.000Z', display: { period: '1 Ara 2026 12:00 → Süresiz', hours: '17:00–19:00', days: 'Pzt, Sal, Çar, Per, Cum' } }), names)).toBe(
      'Pzt, Sal, Çar, Per, Cum 17:00–19:00, İçecekler %20 · 1 Ara 2026 12:00 → Süresiz',
    );
    expect(weekdaysText([1, 3, 5])).toBe('Pzt, Çar, Cum');
    expect(weekdaysText([1, 2, 3, 4, 5, 6, 7])).toBe('Her gün');
    expect(startsInText(45)).toBe('Başlamasına 45 dk');
    expect(startsInText(200)).toBe('Başlamasına 3 sa 20 dk');
    expect(startsInText(4320)).toBe('Başlamasına 3 gün');
  });

  it('sunucuyla aynı denetim mesajları', () => {
    const p = (over: Partial<typeof EMPTY_DRAFT>) => promoBody({ ...EMPTY_DRAFT, name: 'X', effectValue: '10', ...over }, TZ).problem;
    expect(p({ name: ' ' })).toBe('Promosyonun adını yazın.');
    expect(p({ dailyStart: '17:00' })).toBe('Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).');
    expect(p({ dailyStart: '17:00', dailyEnd: '17:00' })).toBe('Günlük saat aralığının başı ve sonu aynı olamaz.');
    expect(p({ dailyStart: '22:00', dailyEnd: '02:00' })).toBeNull();
    expect(p({ startDate: '10.12.2026', endDate: '09.12.2026' })).toBe('Bitiş tarihi başlangıçtan sonra olmalı.');
    // Aynı gün başlayıp biten aralık geçerli.
    expect(p({ startDate: '10.12.2026', endDate: '10.12.2026' })).toBeNull();
    expect(p({ startDate: '31.02.2026' })).toMatch(/GG\.AA\.YYYY/);
    expect(p({ effectValue: '120' })).toMatch(/0 ile 100/);
    expect(p({ effectType: 'BUY_X_PAY_Y', buyQty: '2', payQty: '2' })).toBe('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).');
    expect(p({ effectType: 'FIXED_PRICE', effectValue: '50', scope: 'TICKET' })).toBe('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.');
    expect(p({ minSubtotal: 'abc' })).toMatch(/En az sepet tutarını/);
    expect(p({ applyMode: 'COUPON' })).toBe('Kupon kodunu girin.');
    expect(p({ applyMode: 'COUPON', couponCode: 'AB' })).toMatch(/3–32 karakter/);
    expect(p({ usageLimit: '0' })).toMatch(/Kullanım sınırı/);
    expect(p({ customerLimitMode: 'DAYS', customerLimitDays: '' })).toMatch(/Müşteri başına/);
    expect(p({ effectType: 'CONDITIONS', conditions: [] })).toBe('Kampanyaya en az bir koşul ekleyin.');
    expect(p({ scheduleMode: 'days', days: EMPTY_DRAFT.days.map(() => ({ on: false, start: '', end: '' })) })).toBe('Programda en az bir gün seçin.');
    expect(p({ scheduleMode: 'days', days: EMPTY_DRAFT.days.map((d, i) => (i === 1 ? { on: true, start: '17:00', end: '' } : d)) })).toMatch(/^Salı: saat aralığının iki ucunu/);
    // Kayıtlı promosyon taslağa ve geri aynı gövdeye döner.
    const back = promoBody(draftOf(promo(), TZ), TZ).body!;
    expect(back).toMatchObject({ categoryIds: [CAT_DRINK], weekdays: [1, 2, 3, 4, 5], dailyStart: '17:00', dailyEnd: '19:00', effectType: 'PERCENT', effectValue: 2000, priority: 10, buyQty: null, payQty: null, applyMode: 'AUTO', schedule: null });
  });

  it('tarih ve saat işletmenin saat diliminde; yalnız gün sunucuya gün olarak gider', () => {
    expect(zonedIso('2026-12-13', '17:00', TZ)).toBe('2026-12-13T14:00:00.000Z');
    expect(zonedOf('2026-12-13T14:00:00.000Z', TZ)).toEqual({ date: '2026-12-13', time: '17:00', second: 0 });
    const b = promoBody({ ...EMPTY_DRAFT, name: 'X', effectValue: '10', startDate: '13.12.2026', startTime: '17:30', endDate: '20.12.2026' }, TZ).body!;
    expect(b.startsAt).toBe('2026-12-13T14:30:00.000Z');
    expect(b.endsAt).toBe('2026-12-20');
    // Gün sonu (23:59:59.999) "yalnız gün" olarak okunur; gün başı saat göstermez.
    const d = draftOf(promo({ startsAt: '2026-12-12T21:00:00.000Z', endsAt: '2026-12-20T20:59:59.999Z' }), TZ);
    expect([d.startDate, d.startTime, d.endDate, d.endTime]).toEqual(['13.12.2026', '', '20.12.2026', '']);
  });

  it('haftalık program, kampanya koşulları ve kupon gövdesi', () => {
    const days = EMPTY_DRAFT.days.map((_, i) => (i === 0 ? { on: true, start: '17:00', end: '19:00' } : i === 5 ? { on: true, start: '', end: '' } : { on: false, start: '', end: '' }));
    const b = promoBody({ ...EMPTY_DRAFT, name: 'X', effectValue: '10', scheduleMode: 'days', days, weekdays: [1], dailyStart: '10:00', dailyEnd: '11:00' }, TZ).body!;
    expect(b.schedule).toEqual([
      { weekday: 1, start: '17:00', end: '19:00' },
      { weekday: 6, start: '00:00', end: '00:00' },
    ]);
    expect([b.weekdays, b.dailyStart, b.dailyEnd]).toEqual([[], null, null]);
    const c = promoBody(
      {
        ...EMPTY_DRAFT,
        name: 'Menü',
        effectType: 'CONDITIONS',
        itemIds: [ITEM_COLA],
        conditions: [{ title: 'Burger → içecek', primary: { qty: '2', itemIds: [ITEM_BURGER], categoryIds: [] }, secondary: { qty: '1', itemIds: [], categoryIds: [CAT_DRINK] }, effectType: 'PERCENT', effectValue: '50' }],
        applyMode: 'COUPON',
        couponCode: 'menu-50',
        usageLimit: '100',
      },
      TZ,
    ).body!;
    expect(c).toMatchObject({ effectType: 'CONDITIONS', effectValue: 0, itemIds: [], scope: 'LINE', applyMode: 'COUPON', couponCode: 'MENU-50', usageLimit: 100 });
    expect(c.conditions).toEqual([{ title: 'Burger → içecek', primary: { qty: 2, itemIds: [ITEM_BURGER], categoryIds: [] }, secondary: { qty: 1, itemIds: [], categoryIds: [CAT_DRINK] }, effectType: 'PERCENT', effectValue: 5000 }]);
    // Kayıtlı koşullu promosyon taslağa döner.
    const d = draftOf(promo({ effectType: 'CONDITIONS', effectValue: 0, conditions: c.conditions, schedule: b.schedule }), TZ);
    expect(d.conditions[0]).toMatchObject({ title: 'Burger → içecek', effectValue: '50', primary: { qty: '2' } });
    expect(d.scheduleMode).toBe('days');
    expect(d.days[5]).toEqual({ on: true, start: '', end: '' });
    expect(d.days[1].on).toBe(false);
  });

  it('müşteri başına sınır: tek sefer ya da N günde M kez; kayıttan taslağa döner ve özette yazar', () => {
    const body = (over: Partial<PromoDraft>) => promoBody({ ...EMPTY_DRAFT, name: 'X', effectValue: '10', ...over }, TZ).body!;
    expect(body({})).toMatchObject({ customerLimit: null, customerLimitDays: null });
    expect(body({ customerLimitMode: 'ONCE' })).toMatchObject({ customerLimit: 1, customerLimitDays: null });
    expect(body({ customerLimitMode: 'DAYS', customerLimit: '2', customerLimitDays: '7' })).toMatchObject({ customerLimit: 2, customerLimitDays: 7 });
    expect(draftOf(promo({ customerLimit: 1, customerLimitDays: null }), TZ).customerLimitMode).toBe('ONCE');
    expect(draftOf(promo({ customerLimit: 2, customerLimitDays: 7 }), TZ)).toMatchObject({ customerLimitMode: 'DAYS', customerLimit: '2', customerLimitDays: '7' });
    expect(promoSummary(promo({ customerLimit: 1 }), new Map())).toContain('müşteri başına tek sefer');
    expect(promoSummary(promo({ customerLimit: 2, customerLimitDays: 7 }), new Map())).toContain('müşteri başına 7 günde 2 kez');
  });

  it('şablonlar', () => {
    const now = new Date('2026-12-13T12:00:00Z');
    const timed = PROMO_TEMPLATES.find((t) => t.key === 'timed')!.draft(now);
    expect([timed.startDate, timed.endDate]).toEqual(['13.12.2026', '19.12.2026']);
    const b32 = promoBody(PROMO_TEMPLATES.find((t) => t.key === 'buy3pay2')!.draft()).body!;
    expect(b32).toMatchObject({ effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2, effectValue: 0, scope: 'LINE' });
    expect(PROMO_TEMPLATES.map((t) => t.label)).toEqual(['Happy hour', 'Süreli indirim', 'Kampanya (X alana Y indirimli)', '3 al 2 öde', 'Elle kampanya', 'Kupon']);
    expect(promoBody(PROMO_TEMPLATES.find((t) => t.key === 'coupon')!.draft()).body).toMatchObject({ applyMode: 'COUPON', couponCode: 'HOSGELDIN', usageLimit: 100 });
  });
});

describe('promosyonlar sayfası', () => {
  it('listede durum rozeti, kullanım ve ciro etkisi, bitiş özeti; dönem değişir', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    const list = await screen.findByRole('list', { name: 'Promosyonlar' });
    const hh = within(list).getByRole('listitem', { name: 'Happy hour' });
    expect(within(hh).getByText('Etkin şimdi')).toBeInTheDocument();
    expect(within(hh).getByText('Öncelik 10')).toBeInTheDocument();
    expect(within(hh).getByText('Hafta içi 17:00–19:00, İçecekler %20')).toBeInTheDocument();
    expect(within(hh).getByLabelText('Happy hour kullanımı')).toHaveTextContent('Son 30 gün: 4 adisyon · 8 adet · ₺40,00 indirim · ₺1.000,00 ciro · ort. sepet +₺35,00');
    const b32 = within(list).getByRole('listitem', { name: '3 al 2 öde' });
    expect(b32).toHaveTextContent('Başlamasına 3 sa 20 dk');
    expect(b32).toHaveTextContent('Kupon: UCAL');
    expect(within(b32).getByLabelText('3 al 2 öde kullanımı')).toHaveTextContent('Son 30 gün: kullanılmadı · Kullanım 12 / 50 (38 kaldı)');
    expect(within(list).getByRole('listitem', { name: 'Kış indirimi' })).toHaveTextContent('Pasif');
    const ended = within(list).getByRole('listitem', { name: 'Yılbaşı' });
    expect(ended).toHaveTextContent('Bitti');
    expect(within(ended).getByLabelText('Yılbaşı özeti')).toHaveTextContent('30 adisyon, 45 adet, ₺900,00 indirim, ₺6.000,00 ciro.');
    expect(screen.getByText(/Şu an 1 promosyon geçerli/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tüm zamanlar' }));
    expect(within(hh).getByLabelText('Happy hour kullanımı')).toHaveTextContent('Tüm zamanlar: 10 adisyon');
  });

  it('"Arşivi göster" includeArchived ister; arşivden çıkar PATCH gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'PATCH /pos/ops/promotions/p4': { ok: true } }) });
    await screen.findByRole('list', { name: 'Promosyonlar' });
    expect(screen.queryByRole('listitem', { name: 'Eski kampanya' })).not.toBeInTheDocument();
    expect(api.find('GET', '/pos/ops/promotions')[0].query.has('includeArchived')).toBe(false);
    await user.click(screen.getByLabelText('Arşivi göster'));
    const arch = await screen.findByRole('list', { name: 'Arşivdeki promosyonlar' });
    expect(api.find('GET', '/pos/ops/promotions').some((c) => c.query.get('includeArchived') === 'true')).toBe(true);
    const old = within(arch).getByRole('listitem', { name: 'Eski kampanya' });
    expect(old).toHaveTextContent('Arşivde');
    await user.click(within(old).getByRole('button', { name: 'Eski kampanya promosyonunu arşivden çıkar' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/promotions/p4')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/promotions/p4')[0].body).toEqual({ archived: false });
  });

  it('aktif/pasif anahtarı ve arşivleme tek alanlı PATCH; düzenleme tam PUT', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'PUT /pos/ops/promotions/p1': { ok: true }, 'PATCH /pos/ops/promotions/p1': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Happy hour promosyonunu düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Happy hour promosyonu' });
    const prio = within(dialog).getByRole('textbox', { name: 'Öncelik' });
    await user.clear(prio);
    await user.type(prio, '50');
    await user.click(within(dialog).getByLabelText('Diğer promosyonlarla birleştirilebilir'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/p1')).toHaveLength(1));
    const body = api.find('PUT', '/pos/ops/promotions/p1')[0].body;
    expect(body).toMatchObject({ name: 'Happy hour', priority: 50, stackable: true, categoryIds: [CAT_DRINK], effectType: 'PERCENT', effectValue: 2000, dailyStart: '17:00', applyMode: 'AUTO', couponCode: null, schedule: null });
    expect(body).not.toHaveProperty('archived');

    await user.click(screen.getByRole('switch', { name: 'Happy hour: etkin' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/promotions/p1')).toHaveLength(1));
    expect(api.find('PATCH', '/pos/ops/promotions/p1')[0].body).toEqual({ active: false });

    await user.click(screen.getByRole('button', { name: 'Happy hour promosyonunu arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Promosyonu arşivle' });
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/ops/promotions/p1')).toHaveLength(2));
    expect(api.find('PATCH', '/pos/ops/promotions/p1')[1].body).toEqual({ archived: true });
  });

  it('öncelik sırası klavyeyle taşınır; PUT order ilk = en yüksek', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'PUT /pos/ops/promotions/order': { ok: true, priorities: [] } }) });
    const handle = await screen.findByRole('button', { name: '3 al 2 öde: sırasını değiştir' });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/order')).toHaveLength(1));
    expect(api.find('PUT', '/pos/ops/promotions/order')[0].body).toEqual({ businessId: BUSINESS_ID, ids: ['p2', 'p1', 'p3', 'p5'] });
  });

  it('ayrıntıda günlük kullanım; boş ve hata durumu', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, {
      ...signedIn,
      routes: routes({
        'GET /pos/ops/promotions/p1/summary': {
          business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ },
          promotion: promo({ display: { period: 'Süresiz', hours: '17:00–19:00', days: 'Pzt, Sal, Çar, Per, Cum' } }),
          windowDays: 30,
          days: [
            { date: '2026-12-10', tickets: 3, items: 5, discount: 3000, revenue: 75000 },
            { date: '2026-12-11', tickets: 1, items: 3, discount: 1000, revenue: 25000 },
          ],
        },
        'GET /pos/ops/promotions/p3/summary': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ }, promotion: promo({ id: 'p3' }), windowDays: 30, days: [] },
        'GET /pos/ops/promotions/p5/summary': reply(500, { message: 'Sunucu hatası' }),
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Happy hour günlük kullanım' }));
    const dialog = await screen.findByRole('dialog', { name: 'Happy hour: günlük kullanım' });
    const table = await within(dialog).findByRole('table', { name: 'Günlük kullanım' });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(dialog).toHaveTextContent('Son 30 gün: 4 adisyon, ₺40,00 indirim, ₺1.000,00 ciro.');
    await user.click(within(dialog).getByRole('button', { name: 'Kapat' }));
    await user.click(screen.getByRole('button', { name: 'Kış indirimi günlük kullanım' }));
    expect(await screen.findByText('Son 30 günde kullanılmadı')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kapat' }));
    await user.click(screen.getByRole('button', { name: 'Yılbaşı günlük kullanım' }));
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });

  it('kişiye özel kampanyada üyelerin önceki ve sonraki gelişi; ilk hafta dolmadan hazır olacağı gün', async () => {
    const user = userEvent.setup();
    const base = { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ }, windowDays: 30, days: [] };
    const effect = { from: '2026-12-01', to: '2026-12-14', prevFrom: '2026-11-17', prevTo: '2026-11-30', days: 14, members: 12, fresh: 2, came: 9, cameBefore: 5, visits: 26, visitsBefore: 14, spend: 790000, spendBefore: 420000, discount: 65000, others: { members: 80, visits: 104, visitsBefore: 100 } };
    renderApp(PAGE, { ...signedIn, routes: routes({
      'GET /pos/ops/promotions/p1/summary': { ...base, promotion: promo(), memberEffect: effect },
      'GET /pos/ops/promotions/p3/summary': { ...base, promotion: promo({ id: 'p3' }), memberEffect: { readyOn: '2027-01-08' } },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Happy hour günlük kullanım' }));
    const box = await screen.findByRole('region', { name: 'Seçilen üyeler kampanyadan sonra' });
    const rows = within(box).getAllByRole('row').slice(1).map((r) => r.textContent);
    expect(rows).toEqual(['Gelen üye59', 'Geliş1426', 'Harcanan tutar₺4.200,00₺7.900,00']);
    expect(box).toHaveTextContent('12 üye; kampanyanın ilk 14 günü, öncesindeki 14 günle.');
    expect(box).toHaveTextContent('Bu sürede verilen indirim ₺650,00. Öteki üyelerin gelişi aynı sürede %4 arttı. 2 üye yeni olduğu için karşılaştırılmadı.');
    await user.click(screen.getByRole('button', { name: 'Kapat' }));
    await user.click(screen.getByRole('button', { name: 'Kış indirimi günlük kullanım' }));
    expect(await screen.findByText(/ilk hafta dolunca 8 Oca 2027 günü/)).toBeInTheDocument();
  });

  it('hiç promosyon yokken boş durum; yükleme hatasında tekrar dene', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/promotions': { business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ }, promotions: [] } }) });
    expect(await screen.findByText('Henüz promosyon yok')).toBeInTheDocument();
  });

  it('liste yüklenemezse hata ve tekrar dene', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/promotions': reply(500, { message: 'Sunucu hatası' }) }) });
    expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeInTheDocument();
  });

  it('yüklenirken iskelet', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /pos/ops/promotions': () => new Promise(() => undefined) }) });
    expect(await screen.findByRole('status', { name: 'Promosyonlar yükleniyor' })).toBeInTheDocument();
  });
});

describe('promosyon düzenleyici', { timeout: 30_000 }, () => {
  it('dar ekranda süreli indirim ve örnek sepet tam ekran açılır', async () => {
    const orig = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...orig(query), matches: query.includes('max-width'), media: query })) as typeof window.matchMedia;
    try {
      renderApp(PAGE, { ...signedIn, routes: routes({}) });
      await userEvent.click(await screen.findByRole('button', { name: 'Şablon: Süreli indirim' }));
      const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle: Süreli indirim' });
      expect(dialog).toHaveClass('MuiDialog-paperFullScreen');
      expect(within(dialog).getByLabelText(/^Ad\s*\*?$/)).toHaveValue('Süreli indirim');
      expect(within(dialog).getByRole('combobox', { name: 'Ürün 1' })).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Sepeti dene' })).toBeVisible();
    } finally {
      window.matchMedia = orig;
    }
  });

  it('happy hour şablonu doldurulmuş açılır; kategori seçilip tam gövde gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle: Happy hour' });
    expect(within(dialog).getByLabelText(/^Ad\s*\*?$/)).toHaveValue('Happy hour');
    expect(within(dialog).getByRole('button', { name: 'Pazartesi' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByRole('button', { name: 'Cumartesi' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(dialog).getByLabelText('Saat başlangıcı')).toHaveValue('17:00');
    await user.click(within(dialog).getByRole('combobox', { name: 'Kategoriler' }));
    await user.click(await screen.findByRole('option', { name: 'İçecekler' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cuma' }));
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/promotions')[0].body).toEqual({
      businessId: BUSINESS_ID,
      name: 'Happy hour',
      kind: 'HAPPY_HOUR',
      description: null,
      active: true,
      priority: 0,
      stackable: false,
      itemIds: [],
      categoryIds: [CAT_DRINK],
      triggerItemIds: [],
      triggerCategoryIds: [],
      triggerQty: 1,
      minSubtotal: null,
      orderTypes: [],
      branchIds: [],
      requireCustomer: false,
      startsAt: null,
      endsAt: null,
      weekdays: [1, 2, 3, 4],
      dailyStart: '17:00',
      dailyEnd: '19:00',
      effectType: 'PERCENT',
      effectValue: 2000,
      buyQty: null,
      payQty: null,
      scope: 'LINE',
      applyMode: 'AUTO',
      couponCode: null,
      usageLimit: null,
      customerLimit: null,
      customerLimitDays: null,
      conditions: null,
      schedule: null,
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Promosyon ekle/ })).not.toBeInTheDocument());
  });

  it('kampanya şablonu: tetikleyen ürün ve adet gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Kampanya (X alana Y indirimli)' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Tetikleyenden en az')).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(0);
    expect(await within(dialog).findByText(/Tetikleyen ve indirim uygulanacak/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Tetikleyen ürünler' }));
    await user.click(await screen.findByRole('option', { name: 'Burger' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Ürünler' }));
    await user.click(await screen.findByRole('option', { name: 'Kola' }));
    const qty = within(dialog).getByLabelText('Tetikleyenden en az');
    await user.clear(qty);
    await user.type(qty, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/promotions')[0].body).toMatchObject({ name: 'Kampanya', triggerItemIds: [ITEM_BURGER], triggerQty: 2, itemIds: [ITEM_COLA], effectType: 'PERCENT', effectValue: 5000 });
  });

  it('istemci denetimi gönderimi durdurur; sunucunun mesajı gösterilir; X/Y etiketleri tam', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, {
      ...signedIn,
      routes: routes({ 'POST /pos/ops/promotions': reply(400, { statusCode: 400, code: 'POS_PROMO_INVALID', message: 'Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.' }) }),
    });
    await user.click(await screen.findByRole('button', { name: 'Şablon: 3 al 2 öde' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('combobox', { name: 'Uygulandığı yer' }));
    expect(await screen.findByRole('option', { name: 'Adisyonun toplamına' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    const pay = within(dialog).getByLabelText('Öde (Y)');
    expect(pay.closest('.MuiTextField-root')).toHaveStyle({ width: '140px' });
    await user.clear(pay);
    await user.type(pay, '3');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).')).toBeInTheDocument();
    expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(0);
    await user.clear(pay);
    await user.type(pay, '2');
    await user.type(within(dialog).getByLabelText('Saat başlangıcı'), '2200');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText(/iki ucunu da girin/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Saat bitişi'), '02:00');
    expect(within(dialog).getByText(/Gece yarısını aşıyor/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/ops/promotions')[0].body).toMatchObject({ dailyStart: '22:00', dailyEnd: '02:00', buyQty: 3, payQty: 2 });
  });

  it('kupon: uygulama biçimi, kod (büyük harf) ve kullanım sınırı; tarih/saat işletme saatiyle', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Promosyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle' });
    await user.type(within(dialog).getByLabelText(/^Ad\s*\*?$/), 'Kupon 10');
    await user.click(within(dialog).getByRole('button', { name: 'Kupon kodu' }));
    expect(within(dialog).getByText(/kasiyer kodu girer/)).toBeInTheDocument();
    await user.type(within(dialog).getByRole('textbox', { name: 'Kupon kodu' }), 'yaz-10!');
    expect(within(dialog).getByRole('textbox', { name: 'Kupon kodu' })).toHaveValue('YAZ-10');
    await user.type(within(dialog).getByLabelText('Kullanım sınırı'), '250');
    await user.click(within(dialog).getByRole('combobox', { name: /Müşteri başına/ }));
    await user.click(await screen.findByRole('option', { name: 'Belirli günde belirli kez' }));
    expect(within(dialog).getByText('Müşterisi belli olmayan adisyonda uygulanmaz.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Kaç günde'), { target: { value: '7' } });
    fireEvent.change(within(dialog).getByLabelText('Kaç kez'), { target: { value: '2' } });
    await user.type(within(dialog).getByLabelText('Oran'), '10');
    await user.type(within(dialog).getByLabelText('Başlangıç günü'), '01062030');
    expect(within(dialog).getByLabelText('Başlangıç günü')).toHaveValue('01.06.2030');
    await user.type(within(dialog).getByLabelText('Başlangıç saati'), '0900');
    await user.type(within(dialog).getByLabelText('Bitiş günü'), '30.06.2030');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/promotions')[0].body).toMatchObject({ applyMode: 'COUPON', couponCode: 'YAZ-10', usageLimit: 250, customerLimit: 2, customerLimitDays: 7, effectValue: 1000, startsAt: '2030-06-01T06:00:00.000Z', endsAt: '2030-06-30' });
  });

  it('ücretsiz ürün: tek kullanımlık kupon; ortak kod istemez, ürün seçilmeden gönderilmez', () => {
    const d: PromoDraft = { ...EMPTY_DRAFT, name: 'Bedava kola', applyMode: 'COUPON', couponKind: 'SINGLE', couponCode: 'ESKI', effectType: 'FREE_ITEM' };
    expect(promoBody(d).problem).toBe('Ücretsiz verilecek ürünü seçin.');
    expect(promoBody({ ...d, itemIds: [ITEM_COLA] }).body).toMatchObject({ effectType: 'FREE_ITEM', effectValue: 0, couponKind: 'SINGLE', couponCode: null });
    expect(promoBody({ ...d, itemIds: [ITEM_COLA], applyMode: 'AUTO' }).problem).toBe('Ücretsiz ürün yalnız kupon koduyla verilir.');
    expect(promoBody({ ...d, itemIds: [ITEM_COLA], couponKind: 'SHARED' }).body).toMatchObject({ couponCode: 'ESKI' });
  });

  it('kodlar: üretir, yanıt kaybolursa aynı istekle yeniden dener; süzer, indirir, kullanılmamışı iptal eder', async () => {
    const user = userEvent.setup();
    let failed = false;
    const row = (id: string, status: string, over: object = {}) => ({ id, code: `ABCDE-2345${id}`, status, batchId: 'b1', at: '2026-12-10T09:00:00.000Z', ticketNumber: null, cashier: null, ...over });
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({
      'GET /pos/ops/promotions': { ...promos(), promotions: [promo({ name: 'Broşür', applyMode: 'COUPON', couponKind: 'SINGLE' })] },
      'GET /pos/ops/promotions/p1/coupons': {
        rows: [row('6', 'AVAILABLE'), row('7', 'USED', { ticketNumber: 12, cashier: 'Mine Müdür' })],
        counts: { AVAILABLE: 1, RESERVED: 0, USED: 1, CANCELLED: 0 }, total: 2, page: 1, pageSize: 50, batches: [{ id: 'b1', count: 2, createdAt: '2026-12-10T09:00:00.000Z', createdByName: 'Ayşe' }],
      },
      'POST /pos/ops/promotions/p1/coupons': () => {
        if (!failed) { failed = true; return reply(500, { message: 'Sunucuya ulaşılamadı.' }); }
        return reply(201, { batch: { id: 'b2', count: 250 } });
      },
      'POST /pos/ops/promotions/p1/coupons/cancel': { cancelled: 1 },
      'GET /pos/ops/promotions/p1/coupons/export': reply(200, 'Kod'),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Broşür kodları' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Broşür: kodlar' }));
    expect(await dlg.findByText(/Adisyon 12 · Mine Müdür/)).toBeInTheDocument();
    fireEvent.change(dlg.getByLabelText('Kaç kod'), { target: { value: '10001' } });
    expect(dlg.getByRole('button', { name: 'Kod üret' })).toBeDisabled();
    fireEvent.change(dlg.getByLabelText('Kaç kod'), { target: { value: '250' } });
    await user.click(dlg.getByRole('button', { name: 'Kod üret' }));
    await dlg.findByRole('alert');
    await user.click(dlg.getByRole('button', { name: 'Kod üret' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions/p1/coupons')).toHaveLength(2));
    const [first, second] = api.find('POST', '/pos/ops/promotions/p1/coupons').map((r) => r.body);
    expect(first).toMatchObject({ count: 250, requestId: expect.any(String) });
    expect(second).toEqual(first);
    // Kullanılmış kod seçilemez.
    expect(dlg.getByRole('checkbox', { name: 'ABCDE-23457 kodunu seç' })).toBeDisabled();
    await user.click(dlg.getByRole('checkbox', { name: 'ABCDE-23456 kodunu seç' }));
    await user.click(dlg.getByRole('button', { name: 'Seçilen 1 kodu iptal et' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Kodları iptal et' })).getByRole('button', { name: 'İptal et' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions/p1/coupons/cancel')[0]?.body).toEqual({ ids: ['6'] }));
    await user.click(await dlg.findByRole('button', { name: /^Kullanıldı/ }));
    fireEvent.change(dlg.getByLabelText('Adisyon no'), { target: { value: '12' } });
    fireEvent.change(dlg.getByLabelText('Başlangıç'), { target: { value: '01122026' } });
    await user.click(dlg.getByRole('button', { name: 'Excel indir' }));
    await waitFor(() => expect(api.find('GET', '/pos/ops/promotions/p1/coupons/export')).toHaveLength(1));
    expect(Object.fromEntries(api.find('GET', '/pos/ops/promotions/p1/coupons/export')[0].query)).toEqual({ status: 'USED', ticket: '12', from: '2026-12-01', format: 'xlsx' });
  });

  it('kodların sonucu: kullanılan, tutar, ilk kez gelen ve dönen üye; eski sunucuda sorulmaz', async () => {
    const user = userEvent.setup();
    for (const [results, made, currency, text, total] of [[true, 300, undefined, '300 kodun 42 tanesi kullanıldı (%14).', '₺12.500,00'], [true, 10_000, 'EUR', '10.000 kodun 42 tanesi kullanıldı (%0,42).', '€12.500,00'], [undefined, 300]] as const) {
      const { api, unmount } = renderApp(PAGE, { ...signedIn, routes: routes({
        'GET /pos/ops/promotions': { ...promos(), promotions: [promo({ name: 'Broşür', applyMode: 'COUPON', couponKind: 'SINGLE' })] },
        'GET /pos/ops/promotions/p1/coupons': { rows: [], counts: { AVAILABLE: 258, RESERVED: 0, USED: 42, CANCELLED: 0 }, total: 300, page: 1, pageSize: 50, batches: [{ id: 'b1', count: 300, createdAt: '2026-12-10T09:00:00.000Z', createdByName: 'Ayşe' }], results },
        'GET /pos/ops/promotions/p1/coupons/result': { made, currency, claimed: 60, used: 42, sales: 1_250_000, discount: 84_000, members: 30, first: 18, back: 9 },
      }) });
      await user.click(await screen.findByRole('button', { name: 'Broşür kodları' }));
      const dlg = within(await screen.findByRole('dialog', { name: 'Broşür: kodlar' }));
      await dlg.findByText('Bu süzgeçte kod yok');
      if (results) {
        const box = await dlg.findByRole('region', { name: 'Kodların sonucu' });
        expect(box).toHaveTextContent(text);
        expect(box).toHaveTextContent(`Bu hesapların tutarı ${total}, verilen indirim ${total[0]}840,00.`);
        expect(box).toHaveTextContent('Kodu kullanan 30 üyenin 18 tanesi üye olarak ilk kez geldi; 9 tanesi sonraki bir gün yeniden geldi.');
        expect(box).toHaveTextContent('Üyesi bilinmeyen hesaplarda');
      } else expect(api.find('GET', '/pos/ops/promotions/p1/coupons/result')).toHaveLength(0);
      unmount();
    }
  });

  it('kodlar: ön ekle üretir, kodla arar, sıralar; oluşturma ve kullanılma tarihini ayrı gösterir', async () => {
    const user = userEvent.setup();
    const list = '/pos/ops/promotions/p1/coupons';
    const row = (id: string, status: string, over: object = {}) => ({ id, code: `YAZ26-ABCDE-2345${id}`, status, batchId: 'b1', at: '2026-12-10T09:00:00.000Z', createdAt: '2026-12-10T09:00:00.000Z', usedAt: null, ticketNumber: null, cashier: null, ...over });
    let fail = true;
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({
      'GET /pos/ops/promotions': { ...promos(), promotions: [promo({ name: 'Broşür', applyMode: 'COUPON', couponKind: 'SINGLE' })] },
      [`GET ${list}`]: {
        rows: [row('6', 'AVAILABLE'), row('7', 'USED', { at: '2026-12-11T10:30:00.000Z', usedAt: '2026-12-11T11:15:00.000Z' }), row('8', 'CANCELLED', { at: '2026-12-12T08:00:00.000Z' })],
        counts: { AVAILABLE: 1, RESERVED: 0, USED: 1, CANCELLED: 1 }, total: 3, page: 1, pageSize: 50, batches: [{ id: 'b1', count: 3, createdAt: '2026-12-10T09:00:00.000Z', createdByName: 'Ayşe' }],
      },
      [`POST ${list}`]: () => (fail ? ((fail = false), reply(500, { message: 'Sunucuya ulaşılamadı.' })) : reply(201, { batch: { id: 'b2', count: 100 } })),
      [`GET ${list}/export`]: reply(200, 'Kod'),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Broşür kodları' }));
    const dlg = within(await screen.findByRole('dialog', { name: 'Broşür: kodlar' }));
    const rows = (await dlg.findAllByRole('listitem')).map((li) => li.textContent);
    expect(rows[0]).toContain('Oluşturuldu: 10 Ara');
    expect(rows[0]).not.toContain('Kullanıldı:');
    expect(rows[1]).toMatch(/Oluşturuldu: 10 Ara.*Kullanıldı: 11 Ara.*:15/);
    expect(rows[2]).toMatch(/Oluşturuldu: 10 Ara.*İptal edildi: 12 Ara/);

    const prefix = dlg.getByLabelText('Ön ek (isteğe bağlı)');
    const make = dlg.getByRole('button', { name: 'Kod üret' });
    for (const bad of ['ÇAY', 'YAZ_26', 'DOKUZHANE']) {
      fireEvent.change(prefix, { target: { value: bad } });
      expect(make).toBeDisabled();
    }
    fireEvent.change(prefix, { target: { value: 'yaz-26' } });
    expect(prefix).toHaveValue('YAZ26');
    expect(prefix).toHaveAccessibleDescription(/YAZ26-ABCDE-23456/);
    await user.click(make);
    await waitFor(() => expect(api.find('POST', list)).toHaveLength(1));
    await dlg.findByRole('alert');
    // Yanıtı kaybolan istek aynı kimlikle, ön eki değişen istek yeni kimlikle gider.
    fireEvent.change(prefix, { target: { value: 'KIS26' } });
    await user.click(make);
    await waitFor(() => expect(api.find('POST', list)).toHaveLength(2));
    const [first, second] = api.find('POST', list).map((r) => r.body);
    expect(first).toMatchObject({ count: 100, prefix: 'YAZ26' });
    expect(second).toMatchObject({ count: 100, prefix: 'KIS26' });
    expect(second.requestId).not.toBe(first.requestId);

    fireEvent.change(dlg.getByLabelText('Kod ara'), { target: { value: 'yaz26 abc' } });
    await user.click(dlg.getByRole('combobox', { name: 'Sırala' }));
    await user.click(await screen.findByRole('option', { name: 'Kullanılma tarihi, önce yeni' }));
    const last = () => Object.fromEntries(api.find('GET', list).at(-1)!.query);
    await waitFor(() => expect(last()).toEqual({ q: 'yaz26 abc', sort: 'usedAt', dir: 'desc', page: '1' }));
    await user.click(dlg.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', `${list}/export`)).toHaveLength(1));
    expect(Object.fromEntries(api.find('GET', `${list}/export`)[0].query)).toEqual({ q: 'yaz26 abc', sort: 'usedAt', dir: 'desc', format: 'csv' });
  });

  it('elle kampanya şablonu: kural kurucuda birden çok koşul', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Elle kampanya' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Elle seçilir' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByRole('combobox', { name: 'Tetikleyen ürünler' })).not.toBeInTheDocument();
    const conds = within(dialog).getByRole('list', { name: 'Kampanya koşulları' });
    const first = within(conds).getByRole('listitem', { name: 'Burger alana içecek' });
    await user.click(within(first).getByRole('combobox', { name: 'Birincil ürünler' }));
    await user.click(await screen.findByRole('option', { name: 'Burger' }));
    await user.keyboard('{Escape}');
    await user.click(within(first).getByRole('combobox', { name: 'İkincil kategoriler' }));
    await user.click(await screen.findByRole('option', { name: 'İçecekler' }));
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Koşul ekle' }));
    const second = within(conds).getByRole('listitem', { name: 'Koşul 2' });
    const pq = within(second).getByLabelText('Birincil adet');
    await user.clear(pq);
    await user.type(pq, '2');
    await user.click(within(second).getByRole('combobox', { name: 'Birincil kategoriler' }));
    await user.click(await screen.findByRole('option', { name: 'Yemekler' }));
    await user.keyboard('{Escape}');
    await user.click(within(second).getByRole('combobox', { name: 'İkincil ürünler' }));
    await user.click(await screen.findByRole('option', { name: 'Kola' }));
    await user.keyboard('{Escape}');
    await user.click(within(second).getByRole('combobox', { name: 'İkincile etki' }));
    await user.click(await screen.findByRole('option', { name: 'Sabit fiyat' }));
    await user.type(within(second).getByLabelText('Koşul 2: değer'), '15');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    const body = api.find('POST', '/pos/ops/promotions')[0].body;
    expect(body).toMatchObject({ applyMode: 'MANUAL', effectType: 'CONDITIONS', scope: 'LINE' });
    expect(body.conditions).toEqual([
      { title: 'Burger alana içecek', primary: { qty: 1, itemIds: [ITEM_BURGER], categoryIds: [] }, secondary: { qty: 1, itemIds: [], categoryIds: [CAT_DRINK] }, effectType: 'PERCENT', effectValue: 5000 },
      { title: 'Koşul 2', primary: { qty: 2, itemIds: [], categoryIds: [CAT_FOOD] }, secondary: { qty: 1, itemIds: [ITEM_COLA], categoryIds: [] }, effectType: 'FIXED_PRICE', effectValue: 1500 },
    ]);
  });

  it('gün başına saat programı ve "her gün aynı" kısayolu', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Gün başına saat' }));
    const week = within(dialog).getByRole('list', { name: 'Haftalık program' });
    // Basit programdan aktarıldı: hafta içi 17–19, hafta sonu kapalı.
    expect(within(week).getByLabelText('Pazartesi başlangıç')).toHaveValue('17:00');
    expect(within(within(week).getByRole('listitem', { name: 'Cumartesi' })).getByRole('switch')).not.toBeChecked();
    const fri = within(week).getByLabelText('Cuma bitiş');
    await user.clear(fri);
    await user.type(fri, '2300');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    const body = api.find('POST', '/pos/ops/promotions')[0].body;
    expect(body.schedule).toEqual([
      { weekday: 1, start: '17:00', end: '19:00' },
      { weekday: 2, start: '17:00', end: '19:00' },
      { weekday: 3, start: '17:00', end: '19:00' },
      { weekday: 4, start: '17:00', end: '19:00' },
      { weekday: 5, start: '17:00', end: '23:00' },
    ]);
    expect(body.weekdays).toEqual([]);
    expect(body.dailyStart).toBeNull();
  });

  it('"her gün aynı" bütün günleri ilk dolu günün saatine getirir', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Gün başına saat' }));
    await user.click(within(dialog).getByRole('button', { name: 'Her gün aynı' }));
    const week = within(dialog).getByRole('list', { name: 'Haftalık program' });
    expect(within(week).getByLabelText('Pazar başlangıç')).toHaveValue('17:00');
    expect(within(within(week).getByRole('listitem', { name: 'Pazar' })).getByRole('switch')).toBeChecked();
  });

  it('satış yoğunluk haritasından hücre seçip programa aktarır; yetkisizse açıklar', async () => {
    const user = userEvent.setup();
    const heatmap = [
      { weekday: 1, hour: 15, net: 1000, receipts: 2, avgNet: 500, avgReceipts: 1 },
      { weekday: 1, hour: 16, net: 2000, receipts: 4, avgNet: 1000, avgReceipts: 2 },
      { weekday: 2, hour: 20, net: 8000, receipts: 8, avgNet: 4000, avgReceipts: 4 },
    ];
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /sales/breakdown': { period: { from: '', to: '', timeZone: TZ }, heatmap, weekdays: [], staff: [], tax: [], taxTotals: {}, discount: {} } }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Satış yoğunluğundan saat seç' }));
    const grid = await within(dialog).findByRole('grid', { name: 'Gün ve saate göre ortalama ciro' });
    expect(api.find('GET', '/sales/breakdown')[0].query.get('businessId')).toBe(BUSINESS_ID);
    await user.click(within(grid).getByRole('button', { name: /^Pazartesi 15:00–16:00/ }));
    await user.click(within(grid).getByRole('button', { name: /^Pazartesi 16:00–17:00, ortalama ₺10,00/ }));
    // Klavye: oklarla gezilir, Boşluk seçer.
    const cell = within(grid).getByRole('button', { name: /^Salı 20:00–21:00/ });
    cell.focus();
    await user.keyboard(' ');
    expect(cell).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Programa aktar (3 saat)' }));
    const week = within(dialog).getByRole('list', { name: 'Haftalık program' });
    expect(within(week).getByLabelText('Pazartesi başlangıç')).toHaveValue('15:00');
    expect(within(week).getByLabelText('Pazartesi bitiş')).toHaveValue('17:00');
    expect(within(week).getByLabelText('Salı başlangıç')).toHaveValue('20:00');
    expect(within(within(week).getByRole('listitem', { name: 'Çarşamba' })).getByRole('switch')).not.toBeChecked();
  });

  it('yoğunluk ucuna yetki yoksa bilgi notu', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes({ 'GET /sales/breakdown': reply(403, { message: 'Yetkiniz yok' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Satış yoğunluğundan saat seç' }));
    expect(await within(dialog).findByText(/"Satışları görme" yetkisi gerekir/)).toBeInTheDocument();
  });

  it('örnek sepet simülatörü taslakla sorar; kalem kalem sonuç ve neden listesi', async () => {
    const user = userEvent.setup();
    const result = {
      at: '2026-12-14T14:30:00.000Z',
      timezone: TZ,
      orderType: 'DINE_IN',
      lines: [{ index: 0, itemId: ITEM_COLA, name: 'Kola', quantity: 2, unitPrice: 5000, gross: 10000, promo: 2000, net: 8000, promotionName: 'Happy hour', excluded: false }],
      totals: { subtotal: 10000, promoTotal: 2000, ticketPromo: 0, total: 8000, taxTotal: 727 },
      promotions: [
        { promotionId: null, name: 'Happy hour', applied: true, amount: 2000, text: '1 kalemde %20', draft: true },
        { promotionId: 'p2', name: '3 al 2 öde', applied: false, amount: 0, text: 'Kupon girilmedi', draft: false },
      ],
      coupons: [{ code: 'YOK', valid: false, reason: 'NOT_FOUND', message: 'Kupon kodu bulunamadı.' }],
    };
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions/simulate': result }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Sepeti dene' }));
    expect(await within(dialog).findByText('Sepete en az bir ürün ekleyin.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Ürün 1' }));
    await user.click(await screen.findByRole('option', { name: 'Kola' }));
    const qty = within(dialog).getByLabelText('Ürün 1 adedi');
    await user.clear(qty);
    await user.type(qty, '2');
    const day = within(dialog).getByLabelText('Sepet günü');
    await user.clear(day);
    await user.type(day, '14.12.2026');
    const time = within(dialog).getByLabelText('Sepet saati');
    await user.clear(time);
    await user.type(time, '17:30');
    await user.type(within(dialog).getByLabelText('Kupon kodları'), 'yok');
    await user.click(within(dialog).getByRole('button', { name: 'Sepeti dene' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions/simulate')).toHaveLength(1));
    const body = api.find('POST', '/pos/ops/promotions/simulate')[0].body;
    expect(body).toMatchObject({ businessId: BUSINESS_ID, branchId: BRANCH_ID, at: '2026-12-14T14:30:00.000Z', orderType: 'DINE_IN', hasCustomer: false, includeExisting: true, couponCodes: ['YOK'], lines: [{ itemId: ITEM_COLA, quantity: 2 }] });
    expect(body.promotion).toMatchObject({ name: 'Happy hour', effectType: 'PERCENT', effectValue: 2000, dailyStart: '17:00' });
    const res = await within(dialog).findByRole('region', { name: 'Simülasyon sonucu' });
    expect(within(res).getByRole('list', { name: 'Sepet kalemleri' })).toHaveTextContent('2 × Kola');
    expect(res).toHaveTextContent('Toplam₺80,00');
    const why = within(res).getByRole('list', { name: 'Promosyon açıklamaları' });
    expect(why).toHaveTextContent('Happy hour (bu taslak) · −₺20,00 — 1 kalemde %20');
    expect(why).toHaveTextContent('3 al 2 öde — Kupon girilmedi');
    expect(within(res).getByRole('list', { name: 'Kuponlar' })).toHaveTextContent('YOK: Kupon kodu bulunamadı.');
    await user.clear(qty);
    expect(within(dialog).queryByRole('region', { name: 'Simülasyon sonucu' })).toBeNull();
    await user.type(qty, '1,2345');
    await user.click(within(dialog).getByRole('button', { name: 'Sepeti dene' }));
    expect(await within(dialog).findByText('Adette en çok üç ondalık basamak kullanın.')).toBeInTheDocument();
  });

  it('düzenlenen promosyonun kayıtlı hali dışlanır, sunucu hatasından sonra tekrar denenir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions/simulate': reply(500, { message: 'Sepet hesaplanamadı' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Happy hour promosyonunu düzenle' }));
    const form = within(await screen.findByRole('dialog', { name: 'Happy hour promosyonu' }));
    await user.click(form.getByRole('combobox', { name: 'Ürün 1' }));
    await user.click(await screen.findByRole('option', { name: 'Kola' }));
    const run = form.getByRole('button', { name: 'Sepeti dene' });
    await user.click(run);
    expect(await form.findByText(/Sepet hesaplanamadı/)).toBeInTheDocument();
    expect(run).toBeEnabled();
    expect(api.find('POST', '/pos/ops/promotions/simulate')[0].body).toMatchObject({ includeExisting: true, excludePromotionIds: ['p1'] });
    await user.click(form.getByLabelText('Kayıtlı diğer promosyonlar da değerlendirilsin'));
    await user.click(run);
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions/simulate')[1].body).toMatchObject({ includeExisting: false, excludePromotionIds: ['p1'] }));
  });

  it('taslakta sorun varsa simülatör sunucuya sormaz', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Promosyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Ürün 1' }));
    await user.click(await screen.findByRole('option', { name: 'Kola' }));
    await user.click(within(dialog).getByRole('button', { name: 'Sepeti dene' }));
    expect(await within(dialog).findByText('Taslakta sorun var: Promosyonun adını yazın.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/ops/promotions/simulate')).toHaveLength(0);
  });

  it('kaydedilmemiş değişiklikle kapatırken sorar', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Promosyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle' });
    await user.type(within(dialog).getByLabelText(/^Ad\s*\*?$/), 'Deneme');
    await user.click(within(dialog).getAllByRole('button', { name: 'Vazgeç' }).at(-1)!);
    const confirm = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
    await user.click(within(confirm).getByRole('button', { name: 'Değişiklikleri at' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Promosyon ekle' })).not.toBeInTheDocument());
  });
});

describe('Promosyon görünümleri', { timeout: 30_000 }, () => {
  const kinds = [
    { kind: 'CAMPAIGN', tab: 'Kampanyalar', title: 'Kampanya', block: 'D·P3/19–21' },
    { kind: 'HAPPY_HOUR', tab: 'Happy Hour', title: 'Happy Hour', block: 'D·P5/01–06, /20–23' },
    { kind: 'TIMED', tab: 'Süreli indirimler', title: 'Süreli indirim', block: 'D·P6/01–06, /18–21' },
  ] as const;

  it.each(kinds)('$block özel liste, rozet, sıralama ve onaylı silme', async ({ kind, tab }) => {
    const user = userEvent.setup();
    const rows = [
      promo({ kind, name: 'Z grubu', startsAt: '2028-01-01T09:00:00Z', itemIds: [ITEM_COLA], display: { period: '1 Ocak – 3 Ocak', days: 'Hafta içi', hours: '17:00–19:00' } }),
      promo({ kind, name: 'A grubu', id: 'p2', startsAt: '2028-02-01T09:00:00Z' }),
      promo({ kind: kind === 'CAMPAIGN' ? 'TIMED' : 'CAMPAIGN', name: 'Başka tür', id: 'p3' }),
    ];
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({
      'GET /pos/ops/promotions': { ...promos(), promotions: rows }, 'DELETE /pos/ops/promotions/p1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: tab }));
    const list = within(await screen.findByRole('list', { name: tab }));
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    const first = within(list.getByRole('listitem', { name: 'Z grubu' }));
    if (kind === 'HAPPY_HOUR') {
      for (const text of ['Pzt', 'Cum', '%20']) expect(first.getByText(text)).toBeVisible();
      expect(first.queryByText('Cmt')).toBeNull();
    }
    if (kind === 'TIMED') {
      for (const text of ['1 Ocak – 3 Ocak', 'Ürün · 1', 'Kategori · 1']) expect(first.getByText(text)).toBeVisible();
    }
    for (const [label, name] of [['Başlık A–Z', 'A grubu'], [kind === 'TIMED' ? 'Dönem artan' : 'Tarih artan', 'Z grubu']]) {
      await user.click(screen.getByLabelText('Liste sırası'));
      await user.click(await screen.findByRole('option', { name: label }));
      expect(list.getAllByRole('listitem')[0]).toHaveAccessibleName(name);
    }
    expect(api.find('PUT', '/pos/ops/promotions/order')).toHaveLength(0);
    await user.click(first.getByText('Kalıcı sil'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Promosyonu kalıcı sil' }));
    expect(dialog.getByText(/Z grubu kalıcı/)).toHaveTextContent('geri alınamaz');
    expect(api.find('DELETE', '/pos/ops/promotions/p1')).toHaveLength(0);
    await user.click(dialog.getByText('Kalıcı sil'));
    await waitFor(() => expect(api.find('DELETE', '/pos/ops/promotions/p1')).toHaveLength(1));
  });

  it.each(kinds.slice(1))('$block boş durumdan ekler, düzenlerken türü korur', async ({ kind, tab, title }) => {
    const user = userEvent.setup();
    const rows: Promotion[] = [];
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({
      'GET /pos/ops/promotions': () => ({ ...promos(), promotions: rows }),
      'POST /pos/ops/promotions': () => {
        rows.push(promo({ kind, name: 'Yeni' }));
        return reply(201, { id: 'p1' });
      },
      'PUT /pos/ops/promotions/p1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: tab }));
    expect(await screen.findByText(/Henüz .* yok/)).toHaveTextContent(new RegExp(title, 'i'));
    await user.click(screen.getByRole('button', { name: title + ' ekle' }));
    const form = within(await screen.findByRole('dialog', { name: title + ' ekle' }));
    expect(form.getByLabelText('Promosyon türü')).toHaveTextContent(title);
    await user.click(form.getByText('Promosyonu ekle'));
    await user.click(await screen.findByRole('button', { name: 'Yeni promosyonunu düzenle' }));
    expect(api.find('POST', '/pos/ops/promotions')[0].body.kind).toBe(kind);
    const edit = within(await screen.findByRole('dialog', { name: 'Yeni promosyonu' }));
    await user.type(edit.getByLabelText(/^Ad\s*\*?$/), ' tür');
    await user.click(edit.getByText('Kaydet'));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/p1')[0].body).toMatchObject({ kind, name: 'Yeni tür' }));
  });

  it('D·P4/01–02 adresle açılan koşullar kartı iki tarafı ve oranı gösterir', async () => {
    const p = promo({ kind: 'CAMPAIGN', name: 'Deneme', effectType: 'CONDITIONS', conditions: [{
      title: 'İkili', primary: { itemIds: [ITEM_BURGER], categoryIds: [], qty: 2 },
      secondary: { itemIds: [], categoryIds: [CAT_DRINK], qty: 1 }, effectType: 'PERCENT', effectValue: 5000,
    }] });
    renderApp(PAGE + '?ayrinti=p1&isletme=' + BUSINESS_ID, { ...signedIn, routes: routes({ 'GET /pos/ops/promotions': { ...promos(), promotions: [p] } }) });
    const card = await screen.findByRole('region', { name: 'Koşullar' });
    expect(card).toHaveTextContent('İkili');
    expect(card).toHaveTextContent('2 Burger → 1 İçecekler %50');
    expect(screen.queryByRole('list', { name: 'Promosyonlar' })).toBeNull();
  });

  it.each(['Kampanyalar', 'Süreli indirimler'])('D·P3/23–29 D·P6/23–25 %s takvim, saat, işletme günü ve alt sınır', async tab => {
    const user = userEvent.setup();
    const clock = vi.useFakeTimers({ toFake: ['Date'] });
    clock.setSystemTime(new Date('2028-02-28T22:13:00Z'));
    try {
      renderApp(PAGE, { ...signedIn, routes: routes() });
      await user.click(await screen.findByRole('button', { name: tab }));
      await user.click(screen.getByRole('button', { name: tab === 'Kampanyalar' ? 'Kampanya ekle' : 'Süreli indirim ekle' }));
      const form = within(await screen.findByRole('dialog'));
      const calendar = async (side: string) => {
        const name = side + ' takvimi';
        await user.click(form.getByRole('button', { name }));
        return within(await screen.findByRole('dialog', { name }));
      };
      await user.click((await calendar('Başlangıç')).getByText('Şimdi'));
      expect(form.getByLabelText('Başlangıç günü')).toHaveValue('29.02.2028');
      expect(form.getByLabelText('Başlangıç saati')).toHaveValue('01:13');
      await user.click((await calendar('Bitiş')).getByText('Bugün'));
      expect(form.getByLabelText('Bitiş günü')).toHaveValue('29.02.2028');
      await user.click((await calendar('Bitiş')).getByText('Temizle'));
      expect(form.getByLabelText('Bitiş günü')).toHaveValue('');
      expect(form.getByLabelText('Bitiş saati')).toHaveValue('');
      const end = await calendar('Bitiş');
      expect(end.getByLabelText('28.02.2028')).toBeDisabled();
      await user.click(end.getByLabelText('Sonraki ay'));
      await user.click(end.getByLabelText('01.03.2028'));
      fireEvent.change(end.getByLabelText('Saat'), { target: { value: '14' } });
      fireEvent.change(end.getByLabelText('Dakika'), { target: { value: '37' } });
      await user.click(end.getByText('Tamam'));
      expect(form.getByLabelText('Bitiş günü')).toHaveValue('01.03.2028');
      expect(form.getByLabelText('Bitiş saati')).toHaveValue('14:37');
    } finally {
      clock.useRealTimers();
    }
  });
});

describe('kişiye özel kampanya', () => {
  const access = () => { const a = posAccess(); return { ...a, permissions: { ...a.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { POS: true, LOYALTY: true } } as MyAccess; };
  const list = (promotions: Promotion[]) => ({ business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ }, promotions });
  const p = promo({ id: 'kisi', name: 'Aylık kahve', memberIds: ['m1'], members: [{ id: 'm1', name: 'Ayşe' }], customerTypeIds: ['t1'] });

  it('taslak üyeleri taşır; alanı bilmeyen sunucuya üye alanı gitmez', () => {
    expect(promoBody(draftOf(p), TZ).body).toMatchObject({ memberIds: ['m1'], customerTypeIds: ['t1'] });
    expect(promoBody(draftOf(promo()), TZ).body).not.toHaveProperty('memberIds');
  });

  it('kopya üye ve tür koşulunu korur, yeni üye seçilir', async () => {
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ ...signedInRoutes(access()), 'GET /pos/ops/promotions': list([p]), 'POST /pos/ops/promotions': { id: 'yeni' }, 'GET /loyalty/members': { items: [{ id: 'm2', name: 'Mehmet', code: '222' }], total: 1 } }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Aylık kahve promosyonunu kopyala' }));
    const d = await screen.findByRole('dialog');
    const picker = within(d).getByRole('combobox', { name: 'Kişiye özel üyeler' });
    expect(within(d).getByText('Ayşe')).toBeInTheDocument();
    fireEvent.mouseDown(picker);
    fireEvent.click(await screen.findByRole('option', { name: 'Mehmet · 222' }));
    fireEvent.click(within(d).getByRole('button', { name: 'Promosyonu ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(1));
    expect(api.find('POST', '/pos/ops/promotions')[0]!.body).toMatchObject({ memberIds: ['m1', 'm2'], customerTypeIds: ['t1'] });
  });

  it('eski sunucuda üye seçimi çıkmaz', async () => {
    renderApp(PAGE, { ...signedIn, routes: routes({ ...signedInRoutes(access()), 'GET /pos/ops/promotions': list([promo()]) }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Happy hour promosyonunu düzenle' }));
    expect(within(await screen.findByRole('dialog')).queryByRole('combobox', { name: 'Kişiye özel üyeler' })).toBeNull();
  });
});

describe('kampanyanın müşteri uygulamasındaki görünümü', () => {
  const access = () => { const a = posAccess(); return { ...a, modules: { POS: true, LOYALTY: true } } as MyAccess; };
  const list = (promotions: Promotion[]) => ({ business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: TZ }, promotions });
  const app = { hidden: false, featured: false, pin: null, text: null, imageUrl: 'https://cdn.example.com/k.webp' };
  const open = async (p: Promotion, a = access()) => {
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ ...signedInRoutes(a), 'GET /pos/ops/promotions': list([p]), [`PUT /pos/ops/promotions/${p.id}`]: { ok: true } }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Happy hour promosyonunu düzenle' }));
    const d = within(await screen.findByRole('dialog'));
    return { d, sent: async () => { fireEvent.click(d.getByRole('button', { name: 'Kaydet' })); await waitFor(() => expect(api.find('PUT', `/pos/ops/promotions/${p.id}`)).toHaveLength(1)); return api.find('PUT', `/pos/ops/promotions/${p.id}`)[0]!.body as { app?: object }; } };
  };

  it('açıklama, sıra ve öne çıkarma kaydedilir, görsel korunur', async () => {
    const { d, sent } = await open(promo({ app }));
    fireEvent.change(d.getByLabelText('Müşteriye açıklama'), { target: { value: ' Her salı ' } });
    fireEvent.change(d.getByLabelText('Sabit sıra'), { target: { value: '2' } });
    fireEvent.click(d.getByRole('switch', { name: 'Öne çıkar' }));
    expect((await sent()).app).toEqual({ hidden: false, featured: true, pin: 2, text: 'Her salı', imageUrl: 'https://cdn.example.com/k.webp' });
  });

  it('gizlenince görünüm alanları kapanır; kasada uygulanacağı yazar', async () => {
    const { d, sent } = await open(promo({ app }));
    fireEvent.click(d.getByRole('switch', { name: 'Uygulamada göster' }));
    expect(d.getByText('Uygulamada listelenmez; kasada uygulanmaya devam eder.')).toBeVisible();
    expect(d.queryByLabelText('Sabit sıra')).toBeNull();
    expect((await sent()).app).toMatchObject({ hidden: true });
  });

  it('eski sunucuda ve sadakat kapalıyken bölüm çıkmaz, alan gönderilmez', async () => {
    const { d, sent } = await open(promo());
    expect(d.queryByText('Müşteri uygulaması')).toBeNull();
    expect(await sent()).not.toHaveProperty('app');
  });
});
