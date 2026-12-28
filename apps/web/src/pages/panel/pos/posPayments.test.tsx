import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { PosPaymentMethodsResponse } from '../../../lib/pos';
import type { OpsAdmin } from '../../../lib/posOps';
import { closeBlocker, parseReportFilters, reportPath, reportSearch, shortcutOwner } from '../../../lib/posPayments';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { parseTipPresets } from './settingsLayers';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const CAT = '88888888-8888-4888-8888-888888888888';
const CAT2 = '99999999-9999-4999-8999-999999999999';
const ITEM = '77777777-7777-4777-8777-777777777777';
const MEMBER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SALE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const branches = [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }];

const methods = {
  methods: [
    { id: 'pm1', kind: 'CASH', kindLabel: 'Nakit', name: 'Nakit', sortOrder: 0, archived: false, closingLine: null, terminalType: 'CASH', printReceipt: false, openDrawer: true, showChangeCalculator: true, allowCloseWithoutIntegration: true, fastPayment: true, shortcutKey: 'F1', loyaltyAllowed: true, allowTip: true },
    { id: 'pm2', kind: 'CARD', kindLabel: 'Kredi/banka kartı', name: 'Kredi kartı', sortOrder: 1, archived: false, closingLine: null, terminalType: 'CARD', printReceipt: true, openDrawer: false, showChangeCalculator: false, allowCloseWithoutIntegration: true },
  ],
  closingLines: [],
} as unknown as PosPaymentMethodsResponse;

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': branches,
  'GET /pos/payment-methods': methods,
  ...extra,
});

describe('yardımcılar', () => {
  it('kısayol tekil, bahşiş yüzdeleri, kapatma nedeni, rapor süzgeçleri', () => {
    expect(shortcutOwner(methods.methods as never, 'F1')).toBe('Nakit');
    expect(shortcutOwner(methods.methods as never, 'F1', 'pm1')).toBeNull();
    expect(parseTipPresets('%15, 5 10')).toEqual([5, 10, 15]);
    expect(parseTipPresets('1%5')).toMatch(/1 ile 100/);
    expect(parseTipPresets('5%, %10')).toEqual([5, 10]);
    expect(parseTipPresets('5, 200')).toMatch(/1 ile 100/);
    expect(parseTipPresets('1,2,3,4,5,6')).toMatch(/En çok 5/);
    expect(closeBlocker({ id: 't', number: 1, status: 'OPEN', total: 10_000, paidTotal: 6_000, lines: [], payments: [] })).toMatch(/Kalan ₺40,00/);
    expect(closeBlocker({ id: 't', number: 1, status: 'OPEN', total: 10_000, paidTotal: 10_000, lines: [], payments: [] })).toBeNull();
    const f = parseReportFilters(new URLSearchParams('sekme=odemeler&durum=FAILED&silinen=only&bas=2026-12-01&bit=2026-12-10&sayfa=2&durum2=x'));
    expect(f).toMatchObject({ tab: 'payments', state: 'FAILED', removed: 'only', page: 2 });
    expect(reportSearch(f).toString()).toBe('bas=2026-12-01&bit=2026-12-10&durum=FAILED&silinen=only&sayfa=2');
    const path = new URL(reportPath(f, BUSINESS_ID), 'http://x');
    expect(Object.fromEntries(path.searchParams)).toEqual({ businessId: BUSINESS_ID, from: '2026-12-01', to: '2026-12-10', limit: '50', offset: '50', status: 'FAILED', deleted: 'only' });
    // Sayfasız raporlara sunucunun tanımadığı alan gitmez.
    const acc = new URL(reportPath(parseReportFilters(new URLSearchParams('sekme=cari&vade=gecmis&sube=x')), BUSINESS_ID), 'http://x');
    expect(Object.fromEntries(acc.searchParams)).toEqual({ businessId: BUSINESS_ID, overdue: 'true' });
  });
});

