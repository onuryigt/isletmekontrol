import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { setLanguage, t } from '../../../i18n';
import { COMPLETE_LANGUAGES } from '../../../i18n/languages';
import { buttonProblem } from './PayButtonsEditor';
import { businessBody, orderTypesProblem } from './settingsLayers';
import type { MyAccess } from '../../../api/types';
import type { PosTerminal } from '../../../lib/pos';
import { DEFAULT_SETTINGS, type PosSettingsAdmin, type SettingKey, type TerminalProfileAdmin, TILL_OFFLINE_OPS } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const P1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const T1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const T2 = 'abababab-abab-4bab-8bab-abababababab';

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const profile = (over: Partial<TerminalProfileAdmin> = {}): TerminalProfileAdmin => ({
  id: P1,
  name: 'Salon el terminali',
  role: 'ORDER',
  settings: { autoLockSec: 30 },
  effective: { ...DEFAULT_SETTINGS, autoLockSec: 30 },
  archived: false,
  terminalCount: 1,
  updatedByName: 'Ayşe Yılmaz',
  ...over,
});

const settings = (over: Partial<PosSettingsAdmin> = {}): PosSettingsAdmin => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  settings: {},
  effective: DEFAULT_SETTINGS,
  defaults: DEFAULT_SETTINGS,
  keys: Object.keys(DEFAULT_SETTINGS) as SettingKey[],
  updatedByName: null,
  updatedAt: null,
  roles: [],
  profiles: [profile()],
  ...over,
});

const terminal = (over: Partial<PosTerminal> = {}): PosTerminal => ({
  id: T1,
  name: 'Bar kasası',
  branchId: BRANCH_ID,
  branchName: 'Kadıköy',
  businessId: BUSINESS_ID,
  businessName: 'Yılmaz Kafe',
  status: 'PAIRED',
  tokenPrefix: 'ipt_abc123',
  pairingExpiresAt: null,
  pairedAt: '2026-12-01T09:00:00.000Z',
  lastSeenAt: '2026-12-12T09:00:00.000Z',
  lastStaffName: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  profileId: null,
  profileName: null,
  role: 'CASHIER',
  settings: {},
  bridgeTerminalId: null,
  bridgeTerminalName: null,
  ...over,
});

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/settings': settings(),
  'GET /pos/terminals': [terminal(), terminal({ id: T2, name: 'Salon tableti', profileId: P1, profileName: 'Salon el terminali', role: 'ORDER' })],
  'GET /pos/staff': [],
  ...extra,
});

const SETTINGS_PATH = '/panel/satis-ekrani/ayarlar';

