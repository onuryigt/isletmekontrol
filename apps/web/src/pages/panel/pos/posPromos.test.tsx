import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { MenuAdmin } from '../../../lib/pos';
import { draftOf, EMPTY_DRAFT, promoBody, promoSummary, PROMO_TEMPLATES, type Promotion, weekdaysText } from '../../../lib/posPromos';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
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
  ...over,
});

const promos = () => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe', timezone: 'Europe/Istanbul' },
  promotions: [
    promo(),
    promo({ id: 'p2', name: '3 al 2 öde', priority: 5, activeNow: false, weekdays: [], dailyStart: null, dailyEnd: null, categoryIds: [], itemIds: [ITEM_COLA], effectType: 'BUY_X_PAY_Y', effectValue: 0, buyQty: 3, payQty: 2 }),
    promo({ id: 'p3', name: 'Kış indirimi', active: false, activeNow: false, priority: 0 }),
    promo({ id: 'p4', name: 'Eski kampanya', archived: true, activeNow: false }),
  ],
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/menu': menu,
  'GET /pos/ops/promotions': promos(),
  ...extra,
});

const names = new Map([
  [CAT_DRINK, 'İçecekler'],
  [ITEM_COLA, 'Kola'],
  [ITEM_BURGER, 'Burger'],
]);

describe('promosyon yardımcıları', () => {
  it('özet metni', () => {
    expect(promoSummary(promo(), names)).toBe('Hafta içi 17:00–19:00, İçecekler %20');
    expect(promoSummary(promo({ weekdays: [], dailyStart: null, dailyEnd: null, categoryIds: [], itemIds: [ITEM_COLA], effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2 }), names)).toBe('Her gün, Kola 3 al 2 öde');
    expect(promoSummary(promo({ weekdays: [6, 7], triggerItemIds: [ITEM_BURGER], effectValue: 5000 }), names)).toBe('Hafta sonu 17:00–19:00, İçecekler %50 · Burger alana');
    expect(weekdaysText([1, 3, 5])).toBe('Pzt, Çar, Cum');
    expect(weekdaysText([1, 2, 3, 4, 5, 6, 7])).toBe('Her gün');
  });

  it('sunucuyla aynı denetim mesajları', () => {
    const p = (over: Partial<typeof EMPTY_DRAFT>) => promoBody({ ...EMPTY_DRAFT, name: 'X', effectValue: '10', ...over }).problem;
    expect(p({ name: ' ' })).toBe('Promosyonun adını yazın.');
    expect(p({ dailyStart: '17:00' })).toBe('Günlük saat aralığının iki ucunu da girin (ya da ikisini de boş bırakın).');
    expect(p({ dailyStart: '17:00', dailyEnd: '17:00' })).toBe('Günlük saat aralığının başı ve sonu aynı olamaz.');
    expect(p({ dailyStart: '22:00', dailyEnd: '02:00' })).toBeNull();
    expect(p({ startsAt: '2026-12-10T00:00', endsAt: '2026-12-09T00:00' })).toBe('Bitiş tarihi başlangıçtan sonra olmalı.');
    expect(p({ effectValue: '120' })).toMatch(/0 ile 100/);
    expect(p({ effectType: 'BUY_X_PAY_Y', buyQty: '2', payQty: '2' })).toBe('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).');
    expect(p({ effectType: 'FIXED_PRICE', effectValue: '50', scope: 'TICKET' })).toBe('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.');
    expect(p({ minSubtotal: 'abc' })).toMatch(/En az sepet tutarını/);
    // Kayıtlı promosyon taslağa ve geri aynı gövdeye döner.
    const back = promoBody(draftOf(promo())).body!;
    expect(back).toMatchObject({ categoryIds: [CAT_DRINK], weekdays: [1, 2, 3, 4, 5], dailyStart: '17:00', dailyEnd: '19:00', effectType: 'PERCENT', effectValue: 2000, priority: 10, buyQty: null, payQty: null });
  });

  it('şablonlar', () => {
    const now = new Date(2026, 11, 13, 15, 0);
    const timed = PROMO_TEMPLATES.find((t) => t.key === 'timed')!.draft(now);
    expect(timed.startsAt).toBe('2026-12-13T00:00');
    expect(timed.endsAt).toBe('2026-12-19T23:59');
    const b32 = promoBody(PROMO_TEMPLATES.find((t) => t.key === 'buy3pay2')!.draft()).body!;
    expect(b32).toMatchObject({ effectType: 'BUY_X_PAY_Y', buyQty: 3, payQty: 2, effectValue: 0, scope: 'LINE' });
  });
});