describe('ödeme yöntemleri (POS-5)', () => {
  async function roleForm(roleIds: string[], roles: { id: string; name: string }[] | null = [{ id: 'waiter', name: 'Garson' }]) {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': { ...methods, methods: [{ ...methods.methods[0], roleIds }] },
      'GET /pos/ops': { roles: roles ?? undefined, business: { id: BUSINESS_ID } },
      'PATCH /pos/payment-methods/pm1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Nakit yöntemini düzenle' }));
    const dialog = within(await screen.findByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Kaydet' });
    const submit = async () => {
      await user.click(save);
      await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm1')).toHaveLength(1));
      return api.find('PATCH', '/pos/payment-methods/pm1')[0].body;
    };
    return { user, dialog, save, submit };
  }

  it('ödeme rolü seçilmeden kısıtlama kaydedilemez', async () => {
    const { user, dialog, save, submit } = await roleForm([]);
    await user.click(await dialog.findByRole('switch', { name: 'Rol kısıtlaması' }));
    expect(save).toBeDisabled();
    await user.click(dialog.getByRole('combobox', { name: 'Ödeme alabilecek roller' }));
    await user.click(await screen.findByRole('option', { name: 'Garson' }));
    await user.keyboard('{Escape}');
    expect(await submit()).toMatchObject({ roleIds: ['waiter'] });
  });

  it.each([false, true])('silinen ödeme rolü herkese açılmaz, açıkça kaldırma: %s', async remove => {
    const { user, dialog, submit } = await roleForm(['old']);
    expect(await dialog.findByText('Seçili roller silinmiş. Yalnızca hesap sahibi ödeme alabilir.')).toBeVisible();
    if (remove) await user.click(dialog.getByRole('switch', { name: 'Rol kısıtlaması' }));
    else await user.click(dialog.getByRole('switch', { name: 'Fiş çıktısı' }));
    const body = await submit();
    if (remove) expect(body.roleIds).toEqual([]);
    else expect(body).not.toHaveProperty('roleIds');
  });

  it('ödeme rolü listesi gelmezse mevcut kısıtlama aynen kalır', async () => {
    const { user, dialog, submit } = await roleForm(['waiter'], null);
    expect(await dialog.findByText('Roller yüklenemedi. Mevcut kısıtlama korunur.')).toBeVisible();
    expect(dialog.queryByRole('switch', { name: 'Rol kısıtlaması' })).toBeNull();
    await user.click(dialog.getByRole('switch', { name: 'Fiş çıktısı' }));
    expect(await submit()).not.toHaveProperty('roleIds');
  });

  it('son ödeme rolü kaldırılınca herkese izin verilmez', async () => {
    const { user, dialog, save } = await roleForm(['waiter']);
    const input = await dialog.findByRole('combobox', { name: 'Ödeme alabilecek roller' });
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(save).toBeDisabled();
  });

  it.each([false, true])('eski nakit yöntemi genel baskıyı devralır, fiş ayarını değiştir: %s', async change => {
    const user = userEvent.setup();
    const legacy = { ...methods, methods: [{ ...methods.methods[0], receiptConfigured: false }] };
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': legacy, 'PATCH /pos/payment-methods/pm1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Nakit yöntemini düzenle' }));
    const dialog = within(await screen.findByRole('dialog'));
    const receipt = dialog.getByRole('switch', { name: 'Fiş çıktısı' });
    expect(receipt).toBeChecked();
    await user.click(dialog.getByRole('switch', { name: 'Para üstü hesaplayıcı' }));
    if (change) await user.click(receipt);
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm1')).toHaveLength(1));
    const body = api.find('PATCH', '/pos/payment-methods/pm1')[0].body;
    if (change) expect(body.printReceipt).toBe(false);
    else expect(body).not.toHaveProperty('printReceipt');
  });

  it('yöntem kuralı: ödeme onayı, not ve hazır metin sınırları', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': { ...methods, methods: [{ ...methods.methods[0], askConfirm: false, noteMode: 'NONE', notePresets: [] }] },
      'PATCH /pos/payment-methods/pm1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Nakit yöntemini düzenle' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('switch', { name: 'Ödeme onayı' }));
    await user.click(dialog.getByRole('combobox', { name: 'Ödeme notu' }));
    await user.click(await screen.findByRole('option', { name: 'Zorunlu' }));
    const notes = dialog.getByLabelText('Hazır ödeme notları');
    const save = dialog.getByRole('button', { name: 'Kaydet' });
    fireEvent.change(notes, { target: { value: 'a'.repeat(61) } });
    expect(save).toBeDisabled();
    fireEvent.change(notes, { target: { value: Array.from({ length: 13 }, (_, i) => i).join('\n') } });
    expect(save).toBeDisabled();
    fireEvent.change(notes, { target: { value: '  Avans \n\n İş  yemeği ' } });
    await user.click(save);
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm1')[0]?.body).toMatchObject({
      askConfirm: true, noteMode: 'REQUIRED', notePresets: ['Avans', 'İş yemeği'],
    }));
  });

  it('kayıtlı bahşiş tavanını gösterir ve boşaltınca kaldırır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({
      'GET /pos/payment-methods': { ...methods, methods: [{ ...methods.methods[0], tipMaxPercent: 12 }] },
      'PATCH /pos/payment-methods/pm1': { ok: true },
    }) });
    await user.click(await screen.findByRole('button', { name: 'Nakit yöntemini düzenle' }));
    const dialog = within(await screen.findByRole('dialog'));
    const cap = dialog.getByLabelText('Bahşiş üst sınırı (%)');
    expect(cap).toHaveValue('12');
    await user.clear(cap);
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/payment-methods/pm1')[0]?.body).toMatchObject({ tipMaxPercent: null }));
  });

  it('yeni bayraklar gönderilir; kullanılan kısayolun sahibini gösterir ve seçimi engeller', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-yontemleri', { ...signedIn, routes: routes({ 'POST /pos/payment-methods': reply(201, { id: 'pm3' }) }) });
    const table = await screen.findByRole('table', { name: 'Ödeme yöntemleri' });
    const cash = within(table).getByLabelText('Nakit ayarları');
    expect(within(cash).getByText('Kısayol F1')).toBeInTheDocument();
    expect(within(cash).getByText('Hızlı ödeme')).toBeInTheDocument();
    // Sıralama tutamacı klavyeyle kullanılabilir.
    expect(within(table).getByRole('button', { name: 'Nakit: sırasını değiştir' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ödeme yöntemi ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemi ekle' });
    await user.click(within(dialog).getByLabelText('Tür'));
    await user.click(await screen.findByRole('option', { name: 'Yemek kartı' }));
    await user.type(within(dialog).getByLabelText(/^Ad/), 'Multinet');
    await user.click(within(dialog).getByLabelText('Yemek kartı sağlayıcısı'));
    await user.click(await screen.findByRole('option', { name: 'Pluxee (Sodexo)' }));
    await user.click(within(dialog).getByLabelText('Kısayol tuşu'));
    const taken = await screen.findByRole('option', { name: /F1 Nakit yönteminde/ });
    expect(taken).toHaveAttribute('aria-disabled', 'true');
    expect(api.find('POST', '/pos/payment-methods')).toHaveLength(0);
    for (const key of ['F2', 'F4', 'F6', 'F7']) expect(screen.queryByRole('option', { name: key })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'F3' }));
    await user.click(within(dialog).getByRole('switch', { name: 'Bahşiş alınabilir' }));
    const cap = within(dialog).getByLabelText('Bahşiş üst sınırı (%)');
    for (const invalid of ['0', '101', '1,5']) {
      await user.type(cap, invalid);
      expect(within(dialog).getByRole('button', { name: 'Ekle' })).toBeDisabled();
      await user.clear(cap);
    }
    await user.type(cap, '10');
    await user.click(within(dialog).getByRole('switch', { name: 'Sadakatli adisyonda kullanılabilir' }));
    await user.click(within(dialog).getByRole('button', { name: 'Ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/payment-methods')).toHaveLength(1));
    expect(api.find('POST', '/pos/payment-methods')[0].body).toMatchObject({
      kind: 'MEAL_CARD',
      name: 'Multinet',
      provider: 'PLUXEE',
      shortcutKey: 'F3',
      allowTip: true,
      tipMaxPercent: 10,
      loyaltyAllowed: false,
      fastPayment: false,
    });
  });

  it('sunucunun tekil kısayol hatasını gösterir', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/odeme-yontemleri', {
      ...signedIn,
      routes: routes({ 'PATCH /pos/payment-methods/pm2': reply(409, { code: 'SHORTCUT_TAKEN', message: 'F5 kısayolu başka bir yöntemde kullanılıyor.' }) }),
    });
    await user.click(await screen.findByRole('button', { name: 'Kredi kartı yöntemini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ödeme yöntemini düzenle' });
    await user.click(within(dialog).getByLabelText('Kısayol tuşu'));
    await user.click(await screen.findByRole('option', { name: 'F5' }));
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText('F5 kısayolu başka bir yöntemde kullanılıyor.')).toBeInTheDocument();
  });
});

