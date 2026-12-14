import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import type { PosTerminal } from '../../../lib/pos';
import { DEFAULT_SETTINGS, type PosSettingsAdmin, type SettingKey, type TerminalProfileAdmin } from '../../../lib/posFloor';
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
    await user.clear(tips);
    await user.type(tips, '10, 5, 20');
    await user.click(within(section).getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body).toEqual({ businessId: BUSINESS_ID, settings: { autoCloseOnPaid: false, defaultPaymentAmount: 'EMPTY', tipPresets: [5, 10, 20] } });
  });

  it('POS-10b: çevrimdışı satış kartı nakit, kart "sonra eşle" ve mutfağa gönderme ayarını yalnız `offline` ile kaydeder', async () => {
    const user = userEvent.setup();
    let offline = { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'ASK' as 'ASK' | 'AUTO' };
    const { api } = renderApp(SETTINGS_PATH, { ...signedIn, routes: routes({ 'GET /pos/settings': () => settings({ offline }), 'PUT /pos/settings': (r: FakeRequest) => settings({ offline: (offline = { ...offline, ...r.body.offline }) }) }) });
    const card = await screen.findByRole('region', { name: 'Çevrimdışı satış' });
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
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/terminals/${T2}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/terminals/${T2}`)[0].body).toEqual({ settings: null });
  });
});