describe('promosyonlar sayfası', () => {
  it('listede durum, öncelik ve özet; arşiv görünümü', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    const list = await screen.findByRole('list', { name: 'Promosyonlar' });
    const hh = within(list).getByRole('listitem', { name: 'Happy hour' });
    expect(within(hh).getByText('Şu an etkin')).toBeInTheDocument();
    expect(within(hh).getByText('Öncelik 10')).toBeInTheDocument();
    expect(within(hh).getByText('Hafta içi 17:00–19:00, İçecekler %20')).toBeInTheDocument();
    expect(within(list).getByRole('listitem', { name: '3 al 2 öde' })).toHaveTextContent('Şu an saat/gün dışında');
    expect(within(list).getByRole('listitem', { name: 'Kış indirimi' })).toHaveTextContent('Kapalı');
    expect(within(list).queryByRole('listitem', { name: 'Eski kampanya' })).not.toBeInTheDocument();
    expect(screen.getByText(/Şu an 1 promosyon geçerli/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arşiv (1)' }));
    expect(await screen.findByRole('listitem', { name: 'Eski kampanya' })).toHaveTextContent('Arşivde');
  });

  it('happy hour şablonu doldurulmuş açılır; kategori seçilip tam gövde gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Happy hour' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle: Happy hour' });
    expect(within(dialog).getByLabelText(/^Ad/)).toHaveValue('Happy hour');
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
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Promosyon ekle/ })).not.toBeInTheDocument());
  });

  it('kampanya şablonu: tetikleyen ürün ve adet gönderilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'POST /pos/ops/promotions': reply(201, { id: 'new' }) }) });
    await user.click(await screen.findByRole('button', { name: 'Şablon: Kampanya (X alana Y indirimli)' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Tetikleyenden en az')).toBeDisabled();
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

  it('istemci denetimi gönderimi durdurur; sunucunun mesajı gösterilir', async () => {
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
    await user.clear(pay);
    await user.type(pay, '3');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText('"X al Y öde"de Y, X\'ten küçük olmalı (ör. 3 al 2 öde).')).toBeInTheDocument();
    expect(api.find('POST', '/pos/ops/promotions')).toHaveLength(0);
    await user.clear(pay);
    await user.type(pay, '2');
    await user.type(within(dialog).getByLabelText('Saat başlangıcı'), '22:00');
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText(/iki ucunu da girin/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Saat bitişi'), '02:00');
    expect(within(dialog).getByText(/Gece yarısını aşıyor/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Promosyonu ekle' }));
    expect(await within(dialog).findByText('Adisyon kapsamında yalnız yüzde ya da tutar indirimi olur.')).toBeInTheDocument();
    expect(api.find('POST', '/pos/ops/promotions')[0].body).toMatchObject({ dailyStart: '22:00', dailyEnd: '02:00', buyQty: 3, payQty: 2 });
  });

  it('düzenleme, etkin anahtarı ve arşiv tam nesneyle PUT gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PAGE, { ...signedIn, routes: routes({ 'PUT /pos/ops/promotions/p1': { ok: true } }) });
    await user.click(await screen.findByRole('button', { name: 'Happy hour promosyonunu düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Happy hour promosyonu' });
    const prio = within(dialog).getByRole('textbox', { name: 'Öncelik' });
    await user.clear(prio);
    await user.type(prio, '50');
    await user.click(within(dialog).getByLabelText('Diğer promosyonlarla birleştirilebilir'));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/p1')).toHaveLength(1));
    const body = api.find('PUT', '/pos/ops/promotions/p1')[0].body;
    expect(body).toMatchObject({ name: 'Happy hour', priority: 50, stackable: true, categoryIds: [CAT_DRINK], effectType: 'PERCENT', effectValue: 2000, dailyStart: '17:00' });
    expect(body).not.toHaveProperty('archived');

    await user.click(screen.getByRole('switch', { name: 'Happy hour: etkin' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/p1')).toHaveLength(2));
    expect(api.find('PUT', '/pos/ops/promotions/p1')[1].body).toMatchObject({ name: 'Happy hour', active: false, effectType: 'PERCENT' });

    await user.click(screen.getByRole('button', { name: 'Happy hour promosyonunu arşivle' }));
    const confirm = await screen.findByRole('dialog', { name: 'Promosyonu arşivle' });
    await user.click(within(confirm).getByRole('button', { name: 'Arşivle' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/promotions/p1')).toHaveLength(3));
    const archived = api.find('PUT', '/pos/ops/promotions/p1')[2].body;
    expect(archived).toMatchObject({ archived: true, name: 'Happy hour', effectType: 'PERCENT', weekdays: [1, 2, 3, 4, 5] });
    expect(archived).not.toHaveProperty('id');
    expect(archived).not.toHaveProperty('activeNow');
  });

  it('kaydedilmemiş değişiklikle kapatırken sorar', async () => {
    const user = userEvent.setup();
    renderApp(PAGE, { ...signedIn, routes: routes() });
    await user.click(await screen.findByRole('button', { name: 'Promosyon ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Promosyon ekle' });
    await user.type(within(dialog).getByLabelText(/^Ad/), 'Deneme');
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    const confirm = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
    await user.click(within(confirm).getByRole('button', { name: 'Değişiklikleri at' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Promosyon ekle' })).not.toBeInTheDocument());
  });
});