const opsData = (policy: Partial<OpsAdmin['policy']> = {}): OpsAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  policy: { serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [10], onlyDefinedDiscounts: false, ...policy },
  reasonKinds: [],
  reasons: [],
  defaultReasons: {},
  discounts: [],
  rules: [],
  limits: [],
  mergeUndoMinutes: 10,
});

describe('işletme ödeme ayarları', () => {
  it('Ödeme sekmesinden çıkarken değişiklik sorulur, vazgeçilen değişiklik sonraki sekmeyi kilitlemez', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/islem-kurallari?sekme=odeme', {
      ...signedIn, routes: routes({ 'GET /pos/ops': opsData({ accountsEnabled: false }) }),
    });
    await user.click(await screen.findByRole('switch', { name: 'Cari hesap (veresiye) açık' }));
    await user.click(screen.getByRole('tab', { name: 'Servis ücreti ve indirim' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklikleri at' }));
    await screen.findByRole('region', { name: 'Servis ücreti' });
    await user.click(screen.getByRole('tab', { name: 'Ödeme' }));
    expect(await screen.findByRole('switch', { name: 'Cari hesap (veresiye) açık' })).not.toBeChecked();
    expect(api.find('PUT', '/pos/ops/policy')).toHaveLength(0);
  });

  it('cari hesap ve bahşiş dağıtımı kaydedilir; servis ücreti olduğu gibi gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/islem-kurallari?sekme=odeme', {
      ...signedIn,
      routes: routes({ 'GET /pos/ops': opsData({ accountsEnabled: false, tipDistribution: 'TAKER', branchStaffPoints: false, staffNoFreeExtras: false, excludeAccountFromAvg: false, excludeTreatFromAvg: false }), 'PUT /pos/ops/policy': { ok: true } }),
    });
    const group = await screen.findByRole('group', { name: 'Ödeme ayarları' });
    await user.click(within(group).getByRole('switch', { name: 'Cari hesap (veresiye) açık' }));
    await user.click(within(group).getByRole('switch', { name: 'Personel ek ücretli seçeneği puanla alamaz' }));
    await user.click(within(group).getByLabelText('Bahşiş kime yazılır'));
    await user.click(await screen.findByRole('option', { name: 'Ortak havuz' }));
    expect(within(group).getByText(/bölüştürülmek üzere/)).toBeInTheDocument();
    expect(screen.getByText(/0,01 ₺ eksik dahil/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ödeme ayarlarını kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/ops/policy')).toHaveLength(1));
    expect(api.find('PUT', '/pos/ops/policy')[0].body).toEqual({
      businessId: BUSINESS_ID,
      serviceChargeType: 'PERCENT',
      serviceChargeValue: 1000,
      serviceChargeAuto: true,
      serviceChargeOrderTypes: ['DINE_IN'],
      allowedDiscountRates: [10],
      onlyDefinedDiscounts: false,
      accountsEnabled: true,
      tipDistribution: 'POOL',
      branchStaffPoints: false,
      staffNoFreeExtras: true,
      excludeAccountFromAvg: false,
      excludeTreatFromAvg: false,
    });
  });
});