describe('satış ekranı ayarları ve profiller', () => {
  it.each([true, false])('fişsiz iade yalnız destekleniyorsa açılır (%s)', async supported => {
    const data = settings({ keys: settings().keys.filter(key => supported || key !== 'looseRefund') });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const option = section.queryByLabelText('Fişsiz iade');
    if (!supported) {
      expect(option).toBeNull();
      return;
    }
    expect(option).not.toBeChecked();
    await userEvent.click(option!);
    await userEvent.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toEqual({ businessId: BUSINESS_ID, settings: { looseRefund: true } }));
  });

  it('ödeme düğmeleri değişmedikçe gönderilmez, son düğme açıkça temizlenir', () => {
    const saved = { payButtons: [{ name: 'İş  yemeği', steps: [{ type: 'PAY' as const, paymentMethodId: P1 }] }] };
    expect(businessBody({ ...saved, autoLockSec: 30 }, saved)).toEqual({ autoLockSec: 30 });
    expect(businessBody({ payButtons: [] }, saved)).toEqual({ payButtons: null });
    expect(buttonProblem([...saved.payButtons, { ...saved.payButtons[0], name: ' iş yemeği ' }])).toBeTruthy();
  });

  it('düğme yöntemi çekmeceyi açamıyorsa kaydetmez, adım kaldırılınca kaydeder', async () => {
    const data = settings({ keys: ['payButtons'] });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
      'GET /pos/payment-methods': { methods: [
        { id: P1, name: 'Kasada nakit', kind: 'CASH', openDrawer: true },
        { id: T1, name: 'Banka kartı', kind: 'CARD', terminalType: 'NONE', openDrawer: false },
        { id: 'acct', name: 'Deftere yaz', kind: 'ACCOUNT' },
      ] },
    }) });
    fireEvent.click(await screen.findByRole('button', { name: /Ödeme düğmeleri/ }));
    fireEvent.click(screen.getByText('Ödeme düğmesi ekle'));
    fireEvent.change(screen.getByLabelText('Düğme adı'), { target: { value: 'Kasa' } });
    await screen.findByText('Banka kartı');
    expect(screen.queryByText('Deftere yaz')).toBeNull();
    const method = screen.getByLabelText('Ödeme yöntemi');
    const save = screen.getByText('Ayarları kaydet');
    fireEvent.change(method, { target: { value: T1 } });
    expect(screen.getByText('+ Çekmeceyi aç')).toBeDisabled();
    fireEvent.change(method, { target: { value: P1 } });
    fireEvent.click(screen.getByText('+ Çekmeceyi aç'));
    fireEvent.change(method, { target: { value: T1 } });
    expect(save).toBeDisabled();
    expect(screen.getByText(/Bu yöntem çekmeceyi açamaz/)).toBeVisible();
    fireEvent.click(screen.getByText('Adımı kaldır'));
    fireEvent.click(save);
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toMatchObject({ settings: {
      payButtons: [{ name: 'Kasa', steps: [{ type: 'PAY', paymentMethodId: T1 }] }],
    } }));
  });

  it('ödeme düğmesi adımları tek ödeme çevresinde sıralanır ve son ekran sonda kalır', async () => {
    const data = settings({ keys: ['payButtons'] });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
      'GET /pos/payment-methods': { methods: [{ id: P1, name: 'Yemek kartı', kind: 'MEAL_CARD', terminalType: 'NONE', openDrawer: true }, { id: T1, name: 'Eski kart', archived: true }] },
    }) });
    fireEvent.click(await screen.findByRole('button', { name: /Ödeme düğmeleri/ }));
    fireEvent.click(screen.getByText('Ödeme düğmesi ekle'));
    const save = screen.getByText('Ayarları kaydet');
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Düğme adı'), { target: { value: 'Öğlen' } });
    await screen.findByText('Yemek kartı');
    expect(screen.queryByText('Eski kart')).toBeNull();
    fireEvent.change(screen.getByLabelText('Ödeme yöntemi'), { target: { value: P1 } });
    for (const label of ['Sonraki ekran', 'Fiş yazdır', 'Çekmeceyi aç', 'Onay sorusu']) fireEvent.click(screen.getByText('+ ' + label));
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Onay sorusu'), { target: { value: 'Kart okundu mu?' } });
    fireEvent.click(screen.getByText('Yukarı taşı'));
    act(() => { save.click(); save.click(); });
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toMatchObject({ settings: {
      payButtons: [{ name: 'Öğlen', steps: [
        { type: 'CONFIRM', text: 'Kart okundu mu?' }, { type: 'PAY', paymentMethodId: P1 },
        { type: 'DRAWER' }, { type: 'PRINT' }, { type: 'GO', to: 'TABLES' },
      ] }],
    } }));
    expect(api.find('PUT', '/pos/settings')).toHaveLength(1);
  });
  it.each([true, false])('menü dışı satış yalnız destekleniyorsa açılır (%s)', async supported => {
    const data = settings({ keys: settings().keys.filter(key => supported || key !== 'customItems') });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const option = section.queryByLabelText('Menü dışı ürün satışı');
    if (!supported) {
      expect(option).toBeNull();
      return;
    }
    expect(option).not.toBeChecked();
    await userEvent.click(option!);
    await userEvent.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toEqual({ businessId: BUSINESS_ID, settings: { customItems: true } }));
  });

  it('işletme ayarında yalnız değiştirilen anahtar gönderilir; varsayılan göstergesi ve sıfırla', async () => {
    const user = userEvent.setup();
    let stored = settings();
    const { api } = renderApp(SETTINGS_PATH, {
      ...signedIn,
      routes: routes({
        'GET /pos/settings': () => stored,
        'PUT /pos/settings': (r: FakeRequest) => (stored = settings({ settings: r.body.settings })),
      }),
    });
    const section = await screen.findByRole('region', { name: 'İşletme geneli' });
    const save = within(section).getByRole('button', { name: 'Ayarları kaydet' });
    expect(save).toBeDisabled();
    expect(within(section).queryByLabelText('Yemek platformu siparişlerini otomatik eşitle')).toBeNull();
    await user.click(within(section).getByLabelText('Bir masada birden çok adisyon'));
    expect(within(section).getByText('Varsayılan: Kapalı')).toBeInTheDocument();
    // Değiştirip geri almak: sıfırla ile anahtar düşer.
    await user.click(within(section).getByLabelText('Masa kartında garson adı'));
    await user.click(within(section).getByRole('button', { name: 'Masa kartında garson adı: Sıfırla' }));
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, settings: { multiTicket: true } });
    expect(await within(section).findByText(/Ayarlar kaydedildi/)).toBeInTheDocument();
  });

  it('uzun açık adisyon süresi 45 dakikaya iner, yöneticiye bildirim kapatılır; anahtar profilde yoktur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }) }) });
    const section = await screen.findByRole('region', { name: 'İşletme geneli' });
    const notice = within(section).getByRole('switch', { name: 'Uzun açık adisyonu yöneticiye bildir' });
    expect(notice).toBeChecked();
    await user.click(notice);
    await user.click(within(section).getByRole('combobox', { name: /Eşik/ }));
    await user.click(await screen.findByRole('option', { name: '45 dk' }));
    await user.click(within(section).getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, settings: { staleNotice: false, staleMinutes: 45 } });
    await user.click(within(await screen.findByRole('listitem', { name: 'Profil Salon el terminali' })).getByRole('button', { name: 'Salon el terminali profilini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salon el terminali profili' });
    expect(within(dialog).queryByRole('switch', { name: 'Uzun açık adisyonu yöneticiye bildir' })).toBeNull();
  });

  it('"İşlemler" grubunda altı açıklama zorunluluğu anahtarı görünür ve kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }) }) });
    const section = await screen.findByRole('region', { name: 'İşletme geneli' });
    const group = within(section).getByRole('group', { name: 'İşlemler' });
    expect(within(group).getAllByRole('switch').map((el) => el.closest('label')?.textContent)).toEqual([
      'İkramda açıklama zorunlu',
      'İptalde açıklama zorunlu',
      'Zayide açıklama zorunlu',
      'Adisyon iptalinde açıklama zorunlu',
      'İndirimde açıklama zorunlu',
      'Fiyat değiştirmede açıklama zorunlu',
    ]);
    expect(within(group).getByText(/Sebep seçimi her zaman sorulur/)).toBeInTheDocument();
    await user.click(within(group).getByRole('switch', { name: 'İkramda açıklama zorunlu' }));
    await user.click(within(section).getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, settings: { noteOnTreat: true } });
  });

  it('hazır açılış tutarları kuruşla ve önceki ayarlarla birlikte kaydedilir', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { noteOnTreat: true } }),
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const input = section.getByLabelText('Açılış kasası');
    const add = section.getByRole('button', { name: 'Açılış kasası · Ekle' });
    for (const value of ['500,25', '0']) {
      await user.type(input, value);
      await user.click(add);
    }
    for (const value of ['500,25', '20000000,01', '-1', '1,111']) {
      await user.clear(input);
      await user.type(input, value);
      expect(add).toBeDisabled();
    }
    await user.clear(input);
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body.settings).toEqual({ noteOnTreat: true, openingPresets: [0, 50025] });
  });

  it.each(COMPLETE_LANGUAGES.filter(l => l !== 'tr'))('sipariş türü uyarıları %s dilinde adları ve sıra numarasını korur', async language => {
    await setLanguage(language, { remember: false });
    expect(orderTypesProblem(['İçecek', 'içecek'])).not.toBe('Aynı sipariş türü iki kez yazılmış.');
    expect(orderTypesProblem([''])).toMatch(/1.*30/);
    expect(orderTypesProblem(Array(13).fill('A'))).toContain('12');
    const remove = t('Sipariş türü {no} kaldır', { no: 3 });
    expect(remove).toContain('3');
    expect(remove).not.toContain('Sipariş türü');
    for (const message of [
      'Kaydederseniz şu adlara bağlı fiyatlar ve kampanyalar yeni adlara aktarılmaz: {adlar}.',
      'Artık tanımlı olmayan sipariş türleri: {adlar}. Bu adlar yeni siparişlerde fiyatı değiştirmez. Türleri güncellemek için eski seçimleri kaldırın.',
    ]) {
      const warning = t(message, { adlar: 'Gel al' });
      expect(warning).toContain('Gel al');
      expect(warning).not.toEqual(message.replace('{adlar}', 'Gel al'));
    }
  });

  it('işletme sipariş türlerini temizler, Türkçe tekrarı reddeder ve zorunluluğu kaydeder', async () => {
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { noteOnTreat: true, orderTypes: ['İç servis'] } }),
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const save = section.getByRole('button', { name: 'Ayarları kaydet' });
    await user.click(section.getByRole('button', { name: 'Sipariş türü ekle' }));
    expect(save).toBeDisabled();
    const field = section.getByLabelText('Sipariş türü 2');
    fireEvent.change(field, { target: { value: ' iç  SERVİS ' } });
    expect(save).toBeDisabled();
    expect(section.getByText(/Aynı sipariş türü/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'A'.repeat(31) } });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: ' Gel   al ' } });
    await user.click(section.getByRole('switch', { name: /sipariş türü seçimini/ }));
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({
      noteOnTreat: true, orderTypes: ['İç servis', 'Gel al'], orderTypeRequired: true,
    }));
  });

  it('son tür kaldırıldığında zorunlu seçim de kalkar, vazgeç iki ayarı geri getirir', async () => {
    const user = userEvent.setup({ delay: null });
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { orderTypes: ['Gel al'], orderTypeRequired: true } }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const required = section.getByRole('switch', { name: /sipariş türü seçimini/ });
    await user.click(section.getByRole('button', { name: 'Sipariş türü 1 kaldır' }));
    expect(required).not.toBeChecked();
    expect(required).toBeDisabled();
    expect(section.getByRole('alert')).toHaveTextContent(/aktarılmaz: Gel al/);
    await user.click(section.getByRole('button', { name: 'Vazgeç' }));
    expect(section.queryByText(/aktarılmaz/)).toBeNull();
    expect(required).toBeChecked();
    expect(section.getByLabelText('Sipariş türü 1')).toHaveValue('Gel al');
  });

  it('sunucu yalnız tür adını destekliyorsa zorunluluk ve tür düzenleyicisi gizlenir', async () => {
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ keys: settings().keys.filter(key => key !== 'orderTypeRequired') }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    expect(section.queryByText('Sipariş türü ekle')).not.toBeInTheDocument();
    expect(section.queryByText(/sipariş türü seçimini/)).not.toBeInTheDocument();
  });

  it('hazır açılış anahtarı eski sunucuda yoksa alan görünmez', async () => {
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ keys: settings().keys.filter(key => key !== 'openingPresets') }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    expect(section.queryByLabelText('Açılış kasası')).toBeNull();
  });

  it('"Ödeme" grubu (POS-5): kendiliğinden kapanma, tutar başlangıcı ve bahşiş yüzdeleri kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }) }) });
    const section = await screen.findByRole('region', { name: 'İşletme geneli' });
    const group = within(section).getByRole('group', { name: 'Ödeme' });
    await user.click(within(group).getByRole('switch', { name: 'Ödeme tamamlanınca adisyonu kapat' }));
    await user.click(within(group).getByLabelText('Ödeme tutarının başlangıcı'));
    await user.click(await screen.findByRole('option', { name: 'Boş' }));
    const tips = within(group).getByLabelText('Bahşiş yüzdeleri');
    await user.clear(tips);
    await user.type(tips, '5, 300');
    expect(within(group).getByText(/1 ile 100 arasında/)).toBeInTheDocument();
    const save = within(section).getByRole('button', { name: 'Ayarları kaydet' });
    expect(save).toBeDisabled();
    fireEvent.change(within(section).getByLabelText('Ayar ara'), { target: { value: 'Masa' } });
    expect(save).toBeDisabled();
    save.click();
    expect(api.find('PUT', '/pos/settings')).toHaveLength(0);
    await user.click(within(section).getByRole('button', { name: 'Süzgeci temizle' }));
    await user.clear(tips);
    await user.type(tips, '10, 5, 20');
    await user.click(within(section).getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, settings: { autoCloseOnPaid: false, defaultPaymentAmount: 'EMPTY', tipPresets: [5, 10, 20] } });
  });

  it('geçersiz yüzde hazır profil uygulanınca kaybolmaz, Vazgeç ilk yüzdeleri geri getirir', async () => {
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({}) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const tips = () => section.getByLabelText('Bahşiş yüzdeleri') as HTMLInputElement;
    const initial = tips().value;
    fireEvent.change(tips(), { target: { value: '1%5' } });
    fireEvent.click(section.getByRole('button', { name: 'Kafe' }));
    fireEvent.click(section.getByRole('button', { name: 'Taslağa uygula' }));
    expect(tips()).toHaveValue('1%5');
    expect(section.getByRole('button', { name: 'Ayarları kaydet' })).toBeDisabled();
    fireEvent.click(section.getByRole('button', { name: 'Vazgeç' }));
    fireEvent.click(section.getByRole('button', { name: 'Süzgeci temizle' }));
    expect(tips()).toHaveValue(initial);
    expect(tips()).not.toBeInvalid();
  });

  it('kesintide taşıma işletmede açılıp kapatılır, çevrimdışı satış kapalıyken seçilemez', async () => {
    let offline = { enabled: true, maxMinutes: 240, allowCash: false, moveTable: false };
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': () => settings({ offline }),
      'PUT /pos/settings': (r: FakeRequest) => settings({ offline: (offline = { ...offline, ...r.body.offline }) }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'Çevrimdışı satış' }));
    const move = section.getByRole('switch', { name: 'Kesintide masa taşımaya izin ver' });
    const sales = section.getByRole('switch', { name: /Kesikken satışa devam/ });
    const save = section.getByRole('button', { name: 'Çevrimdışı ayarını kaydet' });
    expect(move).not.toBeChecked();
    fireEvent.click(sales);
    expect(move).toBeDisabled();
    fireEvent.click(sales);
    for (const [index, value] of [true, false].entries()) {
      fireEvent.click(move);
      await waitFor(() => expect(save).toBeEnabled());
      fireEvent.click(save);
      await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(index + 1));
      expect(api.find('PUT', '/pos/settings')[index].body).toMatchObject({
        businessId: BUSINESS_ID, offline: { enabled: true, allowCash: false, moveTable: value },
      });
      await section.findByText('Çevrimdışı ayarı kaydedildi.');
      expect(move).toBeEnabled();
    }
  });

  it('sunucu bilmiyorsa bağlantı düğmeleri görünmez', async () => {
    const base = settings({});
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': () => ({ ...base, keys: base.keys.filter((k) => k !== 'tillLinks') }) }) });
    await screen.findByText('Ayarları kaydet');
    expect(screen.queryByText(/Bağlantı düğmeleri/)).toBeNull();
  });

  it('bağlantı düğmesi eklenir, yanlış adres kaydedilemez', async () => {
    let now = settings({});
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': () => ({ ...now, keys: [...now.keys, 'tillLinks'] }), 'PUT /pos/settings': (q: FakeRequest) => (now = { ...now, settings: q.body.settings }) }) });
    fireEvent.click(await screen.findByText('Bağlantı düğmeleri (0/6)'));
    fireEvent.click(screen.getByText('Bağlantı düğmesi ekle'));
    fireEvent.change(screen.getByLabelText('Düğme adı'), { target: { value: 'Kurye' } });
    fireEvent.change(screen.getByLabelText('Açılacak adres'), { target: { value: 'kurye' } });
    expect(screen.getByText(/Kurye · Bağlantı https/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Açılacak adres'), { target: { value: 'https://kurye.example/{adisyon}' } });
    fireEvent.click(screen.getByText('Ayarları kaydet'));
    await screen.findByText(/Ayarlar kaydedildi/);
    expect(api.find('PUT', '/pos/settings')[0].body.settings.tillLinks).toEqual([{ name: 'Kurye', url: 'https://kurye.example/{adisyon}' }]);
  });

  it('bağlantı düğmesinin görüneceği ekranlar, rengi ve boyu seçilir; eski sunucuda seçenek çıkmaz', async () => {
    const link = { name: 'Kurye', url: 'https://kurye.example' };
    let now = settings({ settings: { tillLinks: [{ ...link, screens: ['CLOSED'] }] }, tillLinkFor: { screens: ['PAYMENT', 'DISCOUNT', 'REFUND', 'CLOSED', 'YENI'] } });
    const open = (body: () => object) => renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': body, 'PUT /pos/settings': (q: FakeRequest) => (now = { ...now, settings: q.body.settings }) }) });
    const withKey = (s: typeof now) => ({ ...s, keys: [...s.keys, 'tillLinks'] });
    const { api, unmount } = open(() => withKey(now));
    fireEvent.click(await screen.findByText('Bağlantı düğmeleri (1/6)'));
    const where = within(screen.getByRole('group', { name: 'Kurye · Görüneceği ekranlar' }));
    expect(where.getAllByRole('checkbox')).toHaveLength(4);
    expect(where.getByRole('checkbox', { name: 'Kapanmış adisyon' })).toBeChecked();
    fireEvent.click(where.getByRole('checkbox', { name: 'Kapanmış adisyon' }));
    fireEvent.click(where.getByRole('checkbox', { name: 'İade' }));
    fireEvent.click(where.getByRole('checkbox', { name: 'Ödeme ve hesap bölme' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Büyük düğme' }));
    fireEvent.click(screen.getByText('Ayarları kaydet'));
    await screen.findByText(/Ayarlar kaydedildi/);
    expect(api.find('PUT', '/pos/settings')[0].body.settings.tillLinks).toEqual([{ ...link, screens: ['PAYMENT', 'REFUND'], wide: true }]);
    unmount();
    open(() => withKey({ ...settings({ settings: { tillLinks: [link] } }) }));
    fireEvent.click(await screen.findByText('Bağlantı düğmeleri (1/6)'));
    expect(screen.queryByRole('group', { name: /Görüneceği ekranlar/ })).toBeNull();
  });

  describe('kesintide indirim ve iptal', () => {
    const NAME = 'Kesintide indirim, ikram, iptal ve zayiye izin ver';
    const ready = TILL_OFFLINE_OPS.ready;
    afterEach(() => { TILL_OFFLINE_OPS.ready = ready; });
    const open = async (offline: object) => {
      let now = { enabled: true, maxMinutes: 240, allowCash: true, ...offline };
      const r = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': () => settings({ offline: now }), 'PUT /pos/settings': (q: FakeRequest) => settings({ offline: (now = { ...now, ...q.body.offline }) }) }) });
      return { ...r, card: within(await screen.findByRole('region', { name: 'Çevrimdışı satış' })) };
    };

    it('kasa ya da sunucu desteklemiyorsa görünmez', async () => {
      TILL_OFFLINE_OPS.ready = false;
      const a = await open({ allowOps: false });
      expect(a.card.queryByRole('switch', { name: NAME })).toBeNull();
      a.unmount();
      TILL_OFFLINE_OPS.ready = true;
      expect((await open({})).card.queryByRole('switch', { name: NAME })).toBeNull();
    });

    it('ikisi de destekliyorsa açılıp kaydedilir', async () => {
      TILL_OFFLINE_OPS.ready = true;
      const { api, card } = await open({ allowOps: false });
      fireEvent.click(card.getByRole('switch', { name: NAME }));
      fireEvent.click(card.getByRole('button', { name: 'Çevrimdışı ayarını kaydet' }));
      await card.findByText('Çevrimdışı ayarı kaydedildi.');
      expect(api.find('PUT', '/pos/settings')[0].body.offline).toMatchObject({ enabled: true, allowOps: true });
      expect(card.getByRole('switch', { name: NAME })).toBeChecked();
    });
  });

  it('POS-10b: çevrimdışı satış kartı nakit, kart "sonra eşle" ve mutfağa gönderme ayarını yalnız `offline` ile kaydeder', async () => {
    const user = userEvent.setup();
    let offline = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK' as 'ASK' | 'AUTO' };
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': () => settings({ offline }), 'PUT /pos/settings': (r: FakeRequest) => settings({ offline: (offline = { ...offline, ...r.body.offline }) }) }) });
    const card = await screen.findByRole('region', { name: 'Çevrimdışı satış' });
    expect(within(card).queryByRole('switch', { name: /Kesintide masa/ })).toBeNull();
    expect(within(card).getByRole('switch', { name: /Kesikken nakit ödeme alınsın/ })).toBeChecked();
    await user.click(within(card).getByRole('switch', { name: /sonra eşle/ }));
    await user.click(within(card).getByLabelText('Bağlantı gelince mutfağa gönderme'));
    await user.click(await screen.findByRole('option', { name: 'Kendiliğinden gönder' }));
    const minutes = within(card).getByLabelText('En uzun kesinti (dakika)');
    await user.clear(minutes);
    await user.type(minutes, '20');
    expect(within(card).getByText('30 ile 720 dakika arasında olmalı.')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Çevrimdışı ayarını kaydet' })).toBeDisabled();
    await user.clear(minutes);
    await user.type(minutes, '300');
    await user.click(within(card).getByRole('button', { name: 'Çevrimdışı ayarını kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, offline: { enabled: true, maxMinutes: 300, allowCash: true, cardLater: true, kitchenOnSync: 'AUTO' } });
    expect(await within(card).findByText('Çevrimdışı ayarı kaydedildi.')).toBeInTheDocument();
  });

  it('profilde yalnız değişen anahtar gönderilir ve kalıtım gösterilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ [`PATCH /pos/terminal-profiles/${P1}`]: profile() }) });
    const card = await screen.findByRole('listitem', { name: 'Profil Salon el terminali' });
    expect(within(card).getByText(/1 terminalde · 1 ayar işletmeden farklı/)).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Salon el terminali profilini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salon el terminali profili' });
    expect(within(dialog).getByText('İşletmeden: 5 dk')).toBeInTheDocument();
    expect(within(dialog).getAllByText('İşletmeden: Açık').length).toBeGreaterThan(0);
    await user.click(within(dialog).getByLabelText('Bir masada birden çok adisyon'));
    const tips = within(dialog).getByLabelText('Bahşiş yüzdeleri');
    const before = (tips as HTMLInputElement).value;
    fireEvent.change(tips, { target: { value: '5, 300' } });
    expect(within(dialog).getByRole('button', { name: 'Profili kaydet' })).toBeDisabled();
    fireEvent.submit(within(dialog).getByRole('button', { name: 'Profili kaydet' }).closest('form')!);
    expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)).toHaveLength(0);
    fireEvent.change(tips, { target: { value: before } });
    await user.click(within(dialog).getByRole('button', { name: 'Profili kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)[0].body).toEqual({ name: 'Salon el terminali', role: 'ORDER', settings: { autoLockSec: 30, multiTicket: true } });
  });

  it('"işletmeye bırak" anahtarı profilden siler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ [`PATCH /pos/terminal-profiles/${P1}`]: profile({ settings: {} }) }) });
    await user.click(await screen.findByRole('button', { name: 'Salon el terminali profilini düzenle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salon el terminali profili' });
    await user.click(within(dialog).getByRole('button', { name: 'Hareketsizlikte PIN ekranına dön: İşletmeye bırak' }));
    expect(within(dialog).queryByRole('button', { name: /İşletmeye bırak/ })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Profili kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)[0].body.settings).toEqual({});
  });

  it('hazır profil tek tıkla eklenir; var olan hazır profil pasiftir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'POST /pos/terminal-profiles': reply(201, profile({ id: 'p2', name: 'Bar' })) }) });
    expect(await screen.findByRole('button', { name: 'Salon el terminali profili zaten var' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Hazır profil ekle: Bar' }));
    await waitFor(() => expect(api.find('POST', '/pos/terminal-profiles')).toHaveLength(1));
    expect(api.find('POST', '/pos/terminal-profiles')[0].body).toEqual({ businessId: BUSINESS_ID, name: 'Bar', role: 'CASHIER', settings: { startPage: 'QUICK', tableSales: true } });
  });

  it('kullanılan profil arşivlenmek istenince sunucunun mesajı gösterilir', async () => {
    const user = userEvent.setup();
    renderApp(SETTINGS_PATH, {
      ...signedIn,
      routes: routes({ [`PATCH /pos/terminal-profiles/${P1}`]: reply(409, { statusCode: 409, code: 'POS_PROFILE_IN_USE', message: 'Bu profil 1 terminalde kullanılıyor; önce terminallerin profilini değiştirin.' }) }),
    });
    await user.click(await screen.findByRole('button', { name: 'Salon el terminali profilini arşivle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Profili arşivle' });
    await user.click(within(dialog).getByRole('button', { name: 'Arşivle' }));
    expect(await within(dialog).findByText(/1 terminalde kullanılıyor/)).toBeInTheDocument();
  });
});

describe('terminaller: profil, köprü ve özel ayar (POS-3)', () => {
  it('yemek kanalını izlemeyi yalnız seçilen satış terminalinde açıkça etkinleştirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      [`PATCH /pos/terminals/${T1}`]: terminal({ settings: { marketplaceWatch: true } }),
    }) });
    const name = 'Bar kasası: bu terminale özel ayarlar';
    await user.click(await screen.findByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog', { name }));
    const control = dialog.getByLabelText('Yemek platformu siparişlerini otomatik eşitle');
    expect(control).not.toBeChecked();
    expect(dialog.getByText(/satış ekranı açık ve görünürken test köprüsü/)).toHaveTextContent('otomatik kabul');
    await user.click(control);
    expect(control).toBeChecked();
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminals/${T1}`)[0].body).toEqual({ settings: { marketplaceWatch: true } });
    expect(api.find('PATCH', `/pos/terminals/${T2}`)).toHaveLength(0);
  });

  it('mutfak ekranında platform eşitleme anahtarı sunmaz', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/terminals': [terminal({ profileId: P1, role: 'KDS' })],
      'GET /pos/settings': settings({ profiles: [profile({ role: 'KDS' })] }),
    }) });
    const name = 'Bar kasası: bu terminale özel ayarlar';
    await user.click(await screen.findByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog', { name }));
    expect(dialog.queryByLabelText('Yemek platformu siparişlerini otomatik eşitle')).toBeNull();
  });

  it('profil ve köprü seçimi PATCH gövdesiyle gider; rol ve geçerli ayar görünür', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({ [`PATCH /pos/terminals/${T1}`]: terminal() }) });
    const list = await screen.findByRole('list', { name: 'Terminaller' });
    const tablet = within(list).getByRole('listitem', { name: 'Terminal Salon tableti' });
    expect(within(tablet).getByText('Sipariş terminali (ödeme alamaz)')).toBeInTheDocument();
    expect(await within(tablet).findByText(/kilit 30 sn/)).toBeInTheDocument();

    const bar = within(list).getByRole('listitem', { name: 'Terminal Bar kasası' });
    expect(within(bar).getByText('Kasa (sipariş ve ödeme)')).toBeInTheDocument();
    await user.click(within(bar).getByRole('combobox', { name: /^Profil/ }));
    await user.click(await screen.findByRole('option', { name: /Salon el terminali/ }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminals/${T1}`)[0].body).toEqual({ profileId: P1 });

    await user.click(within(bar).getByRole('combobox', { name: /^Köprü terminal/ }));
    await user.click(await screen.findByRole('option', { name: 'Salon tableti' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)).toHaveLength(2));
    expect(api.find('PATCH', `/pos/terminals/${T1}`)[1].body).toEqual({ bridgeTerminalId: T2 });
  });

  it.each([['Kadın · Erkek', 'ADULTS'], ['Kadın · Erkek · Çocuk sayısı', 'CHILD']])('kişi sayısı ayrımını yalnız seçili terminale yazar (%s)', async (name, mode) => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/settings': settings(),
      [`PATCH /pos/terminals/${T1}`]: terminal(),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası: bu terminale özel ayarlar' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Bar kasası/ }));
    const field = await dialog.findByRole('combobox', { name: 'Kişi sayısı' });
    expect(field).toHaveTextContent('Toplam');
    await user.click(field);
    await user.click(await screen.findByRole('option', { name }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)[0]?.body).toEqual({ settings: { guestMix: mode } }));
  });

  it('terminal açılış salonu yalnız bu şubenin etkin bölümlerinden kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/settings': settings(),
      'GET /pos/floor-plan': { branch: { id: BRANCH_ID }, areas: [{ id: P1, name: 'Teras' }, { id: T2, name: 'Kapalı', archived: true }] },
      [`PATCH /pos/terminals/${T1}`]: terminal(),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası: bu terminale özel ayarlar' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Bar kasası/ }));
    await user.click(await dialog.findByRole('combobox', { name: 'Açılış bölümü' }));
    expect(dialog.queryByLabelText('İlk adisyon numarası')).toBeNull();
    expect(screen.queryByRole('option', { name: 'Kapalı' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Teras' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)[0]?.body).toEqual({ settings: { startAreaId: P1 } }));
  });

  it('terminal açılış tercihi görünmeyen salonu sunmaz, son bölüme dönünce kısıtı korur', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/terminals': [terminal({ settings: { areaIds: [P1], startAreaId: P1 } })],
      'GET /pos/floor-plan': { branch: { id: BRANCH_ID }, areas: [{ id: P1, name: 'Teras' }, { id: T2, name: 'Salon' }] },
      [`PATCH /pos/terminals/${T1}`]: terminal(),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası: bu terminale özel ayarlar' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Bar kasası/ }));
    const field = await dialog.findByRole('combobox', { name: 'Açılış bölümü' });
    await waitFor(() => expect(field).toHaveTextContent('Teras'));
    await user.click(field);
    expect(screen.queryByRole('option', { name: 'Salon' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Son bakılan bölüm' }));
    await user.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)[0]?.body).toEqual({ settings: { areaIds: [P1] } }));
  });

  it('terminal açılış bölümü desteklenmiyorsa salonları istemez', async () => {
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ keys: ['startPage'] }),
    }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Bar kasası: bu terminale özel ayarlar' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Bar kasası/ }));
    expect(dialog.queryByText('Görünecek bölümler')).toBeNull();
    expect(dialog.queryByText('Açılış bölümü')).toBeNull();
    expect(dialog.queryByRole('combobox', { name: 'Kişi sayısı' })).toBeNull();
    expect(api.find('GET', '/pos/floor-plan')).toHaveLength(0);
  });

  it('terminale özel ayar profilin üstüne yazılır; profile bırakınca null gider', async () => {
    const user = userEvent.setup();
    const t2 = terminal({ id: T2, name: 'Salon tableti', profileId: P1, profileName: 'Salon el terminali', role: 'ORDER', settings: { orderBell: true } });
    const { api } = renderApp('/panel/satis-ekrani/terminaller', {
      ...signedIn,
      routes: routes({ 'GET /pos/terminals': [terminal(), t2], [`PATCH /pos/terminals/${T2}`]: t2 }),
    });
    await user.click(await screen.findByRole('button', { name: 'Salon tableti: bu terminale özel ayarlar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salon tableti: bu terminale özel ayarlar' });
    expect(within(dialog).getByText('Profilden: 30 sn')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Yeni siparişte zil: Profile bırak' }));
    const tips = within(dialog).getByLabelText('Bahşiş yüzdeleri');
    const before = (tips as HTMLInputElement).value;
    fireEvent.change(tips, { target: { value: '5, 300' } });
    expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    fireEvent.change(tips, { target: { value: before } });
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T2}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminals/${T2}`)[0].body).toEqual({ settings: null });
  });
});

describe('Terminalin görünen bölümleri', () => {
  async function edit(saved: Partial<typeof DEFAULT_SETTINGS>, business: Partial<typeof DEFAULT_SETTINGS> = {}, branchId = BRANCH_ID, more: { id: string; name: string }[] = []) {
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: business }),
      'GET /pos/terminals': [terminal({ settings: saved })],
      'GET /pos/floor-plan': { branch: { id: branchId }, areas: [{ id: P1, name: 'Teras' }, { id: T2, name: 'Salon' }, { id: T1, name: 'Depo', archived: true }, ...more] },
      [`PATCH /pos/terminals/${T1}`]: terminal(),
    }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Bar kasası: bu terminale özel ayarlar' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Bar kasası/ }));
    const save = async (value: unknown) => {
      fireEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
      await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)[0]?.body).toEqual({ settings: value }));
    };
    return { dialog, save };
  }

  it('yalnız seçilen bölümü kaydeder, görünmeyen açılış bölümünü ve arşivi dışarıda tutar', async () => {
    const { dialog, save } = await edit({ startAreaId: T2, quickSales: true });
    const group = within(await dialog.findByRole('group', { name: 'Görünecek bölümler' }));
    expect(group.queryByText('Depo')).toBeNull();
    fireEvent.click(group.getByRole('button', { name: 'Teras' }));
    expect(group.getByRole('button', { name: 'Teras', pressed: true })).toBeDisabled();
    expect(dialog.getByRole('combobox', { name: 'Açılış bölümü' })).toHaveTextContent('Son bakılan bölüm');
    await save({ areaIds: [P1], quickSales: true });
  });

  it('birden çok seçim yapılabilir ve üst katman kimlikleri ekrana yazılmaz', async () => {
    const { dialog, save } = await edit({}, { areaIds: [P1] });
    fireEvent.click(await dialog.findByRole('button', { name: 'Salon' }));
    expect(screen.queryByText(new RegExp(P1))).toBeNull();
    await save({ areaIds: [P1, T2] });
  });

  it('başka şubenin planı gelirse bölüm seçtirmez', async () => {
    const { dialog } = await edit({}, {}, T2);
    await waitFor(() => expect(dialog.queryByText('Görünecek bölümler')).toBeNull());
    expect(dialog.queryByRole('button', { name: 'Teras' })).toBeNull();
  });

  it('50 bölüm sınırında çıkarıp başka bir bölüm ekleyebilir', async () => {
    const more = Array.from({ length: 49 }, (_, i) => ({ id: 'extra-' + i, name: 'Kat ' + i }));
    const ids = more.map(a => a.id);
    const { dialog, save } = await edit({ areaIds: [P1, ...ids] }, {}, BRANCH_ID, more);
    const group = within(await dialog.findByRole('group', { name: 'Görünecek bölümler' }));
    const salon = group.getByRole('button', { name: 'Salon' });
    expect(salon).toBeDisabled();
    fireEvent.click(group.getByRole('button', { name: 'Teras' }));
    expect(salon).toBeEnabled();
    fireEvent.click(salon);
    await save({ areaIds: [...ids, T2] });
  });

  it('işletmeye bırakınca eski terminal seçimini kaldırır', async () => {
    const { dialog, save } = await edit({ areaIds: [T2] }, { areaIds: [P1] });
    fireEvent.click(await dialog.findByRole('button', { name: 'Görünecek bölümler: İşletmeye bırak' }));
    await save(null);
  });

  it('tüm bölümler açık seçildiğinde işletme kısıtını boş listeyle geçersiz kılar', async () => {
    const { dialog, save } = await edit({}, { areaIds: [P1] });
    fireEvent.click(await dialog.findByRole('button', { name: 'Tüm bölümler', pressed: false }));
    await save({ areaIds: [] });
  });
});

describe('E15 · işletme ayarı ve şube özeti', () => {
  it('X-08/05,12 · arama ve yalnız değişenler taslağı korur, iki tercih birlikte kaydedilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const q = section.getByLabelText('Ayar ara');
    await user.type(q, 'mola');
    await user.click(section.getByLabelText('Satış terminalinde mola QR kodu'));
    await user.clear(q);
    await user.type(q, 'mobil');
    await user.click(section.getByLabelText('Mobil menüde bahşiş öner'));
    await user.clear(q);
    await user.click(section.getByLabelText('Yalnız bu düzeyde değişenler'));
    expect(section.getByRole('status', { name: '' })).toHaveTextContent('2 ayar');
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0].body.settings).toEqual({ breakQr: false, mobileTips: true }));
  });

  it('misafire bahşiş tutarları ve önceden seçili değer kaydedilir; listeden çıkan seçim düşer', async () => {
    const user = userEvent.setup();
    const saved = { mobileTips: true, mobileTipKind: 'AMOUNT' as const, mobileTipAmounts: [2000], mobileTipDefault: 2000 };
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: saved }),
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    await user.type(section.getByLabelText('Ayar ara'), 'misafir');
    await user.type(section.getByRole('textbox', { name: 'Misafire önerilen bahşiş tutarları' }), '50');
    await user.click(section.getByRole('button', { name: 'Misafire önerilen bahşiş tutarları · Ekle' }));
    await user.click(section.getByRole('combobox', { name: 'Misafire önceden seçili bahşiş' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Seçimsiz', '20,00', '50,00']);
    await user.click(screen.getByRole('option', { name: '50,00' }));
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({ ...saved, mobileTipAmounts: [2000, 5000], mobileTipDefault: 5000 }));
    await user.click(section.getByRole('button', { name: 'Kaldır · 50,00' }));
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[1]?.body.settings).toEqual({ ...saved, mobileTipDefault: null }));
  });

  it('yüzdeye dönünce kayıtlı tutar ve seçim sunucuda da kaldırılır; eski sunucuda ayar görünmez', async () => {
    const user = userEvent.setup();
    const { api, unmount } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { mobileTipKind: 'AMOUNT', mobileTipAmounts: [2000], mobileTipDefault: 2000 } }),
      'PUT /pos/settings': settings(),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    await user.click(section.getByRole('combobox', { name: 'Misafire bahşiş önerisi' }));
    await user.click(await screen.findByRole('option', { name: 'Yüzde' }));
    expect(section.queryByRole('textbox', { name: 'Misafire önerilen bahşiş tutarları' })).toBeNull();
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({ mobileTipKind: null, mobileTipAmounts: [2000], mobileTipDefault: null }));
    unmount();
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': settings({ keys: (Object.keys(DEFAULT_SETTINGS) as SettingKey[]).filter((k) => !k.startsWith('mobileTip') || k === 'mobileTips') }) }) });
    const old = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    expect(old.getByLabelText('Mobil menüde bahşiş öner')).toBeInTheDocument();
    expect(old.queryByRole('combobox', { name: 'Misafire bahşiş önerisi' })).toBeNull();
  });

  it('hazır yükleme tutarları ve önceden seçili tutar kaydedilir; varsayılana dönünce kayıt kaldırılır', async () => {
    const user = userEvent.setup();
    let stored = {};
    const { api, unmount } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': () => settings({ settings: stored }),
      'PUT /pos/settings': (r: FakeRequest) => {
        stored = Object.fromEntries(Object.entries(r.body.settings).filter(([, v]) => v !== null));
        return settings({ settings: stored });
      },
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    await user.type(section.getByLabelText('Ayar ara'), 'yükleme');
    await user.click(section.getByRole('button', { name: 'Kaldır · 250,00' }));
    await user.click(section.getByRole('combobox', { name: 'Önceden seçili yükleme tutarı' }));
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['Seçimsiz', '100,00', '500,00']);
    await user.click(screen.getByRole('option', { name: '500,00' }));
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    const sent = (n: number) => api.find('PUT', '/pos/settings')[n]?.body.settings;
    await waitFor(() => expect(sent(0)).toEqual({ topUpAmounts: [10000, 50000], topUpDefault: 50000 }));
    // Listeden çıkan tutar seçili kalmaz.
    await user.click(section.getByRole('button', { name: 'Kaldır · 500,00' }));
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(sent(1)).toEqual({ topUpAmounts: [10000], topUpDefault: null }));
    const box = section.getByRole('textbox', { name: 'Hazır yükleme tutarları' });
    await user.type(box, '100');
    expect(section.getByText('Bu tutar listede var.')).toBeInTheDocument();
    await user.clear(box);
    // Bugünkü listeye dönünce kayıtlı liste sunucuda da kalkar.
    for (const amount of ['250', '500']) {
      await user.type(section.getByRole('textbox', { name: 'Hazır yükleme tutarları' }), amount);
      await user.click(section.getByRole('button', { name: 'Hazır yükleme tutarları · Ekle' }));
    }
    await user.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(sent(2)).toEqual({ topUpAmounts: null }));
    unmount();
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': settings({ keys: (Object.keys(DEFAULT_SETTINGS) as SettingKey[]).filter((k) => !k.startsWith('topUp')) }) }) });
    const old = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    expect(old.getByLabelText('Mobil menüde bahşiş öner')).toBeInTheDocument();
    expect(old.queryByRole('textbox', { name: 'Hazır yükleme tutarları' })).toBeNull();
  });

  it('§7/15 · şube, profil, kaynak ve geçerli değer tek dokunuşta, yabancı şube gizli', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { orderBell: true }, effective: { ...DEFAULT_SETTINGS, orderBell: true } }),
      'GET /pos/terminals': [
        terminal({ name: 'Salon', profileId: P1, settings: { afterOrder: 'STAY' },
          summary: { timezone: 'UTC', cutoff: 4, kiosk: true, published: false, defaultPrinter: 'Ana', terminalPrinter: 'Yan',
            printBridge: 'Deneme', paymentDrawer: false } }),
        terminal({ id: T2, branchId: 'başka', name: 'Gizli' }),
      ],
    }) });
    await user.click(await screen.findByText('Şube ve terminal özeti'));
    const summary = within(screen.getByRole('region', { name: 'Geçerli ayarlar' }));
    expect(screen.queryByText('Gizli')).toBeNull();
    expect(summary.getByRole('link', { name: 'Ayarlar ve profiller' })).toHaveAttribute('href', SETTINGS_PATH + '?isletme=' + BUSINESS_ID);
    expect(summary.getByText(/Gün başlangıcı/)).toHaveTextContent('04:00 · QR menü Kapalı · Kiosk Açık');
    expect(summary.getByText(/Gün başlangıcı/)).toHaveTextContent('Terminal yazıcısı · Yan');
    expect(summary.getByText('30 sn').parentElement).toHaveTextContent('Profil');
    expect(summary.getByText('Adisyonda kal').parentElement).toHaveTextContent('Terminal');
    expect(summary.getByText('Yeni siparişte zil').parentElement).toHaveTextContent('İşletme');
    await user.click(summary.getByLabelText('Yalnız işletmeden farklı değerler'));
    expect(summary.queryByText('Yeni siparişte zil')).toBeNull();
    await user.type(summary.getByLabelText('Özette ara'), 'profil');
    expect(summary.queryByText('Adisyonda kal')).toBeNull();
    expect(summary.getByText('30 sn')).toBeVisible();
  });

  it('A·P-97/05 · süresi biten panel kodu aynı pencerede yenilenir', async () => {
    const user = userEvent.setup();
    let count = 0;
    renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      [`POST /pos/terminals/${T1}/pairing-code`]: () => ({
        terminal: terminal(), pairingCode: ++count === 1 ? 'ESKI1234' : 'YENI1234',
        pairingExpiresAt: new Date(Date.now() + (count === 1 ? -1000 : 300000)).toISOString(),
      }),
    }) });
    await user.click(await screen.findByRole('button', { name: 'Bar kasası için yeni kod' }));
    await user.click(await screen.findByRole('button',{name:'Bağlantıyı kes ve kod al'}));
    expect(await screen.findByRole('timer')).toHaveTextContent('Kodun süresi doldu');
    await user.click(screen.getByRole('button', { name: 'Yeni kod al' }));
    expect(await screen.findByText('YENI1234')).toBeVisible();
    expect(screen.getByRole('timer')).toHaveTextContent('Kalan süre');
  });

  it('A·P-97/10 · cihaz kodunu yalnız seçili şubeye gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({ 'POST /pos/terminals/attach': { id: T2 } }) });
    await user.click(await screen.findByRole('button', { name: 'Terminal ekle' }));
    await user.type(screen.getByLabelText('Cihaz kodu (isteğe bağlı)'), '12345');
    const confirm = screen.getByText('Cihaz kodunu onayla');
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Cihaz kodu (isteğe bağlı)'), '6');
    await user.click(confirm);
    await waitFor(() => expect(api.find('POST', '/pos/terminals/attach')[0].body).toEqual({ code: '123456', branchId: BRANCH_ID, name: 'Kasa tableti' }));
    expect(await screen.findByText(/Cihazda işletme ve şubeyi/)).toBeVisible();
  });
});

it.each([BUSINESS_ID, 'baska-isletme'])('QR çağrı bağlantısı işletme eşleşirse yalnız anahtara odaklanır (%s)', async id => {
  const { api } = renderApp(SETTINGS_PATH + '?ayar=waiterCalls&isletme=' + id, { ...signedIn, routes: routes() });
  const section = await screen.findByRole('region', { name: 'İşletme geneli' });
  const input = section.querySelector('[data-setting="waiterCalls"] input');
  expect(input).toBeInTheDocument();
  if (id === BUSINESS_ID) expect(input).toHaveFocus();
  else expect(input).not.toHaveFocus();
  expect(input).not.toBeChecked();
  expect(api.find('PUT', '/pos/settings')).toHaveLength(0);
});

describe('Adisyon başlangıç numarası', () => {
  const label = 'İlk adisyon numarası';
  it('hatalı giriş varken diğer tercihleri kaydetmez, üst sınırı sayı olarak gönderir', async () => {
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const field = section.getByLabelText(label);
    expect(field).toHaveAccessibleDescription(/Mevcut adisyon numarası geri gitmez/);
    const save = section.getByRole('button', { name: 'Ayarları kaydet' });
    fireEvent.click(section.getByLabelText('Satış terminalinde mola QR kodu'));
    for (const value of ['', '0', '1.5', '-1', '1e3', '10000000']) {
      fireEvent.change(field, { target: { value } });
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(save).toBeDisabled();
    }
    fireEvent.change(section.getByLabelText('Ayar ara'), { target: { value: 'mola' } });
    expect(section.getByLabelText(label)).toBeVisible();
    expect(api.find('PUT', '/pos/settings')).toHaveLength(0);
    fireEvent.change(field, { target: { value: '9999999' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({ ticketNumberStart: 9999999, breakQr: false }));
  });

  it('vazgeçince kayıtlı değer döner, 1 seçilince yalnız numara ayarı sıfırlanır', async () => {
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { ticketNumberStart: 5000, breakQr: false } }),
      'PUT /pos/settings': (r: FakeRequest) => settings({ settings: r.body.settings }),
    }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    const field = section.getByLabelText(label);
    expect(field).toHaveValue('5000');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(section.getByRole('button', { name: 'Vazgeç' }));
    expect(field).toHaveValue('5000');
    fireEvent.change(field, { target: { value: '1' } });
    fireEvent.click(section.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({ breakQr: false }));
  });

  it('eski sunucu ayarı tanımıyorsa alanı sunmaz', async () => {
    renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': settings({ keys: ['breakQr'] }) }) });
    const section = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    expect(section.queryByLabelText(label)).toBeNull();
  });
});

describe('Mutfak kartı alanları', () => {
  const waiter = 'Mutfak kartında garsonu göster';
  const station = 'Mutfak kartında istasyonu göster';
  const channel = 'Mutfak kartında sipariş kanalını göster';

  it.each([true, false])('işletme seçenekleri sunucu desteğine bağlıdır (%s)', async supported => {
    const data = settings({ keys: settings().keys.filter(k => supported || !k.startsWith('kdsShow')) });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
    }) });
    const editor = within(await screen.findByRole('region', { name: 'İşletme geneli' }));
    for (const label of [waiter, station, channel]) {
      if (supported) expect(editor.getByLabelText(label)).toBeChecked();
      else expect(editor.queryByLabelText(label)).toBeNull();
    }
    if (!supported) return;
    await userEvent.click(editor.getByLabelText(waiter));
    await userEvent.click(editor.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body.settings).toEqual({ kdsShowWaiter: false }));
  });

  it('mutfak profili işletmenin kapattığı kanalı kendi ekranlarında açabilir', async () => {
    const kitchen = profile({ role: 'KDS', settings: {}, name: 'Hazırlık' });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': settings({ settings: { kdsShowChannel: false }, effective: { ...DEFAULT_SETTINGS, kdsShowChannel: false }, profiles: [kitchen] }),
      [`PATCH /pos/terminal-profiles/${P1}`]: kitchen,
    }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Hazırlık profilini düzenle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Hazırlık profili' }));
    expect(dialog.getByLabelText(channel)).not.toBeChecked();
    await userEvent.click(dialog.getByLabelText(channel));
    await userEvent.click(dialog.getByRole('button', { name: 'Profili kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminal-profiles/${P1}`)[0]?.body.settings).toEqual({ kdsShowChannel: true }));
  });

  it.each(['CASHIER', 'KDS'] as const)('cihazda yalnız mutfak rolü için değiştirilebilir (%s)', async role => {
    const t = terminal({ role });
    const { api } = renderApp('/panel/satis-ekrani/terminaller', { ...signedIn, routes: routes({
      'GET /pos/terminals': [t], [`PATCH /pos/terminals/${T1}`]: t,
    }) });
    const name = 'Bar kasası: bu terminale özel ayarlar';
    await userEvent.click(await screen.findByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog', { name }));
    if (role === 'CASHIER') {
      expect(dialog.queryByLabelText(station)).toBeNull();
      return;
    }
    await userEvent.click(dialog.getByLabelText(station));
    await userEvent.click(dialog.getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T1}`)[0]?.body).toEqual({ settings: { kdsShowStation: false } }));
  });
});

it('özel ödeme düğmelerini klavye ve dokunmayla taşırken adımlarını ve odağı korur', async () => {
  const first = { name: 'Kart', steps: [{ type: 'PAY' as const, paymentMethodId: T1 }] };
  const second = { name: 'Öğlen', steps: [{ type: 'PAY' as const, paymentMethodId: P1 }, { type: 'PRINT' as const }] };
  const data = settings({ keys: ['payButtons'], settings: { payButtons: [first, second] } });
  const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
    'GET /pos/settings': data, 'PUT /pos/settings': data,
    'GET /pos/payment-methods': { methods: [P1, T1].map(id => ({ id, name: id, kind: 'MEAL_CARD', terminalType: 'NONE' })) },
  }) });
  fireEvent.click(await screen.findByRole('button', { name: /Ödeme düğmeleri/ }));
  const move = (name: string) => screen.getByRole('button', { name });
  expect(move('Kart · Yukarı taşı')).toBeDisabled();
  expect(move('Öğlen · Aşağı taşı')).toBeDisabled();
  const user = userEvent.setup();
  act(() => move('Öğlen · Yukarı taşı').focus());
  await user.keyboard('{Enter}');
  expect(move('Öğlen · Aşağı taşı')).toHaveFocus();
  expect(screen.getAllByLabelText('Düğme adı')[0]).toHaveValue('Öğlen');
  await user.click(move('Öğlen · Aşağı taşı'));
  expect(screen.getAllByLabelText('Düğme adı')[0]).toHaveValue('Kart');
  await user.click(move('Kart · Aşağı taşı'));
  fireEvent.click(screen.getByText('Ayarları kaydet'));
  await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toMatchObject({ settings: { payButtons: [second, first] } }));
});

describe('ödeme düğmesinin görünümü', () => {
  const button = { name: 'Kart', steps: [{ type: 'PAY' as const, paymentMethodId: P1 }] };
  const open = async (over: object) => {
    const data = settings({ keys: ['payButtons'], settings: { payButtons: [button] }, ...over });
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({
      'GET /pos/settings': data, 'PUT /pos/settings': data,
      'GET /pos/payment-methods': { methods: [{ id: P1, name: 'Banka', kind: 'MEAL_CARD', terminalType: 'NONE' }] },
    }) });
    fireEvent.click(await screen.findByRole('button', { name: /Ödeme düğmeleri/ }));
    return api;
  };

  it('renk, boy, kasa ve rol seçilip kaydedilir', async () => {
    const api = await open({ payButtonFor: { terminals: [{ id: T1, name: 'Bar', branchName: 'Moda' }], roles: [{ id: 'r1', name: 'Müdür' }] } });
    fireEvent.change(screen.getByLabelText('Düğme rengi'), { target: { value: '#D14343' } });
    fireEvent.click(screen.getByLabelText('Büyük düğme'));
    for (const [field, option] of [['Görüneceği kasalar', 'Moda · Bar'], ['Görüneceği roller', 'Müdür']]) {
      await userEvent.click(screen.getByLabelText(field));
      await userEvent.click(await screen.findByRole('option', { name: option }));
    }
    fireEvent.click(screen.getByText('Ayarları kaydet'));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toMatchObject({ settings: {
      payButtons: [{ ...button, color: '#D14343', wide: true, terminalIds: [T1], roleIds: ['r1'] }],
    } }));
  });

  it('düğme satış ekranında da gösterilebilir; sunucu bilmiyorsa anahtar çizilmez', async () => {
    const api = await open({ payButtonFor: { terminals: [], roles: [], onTicket: true } });
    await screen.findByRole('option', { name: 'Banka' });
    fireEvent.click(screen.getByLabelText('Satış ekranında da göster'));
    fireEvent.click(screen.getByText('Ayarları kaydet'));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')[0]?.body).toMatchObject({ settings: { payButtons: [{ ...button, onTicket: true }] } }));
  });

  it('sunucu bilmiyorsa seçenekler görünmez', async () => {
    await open({ payButtonFor: { terminals: [], roles: [] } });
    expect(screen.queryByLabelText('Satış ekranında da göster')).toBeNull();
    cleanup();
    await open({});
    expect(screen.getByLabelText('Düğme adı')).toHaveValue('Kart');
    expect(screen.queryByLabelText('Düğme rengi')).toBeNull();
    expect(screen.queryByLabelText('Görüneceği kasalar')).toBeNull();
  });
});