const items = (over: object = {}) => ({
  branchStaffPoints: false,
  categories: [
    { id: CAT, name: 'Kahveler' },
    { id: CAT2, name: 'Tatlılar' },
  ],
  items: [
    { id: ITEM, name: 'Latte', price: 8500, categoryId: CAT, categoryName: 'Kahveler', staffAllowed: false, staffPoints: null },
    { id: 'i2', name: 'Filtre kahve', price: 6000, categoryId: CAT, categoryName: 'Kahveler', staffAllowed: true, staffPoints: 30 },
  ],
  ...over,
});

describe('personel ürün puanları', () => {
  it('telefon genişliğinde ürün bilgileri izin ve puana yer bırakır', async () => {
    const query = window.matchMedia;
    window.matchMedia = q => ({ ...query(q), matches: q.includes('max-width') });
    try {
      renderApp('/panel/satis-ekrani/personel-puanlari', { ...signedIn, routes: routes({ 'GET /pos-admin/staff-points/items': items() }) });
      const table = await screen.findByRole('table', { name: 'Personel ürün puanları' });
      expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
      expect(within(table).getByRole('textbox', { name: 'Latte puanı' })).toBeVisible();
      expect(within(table).getByRole('switch', { name: 'Latte: personel alabilir' })).not.toBeChecked();
    } finally { window.matchMedia = query; }
  });

  it('satır içinde puan ve izin kaydedilir; kategori süzgeci adrese yazılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/personel-puanlari', {
      ...signedIn,
      routes: routes({ 'GET /pos-admin/staff-points/items': items(), [`PUT /pos-admin/staff-points/items/${ITEM}`]: { ok: true }, 'PUT /pos-admin/staff-points/items/i2': { ok: true } }),
    });
    const table = await screen.findByRole('table', { name: 'Personel ürün puanları' });
    const input = within(table).getByRole('textbox', { name: 'Latte puanı' });
    await user.type(input, '40{Enter}');
    await waitFor(() => expect(api.find('PUT', `/pos-admin/staff-points/items/${ITEM}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos-admin/staff-points/items/${ITEM}`)[0].body).toEqual({ staffPoints: 40 });
    await user.click(within(table).getByRole('switch', { name: 'Filtre kahve: personel alabilir' }));
    await waitFor(() => expect(api.find('PUT', '/pos-admin/staff-points/items/i2')).toHaveLength(1));
    expect(api.find('PUT', '/pos-admin/staff-points/items/i2')[0].body).toEqual({ staffAllowed: false });
    // Geçersiz puan gönderilmez.
    await user.clear(within(table).getByRole('textbox', { name: 'Filtre kahve puanı' }));
    await user.type(within(table).getByRole('textbox', { name: 'Filtre kahve puanı' }), 'abc{Enter}');
    expect(await within(table).findByText(/tam sayı yazın/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('Kategori'));
    await user.click(await screen.findByRole('option', { name: 'Tatlılar' }));
    await waitFor(() => expect(new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '').get('kategori')).toBe(CAT2));
    await waitFor(() => expect(api.find('GET', '/pos-admin/staff-points/items').some((c) => c.query.get('categoryId') === CAT2)).toBe(true));
  });

  it('kategoriye uygula önce kaç ürünün değişeceğini gösterir, sonra yazar', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(`/panel/satis-ekrani/personel-puanlari?kategori=${CAT}`, {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/staff-points/items': items(),
        'POST /pos-admin/staff-points/apply-category': (r: FakeRequest) =>
          r.body.preview
            ? { categoryName: 'Kahveler', count: 2, total: 2, items: [{ id: ITEM, name: 'Latte', fromAllowed: false, toAllowed: true, fromPoints: null, toPoints: 25 }, { id: 'i2', name: 'Filtre kahve', fromAllowed: true, toAllowed: true, fromPoints: 30, toPoints: 25 }] }
            : { categoryName: 'Kahveler', count: 2, updated: 2 },
      }),
    });
    await user.click(await screen.findByRole('button', { name: 'Kategoriye uygula' }));
    const dialog = await screen.findByRole('dialog', { name: 'Kategoriye uygula' });
    expect(within(dialog).getByRole('button', { name: 'Uygula' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Puan'), '25');
    await user.click(within(dialog).getByRole('button', { name: 'Önizle' }));
    expect(await within(dialog).findByText(/Kahveler kategorisinde 2 ürün değişecek/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Latte: Kapalı · puan yok → Alabilir · 25 puan/)).toBeInTheDocument();
    expect(api.find('POST', '/pos-admin/staff-points/apply-category')[0].body).toEqual({ businessId: BUSINESS_ID, categoryId: CAT, staffAllowed: true, staffPoints: 25, preview: true });
    await user.click(within(dialog).getByRole('button', { name: 'Uygula' }));
    expect(await within(dialog).findByText('2 ürün güncellendi.')).toBeInTheDocument();
    expect(api.find('POST', '/pos-admin/staff-points/apply-category')[1].body).toEqual({ businessId: BUSINESS_ID, categoryId: CAT, staffAllowed: true, staffPoints: 25 });
  });

  it('değişiklik geçmişi sekmesi', async () => {
    renderApp('/panel/satis-ekrani/personel-puanlari?sekme=gecmis', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/staff-points/items': items(),
        'GET /pos-admin/staff-points/logs': { items: [{ id: 'l1', itemName: 'Latte', branchName: null, fromPoints: null, toPoints: 40, fromAllowed: false, toAllowed: true, byName: 'Ayşe Yılmaz', createdAt: '2026-12-12T10:00:00.000Z' }] },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Puan değişiklik geçmişi' });
    expect(within(table).getByText('Ayşe Yılmaz')).toBeInTheDocument();
    expect(within(table).getByText('Alabilir · 40 puan')).toBeInTheDocument();
  });
});

describe('personel indirimleri (cüzdan)', () => {
  it.each(['ilk yanıtta', 'yanıt kaybolunca'] as const)('günlük puan satırda değişir; puan yükleme açıklama ve tek işlem kimliği ister (%s)', async scenario => {
    const path = `/pos-admin/staff-points/wallets/${MEMBER}/grant`;
    let attempts = 0;
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/personel-indirimleri', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/staff-points/wallets': { today: '2026-12-13', items: [{ membershipId: MEMBER, name: 'Deniz Kaya', balance: 120, dailyPoints: 50, usedToday: 20, dailyLeft: 30, available: 150 }] },
        [`PUT /pos-admin/staff-points/wallets/${MEMBER}`]: { ok: true },
        [`POST ${path}`]: () => {
          if (scenario === 'yanıt kaybolunca' && ++attempts === 1) throw new TypeError('Failed to fetch');
          return reply(200, { ok: true });
        },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Personel puanları' });
    expect(within(table).getByText('150')).toBeInTheDocument();
    const daily = within(table).getByRole('textbox', { name: 'Deniz Kaya günlük puanı' });
    await user.clear(daily);
    await user.type(daily, '60{Enter}');
    await waitFor(() => expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)).toHaveLength(1));
    expect(api.find('PUT', `/pos-admin/staff-points/wallets/${MEMBER}`)[0].body).toEqual({ businessId: BUSINESS_ID, dailyPoints: 60 });

    await user.click(within(table).getByRole('button', { name: 'Deniz Kaya: puan yükle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Puan yükle: Deniz Kaya' });
    await user.type(within(dialog).getByLabelText(/^Puan/), '100');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(within(dialog).getByText(/Açıklama yazın/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/^Açıklama/), 'Ay sonu');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
    const first = api.find('POST', path)[0].body;
    expect(first).toEqual({
      businessId: BUSINESS_ID, points: 100, note: 'Ay sonu',
      clientRequestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
    });
    if (scenario === 'yanıt kaybolunca') {
      await within(dialog).findByText(/Kayıt yapılmış olabilir/);
      await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    }
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', path).map(r => r.body)).toEqual(scenario === 'yanıt kaybolunca' ? [first, first] : [first]);
  });
});

describe('ödeme raporları', () => {
  const payment = { id: 'p1', createdAt: '2026-12-12T10:00:00.000Z', ticketNumber: 42, saleId: SALE, branchName: 'Kadıköy', methodName: 'Kredi kartı', kind: 'CARD', amount: 12_000, tip: 1_000, status: 'FAILED', statusLabel: 'Başarısız', failureMessage: 'Kart reddedildi', source: 'TERMINAL', sourceLabel: 'POS cihazı', bankName: 'Garanti', takenByName: 'Deniz Kaya' };

  it('süzgeçler adreste ve sunucu yolunda; fiş no fişi açar; CSV aynı süzgeçlerle iner', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?bas=2026-12-01&bit=2026-12-13', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/payments': (r: FakeRequest) =>
          r.query.get('format') === 'csv'
            ? 'a;b'
            : { report: 'payments', scopeLabel: 'Kadıköy', count: 1, rows: [payment], totals: { FAILED: { count: 1, amount: 12_000, tip: 1_000 } }, options: { statuses: [{ key: 'SUCCESS', label: 'Başarılı' }, { key: 'FAILED', label: 'Başarısız' }], methods: [{ id: 'pm2', name: 'Kredi kartı', kind: 'CARD' }], banks: ['Garanti'], sources: [{ key: 'TERMINAL', label: 'POS cihazı' }] } },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Ödemeler' });
    expect(within(table).getByText('Kart reddedildi', { exact: false })).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Fiş 42 ayrıntısı' })).toHaveAttribute('href', `/panel/fisler?fis=${SALE}`);
    expect(api.find('GET', '/pos-admin/reports/payments')[0].query.get('deleted')).toBe('exclude');

    await user.click(screen.getByLabelText('Durum'));
    await user.click(await screen.findByRole('option', { name: 'Başarısız' }));
    await user.click(screen.getByLabelText('Banka'));
    await user.click(await screen.findByRole('option', { name: 'Garanti' }));
    await user.click(screen.getByLabelText('Silinmiş'));
    await user.click(await screen.findByRole('option', { name: 'Silinenler dahil' }));
    await waitFor(() => {
      const search = new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');
      expect(search.get('durum')).toBe('FAILED');
      expect(search.get('silinen')).toBe('include');
      expect(search.get('banka')).toBe('Garanti');
    });
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/payments').some((c) => c.query.get('status') === 'FAILED' && c.query.get('deleted') === 'include')).toBe(true));

    await user.click(screen.getByRole('button', { name: 'XLSX indir' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/payments').some(c => c.query.get('format') === 'xlsx' && c.query.get('status') === 'FAILED')).toBe(true));
    await user.click(screen.getByRole('button', { name: 'CSV indir' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/payments').some((c) => c.query.get('format') === 'csv')).toBe(true));
    const csv = api.find('GET', '/pos-admin/reports/payments').find((c) => c.query.get('format') === 'csv')!;
    expect(csv.query.get('status')).toBe('FAILED');
    expect(csv.query.get('bank')).toBe('Garanti');
    await user.click(screen.getByRole('button', { name: 'PDF indir' }));
    const pdf = api.find('GET', '/pos-admin/reports/payments').find(c => c.query.get('format') === 'pdf')!;
    expect(pdf.query.get('limit')).toBeNull();
    expect(pdf.query.get('offset')).toBeNull();
    expect(pdf.query.get('status')).toBe('FAILED');
    expect(pdf.query.get('bank')).toBe('Garanti');
    expect(pdf.query.get('deleted')).toBe('include');
    expect(api.find('GET', '/pos-admin/reports/payments').some((c) => !c.query.get('format') && c.query.get('bank') === 'Garanti')).toBe(true);
    expect(csv.query.get('limit')).toBeNull();
  });

  it('boş durum ve sekme adreste', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/odeme-raporlari?sekme=iadeler', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/refunds': { report: 'refunds', count: 0, rows: [], totals: { amount: 0 } },
        'GET /pos-admin/reports/accounts': { rows: [{ partyId: 'pa1', name: 'Kaya Ltd.', phone: '0532', balance: -45_000, allowNegative: true, creditLimit: 100_000, remainingLimit: 55_000, overdue: true, overdueAmount: 45_000, lastEntryAt: '2026-12-01T10:00:00.000Z' }], totals: { count: 1, debt: -45_000, credit: 0, overdueAmount: 45_000, overdueCount: 1 } },
      }),
    });
    expect(await screen.findByText('İadeler: kayıt yok')).toBeInTheDocument();
    const tab = screen.getByRole('tab', { name: 'Cari bakiyeleri' });
    const scroll = vi.fn();
    tab.scrollIntoView = scroll;
    await user.click(tab);
    await waitFor(() => expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ inline: 'nearest' })));
    const table = await screen.findByRole('table', { name: 'Cari bakiyeleri' });
    expect(within(table).getByRole('link', { name: 'Kaya Ltd.' })).toHaveAttribute('href', '/panel/finans/cariler/pa1');
    expect(within(table).getByText('Geçti: ₺450,00')).toBeInTheDocument();
    expect(new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '').get('sekme')).toBe('cari');
    expect(screen.getByRole('button', { name: 'CSV indir' })).toBeEnabled();
  });

  it('POS-10b: çevrimdışı işareti ve süzgeci; "sonra eşle" kart ödemesi eşlenir; kasa farkı sekmesi', async () => {
    const user = userEvent.setup();
    const offlineCard = { ...payment, id: 'p9', ticketId: 'tk9', ticketNumber: 43, status: 'SUCCESS', statusLabel: 'Başarılı', failureMessage: null, amount: 9_000, tip: 0, source: 'MANUAL', sourceLabel: 'Elle', offline: true, clientAt: '2026-12-12T09:58:00.000Z', matchStatus: 'UNMATCHED', matchLabel: 'Eşlenecek' };
    const { api } = renderApp('/panel/satis-ekrani/odeme-raporlari?bas=2026-12-01&bit=2026-12-13', {
      ...signedIn,
      routes: routes({
        'GET /pos-admin/reports/payments': { report: 'payments', count: 1, rows: [offlineCard], totals: { SUCCESS: { count: 1, amount: 9_000, tip: 0 } } },
        'POST /pos-admin/tickets/tk9/payments/p9/match': { ticket: {} },
        'GET /pos-admin/reports/cash-diffs': { report: 'cash-diffs', count: 1, rows: [{ id: 'd1', createdAt: '2026-12-12T11:00:00.000Z', clientAt: '2026-12-12T10:40:00.000Z', branchName: 'Kadıköy', terminalName: 'Kasa 1', ticketNumber: 44, amount: 2_000, resolution: 'KEPT', resolutionLabel: 'Kasada fazla', reason: 'TICKET_CLOSED', reasonLabel: 'Adisyon başka cihazda kapandı', staffName: 'Ayşe Yılmaz' }], totals: { KEPT: { count: 1, amount: 2_000 } } },
      }),
    });
    const table = await screen.findByRole('table', { name: 'Ödemeler' });
    expect(within(table).getByText('Çevrimdışı')).toBeInTheDocument();
    expect(within(table).getByText('Kart: Eşlenecek')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'PDF indir' })).toBeNull();
    expect(screen.getByText(/Ortalama başarılı ödeme/).parentElement).toHaveTextContent('₺90,00');

    await user.click(screen.getByLabelText('Çevrimdışı'));
    await user.click(await screen.findByRole('option', { name: 'Yalnız çevrimdışı alınanlar' }));
    await waitFor(() => expect(api.find('GET', '/pos-admin/reports/payments').some((c) => c.query.get('offline') === 'only')).toBe(true));
    expect(new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '').get('cevrimdisi')).toBe('only');
    await user.click(screen.getByLabelText('Kart eşleme'));
    await user.click(await screen.findByRole('option', { name: 'Eşlenecek' }));
    await user.click(screen.getByRole('button', { name: 'XLSX indir' }));
    await waitFor(() => {
      const file = api.find('GET', '/pos-admin/reports/payments').find(c => c.query.get('format') === 'xlsx');
      expect(file?.query.get('offline')).toBe('only');
      expect(file?.query.get('match')).toBe('UNMATCHED');
      expect(file?.query.has('limit')).toBe(false);
    });

    await user.click(within(await screen.findByRole('table', { name: 'Ödemeler' })).getByRole('button', { name: /^Kart ödemesini eşle: fiş 43/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Kart ödemesini eşle' });
    await user.type(within(dialog).getByLabelText('Son 4 hane'), '4242');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('POST', '/pos-admin/tickets/tk9/payments/p9/match')).toHaveLength(1));
    expect(api.find('POST', '/pos-admin/tickets/tk9/payments/p9/match')[0].body).toEqual({ result: 'MATCHED', cardLast4: '4242' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Kart ödemesini eşle' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('tab', { name: 'Kasa farkı' }));
    const diffs = await screen.findByRole('table', { name: 'Kasa farkı' });
    expect(within(diffs).getByText('Kasada fazla')).toBeInTheDocument();
    expect(within(diffs).getByText('Adisyon başka cihazda kapandı')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Özet' })).toHaveTextContent('1 kayıt · ₺20,00');
    const params = new URLSearchParams(screen.getByTestId('location').getAttribute('data-search') ?? '');
    expect(params.get('sekme')).toBe('kasa-farki');
    expect(params.has('cevrimdisi')).toBe(false);
    expect(params.has('esleme')).toBe(false);
  });
});
