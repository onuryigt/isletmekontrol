import { act, render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider } from '../../lib/session';
import { OrderSection, type Extras } from './MemberAppExtras';
import { currentLanguage, setLanguage, t, LANGUAGE_NAMES, COMPLETE_LANGUAGES } from '../../i18n';

import { ACCOUNT_ID, fakeApi, ownerAccess, reply, signedInRoutes } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import type { MyAccess } from '../../api/types';

const TOKEN = `${ACCOUNT_ID}.b1.imza`;
const content = (id: string, title: string, over: Record<string, unknown> = {}) => ({ id, title, body: null, imageUrl: 'https://cdn.example.com/x.webp', frames: [], linkUrl: null, updatedAt: '2026-12-01T00:00:00Z', ...over });
const home = {
  business: 'Deneme Kahve',
  program: { name: 'Kahve puan', type: 'POINTS', stampThreshold: 10, stampReward: 'Kahve', codeFormat: 'QR', cardTitle: null, earnRateBp: 500, discountRateBp: 1000 },
  stories: [content('s1', 'Kış menüsü', { frames: [{ imageUrl: 'https://cdn.example.com/1.webp', caption: 'Sahlep geldi' }] })],
  sliders: [content('l1', 'Tatlı haftası')],
  popup: content('p1', 'Açılışa özel', { imageUrl: null, body: 'İlk kahve bizden' }),
  campaigns: [{ id: 'c1', name: 'Happy hour', description: '15-17 arası %20', endsAt: null, membersOnly: true, couponCode: null }],
  pushPublicKey: 'BAAA',
  smsLogin: true,
  payments: 'FAKE',
};
const me = {
  business: 'Deneme Kahve',
  member: { id: 'm1', name: 'Ayşe Yılmaz', code: '12345678', balance: 1500, visitCount: 3, frozen: false },
  program: home.program,
  transactions: [{ id: 't1', kind: 'EARN', points: 500, amount: 10000, note: null, reversed: false, branchName: 'Merkez', createdAt: '2026-12-01T10:00:00Z' }],
  orders: [{ id: 'o1', soldAt: '2026-12-01T10:00:00Z', total: 10000, status: 'COMPLETED', branchName: 'Merkez', items: [{ name: 'Latte', quantity: 2, total: 10000 }] }],
  gifts: [],
  giftsLeftToday: 3,
  payments: [],
  devices: 0,
};

beforeEach(() => localStorage.clear());

it('üye olmadan önce içerik, duyuru ve kampanya görünür; üye olunca kart açılır', async () => {
  const { api } = renderApp('/uye#' + TOKEN, { routes: { 'GET /mobile-app/home': home, 'POST /mobile-app/join': { session: 'oturum', code: '12345678' }, 'GET /mobile-app/me': me, 'POST /mobile-app/contents/p1/view': {}, 'POST /mobile-app/contents/s1/view': {} } });
  expect(await screen.findByText('İlk kahve bizden')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Tamam' }));
  expect(await screen.findByRole('heading', { name: 'Deneme Kahve' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Kış menüsü hikâyesini aç' })).toBeVisible();
  expect(screen.getByAltText('Tatlı haftası')).toBeInTheDocument();
  expect(screen.getByText('Happy hour')).toBeVisible();
  fireEvent.change(screen.getByLabelText(/Ad veya takma ad/), { target: { value: 'Ayşe' } });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Üye ol' }));
  expect(await screen.findByLabelText('Kart kodu')).toHaveTextContent('12345678');
  expect(api.find('POST', '/mobile-app/join')[0]!.headers['x-app-token']).toBe(TOKEN);
  expect(api.find('GET', '/mobile-app/me')[0]!.headers['x-member-session']).toBe('oturum');
  expect(localStorage.getItem('uye-uygulama')).toBe(TOKEN);
  // Duyuru bir kez gösterilir.
  expect(Object.keys(localStorage).some((k) => k.startsWith('uye-duyuru:p1'))).toBe(true);
});

it('açılış duyurusu görsel ve bağlantıyla bir kez çıkar; sayfa yeniden açılınca çıkmaz, duyuru değişince yine çıkar', async () => {
  const open = (updatedAt = '2026-12-01T00:00:00Z') => renderApp('/uye#' + TOKEN, { routes: {
    'GET /mobile-app/home': { ...home, popup: content('p1', 'Açılışa özel', { imageUrl: 'https://cdn.example.com/duyuru.webp', linkUrl: 'https://ornek.example.com/kampanya', body: 'İlk kahve bizden', updatedAt }) },
    'POST /mobile-app/contents/p1/view': {},
  } });
  const first = open();
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('İlk kahve bizden');
  expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://cdn.example.com/duyuru.webp');
  expect(within(dialog).getByRole('link', { name: 'İncele' })).toHaveAttribute('href', 'https://ornek.example.com/kampanya');
  await waitFor(() => expect(first.api.find('POST', '/mobile-app/contents/p1/view')).toHaveLength(1));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tamam' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  first.unmount();

  const second = open();
  expect(await screen.findByRole('heading', { name: 'Deneme Kahve' })).toBeVisible();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(second.api.find('POST', '/mobile-app/contents/p1/view')).toHaveLength(0);
  second.unmount();
  // Sunucuda görüntülenme sayacı updatedAt değerini de değiştiriyor; gerçek uygulamadaki tekrar için: apps/api/test/mobile-app-duyuru.kirmizi.txt

  open('2026-12-05T00:00:00Z');
  expect(await screen.findByRole('dialog')).toHaveTextContent('Açılışa özel');
});

it('girişli üye geçmişi görür ve puan hediye eder', async () => {
  localStorage.setItem('uye-uygulama', TOKEN);
  localStorage.setItem('uye-oturum:b1', 'oturum');
  localStorage.setItem('uye-duyuru:p1:2026-12-01T00:00:00Z', '1');
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'POST /mobile-app/gifts': { id: 'g', balance: 1000 } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Geçmiş' }));
  expect(await screen.findByText(/2 × Latte/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Hediye' }));
  fireEvent.change(screen.getByLabelText('Alıcının kart kodu'), { target: { value: '87654321' } });
  fireEvent.change(screen.getByLabelText('Puan (TL)'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/gifts')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/gifts')[0]!.body).toEqual({ toCode: '87654321', points: 500, note: null });
});

it('panel: müşteri uygulaması sayfası bağlantıyı ve kampanya kaydını gösterir', async () => {
  const base = ownerAccess();
  const access = { ...base, permissions: { ...base.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
  const routes = signedInRoutes(access);
  const { api } = renderApp('/panel/sadakat/mobil-uygulama', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...routes,
      'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
      'GET /mobile-admin': { business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], pushDriver: 'http', payDriver: 'FAKE',
        campaigns: [{ id: 'k1', title: 'Hafta sonu', body: 'Tatlı %20', url: null, audience: 'ALL', audienceValue: null, status: 'DRAFT', targeted: 0, delivered: 0, failed: 0, opened: 0, sentAt: null, sentByName: null, createdByName: 'Sahip', createdAt: '2026-12-01T00:00:00Z' }] },
      'GET /mobile-admin/audience': { members: 5, withDevice: 1 },
      'POST /mobile-admin/campaigns/k1/send': {},
    },
  });
  expect(await screen.findByLabelText('Uygulama adresi')).toHaveValue(window.location.origin + '/uye#imza');
  fireEvent.click(screen.getByRole('tab', { name: 'Bildirimler' }));
  expect(await screen.findByText('5 üye · 1 üyenin bildirimi açık')).toBeVisible();
  fireEvent.click(screen.getAllByRole('button', { name: 'Gönder' })[0]!);
  await waitFor(() => expect(api.find('POST', '/mobile-admin/campaigns/k1/send')).toHaveLength(1));
});

const extras = {
  catalog: [
    { id: 'p1', name: 'Bedava kahve', description: null, imageUrl: null, points: 1000, validDays: 7, minVisits: 0, soldOut: false, limitReached: false, locked: false, missing: 0 },
    { id: 'p2', name: 'Kupa', description: null, imageUrl: null, points: 5000, validDays: 7, minVisits: 10, soldOut: false, limitReached: false, locked: true, missing: 3500 },
  ],
  redemptions: [],
  badges: [{ id: 'ilk', name: 'İlk ziyaret', hint: 'İlk alışveriş', earned: true, progress: 1, target: 1 }, { id: 'mudavim', name: 'Müdavim', hint: '10 ziyaret', earned: false, progress: 3, target: 10 }],
  suggestions: { again: [{ name: 'Latte', reason: 'Şimdiye kadar 2 kez aldın' }], discover: [{ name: 'Sahlep', reason: 'Bu ay en çok satan, henüz denemedin' }] },
  branches: [],
  profile: { birthMonth: null, birthDay: null, autoOff: false },
  ratings: [],
  orders: [],
  rateWindowDays: 14,
};
const signedIn = () => {
  localStorage.setItem('uye-uygulama', TOKEN);
  localStorage.setItem('uye-oturum:b1', 'oturum');
  localStorage.setItem('uye-duyuru:p1:2026-12-01T00:00:00Z', '1');
};

it('uygulama telefonun dilinde açılır; üye dil seçtiyse o kalır', async () => {
  const phone = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE']);
  signedIn();
  const routes = { 'GET /mobile-app/home': home, 'GET /mobile-app/me': { ...me, program: { ...me.program, type: 'STAMP', stampThreshold: 10, stampReward: 'Kahve' } }, 'GET /mobile-app/extras': extras };
  const first = renderApp('/uye', { routes });
  expect(await screen.findByText('Meine Abzeichen')).toBeInTheDocument();
  first.unmount();
  localStorage.setItem('uye-dil', 'tr');
  renderApp('/uye', { routes });
  expect(await screen.findByText('Rozetlerim')).toBeInTheDocument();
  expect(screen.getByText(/damga sonra: Kahve/)).toBeInTheDocument();
  phone.mockRestore();
});

it('kartım: aldığı paketten kaç hak kaldığını, bugünkü hakkı ve son günü görür; paketi yoksa bölüm çıkmaz', async () => {
  signedIn();
  const packages = [
    { id: 'g1', name: '10 kahve', imageUrl: '/pos/images/kapak.webp', items: ['Latte', 'Filtre kahve'], total: 10, left: 7, leftToday: 0, dailyLimit: 1, expiresOn: '2027-01-20', daysLeft: 3 },
    { id: 'g2', name: '5 çay', items: ['Çay'], total: 5, left: 5, leftToday: 5, dailyLimit: null, expiresOn: null, daysLeft: null },
  ];
  const { unmount } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': { ...extras, packages } } });
  const list = await screen.findByRole('list', { name: 'Paketlerim' });
  const [coffee, tea] = within(list).getAllByRole('listitem');
  expect(coffee).toHaveTextContent('10 kahve');
  expect(coffee).toHaveTextContent('Kalan 7 / 10');
  expect(coffee!.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/\/pos\/images\/kapak\.webp$/));
  expect(tea!.querySelector('img')).toBeNull();
  expect(coffee).toHaveTextContent('Bugünkü hakkınızı kullandınız');
  expect(coffee).toHaveTextContent('3 gün kaldı');
  expect(coffee).toHaveTextContent('Latte, Filtre kahve');
  expect(tea).toHaveTextContent('Kalan 5 / 5');
  expect(tea).not.toHaveTextContent('gün');
  unmount();
  renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': extras } });
  await screen.findByText('Rozetlerim');
  expect(screen.queryByText('Paketlerim')).toBeNull();
});

it('kartım: rozet ilerlemesi, gerekçeli öneri ve doğum günü kaydı', async () => {
  signedIn();
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': extras, 'PUT /mobile-app/profile': { ok: true } } });
  expect(await screen.findByText('Müdavim')).toBeVisible();
  expect(screen.getByText('3/10')).toBeVisible();
  expect(screen.getByText('Bu ay en çok satan, henüz denemedin')).toBeVisible();
  fireEvent.mouseDown(screen.getByLabelText('Ay'));
  fireEvent.click(await screen.findByRole('option', { name: 'Mart' }));
  fireEvent.mouseDown(screen.getByLabelText('Gün'));
  fireEvent.click(await screen.findByRole('option', { name: '14' }));
  fireEvent.click(screen.getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('PUT', '/mobile-app/profile')).toHaveLength(1));
  expect(api.find('PUT', '/mobile-app/profile')[0]!.body).toEqual({ birthMonth: 3, birthDay: 14, autoOff: false });
});

it('k5: iletişim izni varsayılan kapalı; üye açık rıza metniyle verir ve geri alır', async () => {
  signedIn();
  const at = '2026-12-10T09:00:00.000Z';
  let consent: { contactConsentAt: string | null; source: string | null } = { contactConsentAt: null, source: null };
  const { api } = renderApp('/uye', {
    routes: {
      'GET /mobile-app/home': home,
      'GET /mobile-app/me': me,
      'GET /mobile-app/extras': () => ({ ...extras, consent }),
      'PUT /mobile-app/consent': (r: { body: unknown }) => { consent = (r.body as { consent: boolean }).consent ? { contactConsentAt: at, source: 'MEMBER' } : { contactConsentAt: null, source: null }; return consent; },
    },
  });
  expect(await screen.findByText(/açık rızamla izin veriyorum/)).toBeVisible();
  const toggle = screen.getByRole('switch', { name: 'İzin vermedim' });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() => expect(api.find('PUT', '/mobile-app/consent')).toHaveLength(1));
  expect(api.find('PUT', '/mobile-app/consent')[0]!.body).toEqual({ consent: true });
  expect(await screen.findByRole('switch', { name: 'İzin verdim' })).toBeChecked();
  expect(screen.getByText(/bu ekrandan verdiniz/)).toBeVisible();
  fireEvent.click(screen.getByRole('switch', { name: 'İzin verdim' }));
  await waitFor(() => expect(api.find('PUT', '/mobile-app/consent')).toHaveLength(2));
  expect(api.find('PUT', '/mobile-app/consent')[1]!.body).toEqual({ consent: false });
  expect(await screen.findByRole('switch', { name: 'İzin vermedim' })).not.toBeChecked();
});

it('hediye kataloğu: kilitli hediye eksiği söyler, alınan hediyenin kodu görünür', async () => {
  signedIn();
  const { api } = renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': extras, 'POST /mobile-app/redemptions': { id: 'r1', code: '482913', expiresAt: '2026-12-08T10:00:00Z', balance: 500 } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Hediye' }));
  expect(await screen.findByText(/10 ziyaretten sonra açılır/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Kupa al' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Bedava kahve al' }));
  await waitFor(() => expect(api.find('POST', '/mobile-app/redemptions')).toHaveLength(1));
  expect(api.find('POST', '/mobile-app/redemptions')[0]!.body).toEqual({ productId: 'p1' });
  expect(await screen.findByText('482913')).toBeVisible();
});

it('puansız verilen hediyenin kodu görünür, puan iadeli iptal düğmesi yalnız puanla alınanda çıkar', async () => {
  signedIn();
  const code = (id: string, productName: string, points: number, c: string) => ({ id, productName, points, code: c, status: 'ISSUED', expiresAt: '2026-12-28T10:00:00Z', closedAt: null, createdAt: '2026-12-20T10:00:00Z' });
  renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': { ...extras, redemptions: [code('r1', 'Cheesecake', 0, '111111'), code('r2', 'Kupa', 500, '222222')] } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Hediye' }));
  expect(await screen.findByText('111111')).toBeVisible();
  expect(screen.getByText('222222')).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'İptal et (puan iade)' })).toHaveLength(1);
});

it('şubeler: açık/kapalı, kapanışa kalan dakika ve yol tarifi', async () => {
  signedIn();
  const branch = { id: 'b1', name: 'Moda', address: 'Moda Cad. 1', latitude: 40.98, longitude: 29.02, phone: '0216 000 00 00', note: null, hours: [{ day: 1, open: '08:00', close: '23:00' }], state: { known: true, open: true, closesInMin: 45, opensAt: null }, directionsUrl: 'https://www.google.com/maps/dir/?api=1&destination=40.98,29.02' };
  renderApp('/uye', { routes: { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': extras, 'GET /mobile-app/branches': { items: [branch] } } });
  fireEvent.click(await screen.findByRole('button', { name: 'Şubeler' }));
  expect(await screen.findByText('Moda')).toBeVisible();
  expect(screen.getByText('Açık')).toBeVisible();
  expect(screen.getByText('45 dk sonra kapanıyor')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Yol tarifi' })).toHaveAttribute('href', branch.directionsUrl);
  expect(screen.getByRole('link', { name: 'Ara' })).toHaveAttribute('href', 'tel:02160000000');
});

it.each([
  ['menü anahtarı', 'call'], ['üye bilgileri', 'call'],
  ['menü anahtarı', 'order'], ['üye bilgileri', 'order'],
])('konum beklerken aynı masada %s yenilense de %s bir kez gider', async (refresh, action) => {
  const menu = { table: 'M1', ticketToken: 'ilk', name: 'Kafe', style: { gps: true, calls: true, orders: true }, items: [{ id: 'a', name: 'Çay', price: 1000, groups: [], slots: [], discount: 0, soldOut: false }], open: true };
  const api = fakeApi({ 'GET /pos/qr': menu, 'POST /pos/qr/visit': {}, 'POST /pos/qr/call': {},
    'POST /pos/qr/order': { id: 'siparis', status: 'PENDING', number: '71' }, 'POST /mobile-app/orders': { cardLinked: true } });
  const qc = new QueryClient();
  const locate = vi.fn<(success: PositionCallback) => void>();
  const original = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: locate } });
  vi.stubGlobal('fetch', api.fetchImpl);
  const section = () => <QueryClientProvider client={qc}><SessionProvider fetchImpl={api.fetchImpl}>
    <OrderSection session="uye" extras={{ ...extras } as Extras} fakePay={false} />
  </SessionProvider></QueryClientProvider>;
  try {
    const view = render(section());
    fireEvent.change(screen.getByLabelText('Masa bağlantısı'), { target: { value: 'masa1' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Menüyü aç' })[0]);
    if (action === 'order') {
      fireEvent.click(await screen.findByText('Çay · Ayrıntılar'));
      fireEvent.click(screen.getByText('Garson onayına gönder'));
    } else fireEvent.click(await screen.findByText('Garson çağır'));
    expect(locate).toHaveBeenCalledTimes(1);
    if (refresh === 'üye bilgileri') view.rerender(section());
    else {
      qc.setQueryData(['uye-masa', 'masa1'], { ...menu, name: 'Kafe yeni', ticketToken: 'yeni' });
      await screen.findByText(/Kafe yeni/);
    }
    await act(async () => locate.mock.calls[0][0]({ coords: { latitude: 38, longitude: 27 } } as GeolocationPosition));
    expect(api.find('POST', '/pos/qr/' + action)).toHaveLength(1);
    expect(api.find('POST', '/mobile-app/orders')).toHaveLength(action === 'order' ? 1 : 0);
    if (action === 'call') expect(screen.getByText('İsteğiniz iletildi.')).toBeVisible();
  } finally {
    vi.unstubAllGlobals();
    if (original) Object.defineProperty(navigator, 'geolocation', original);
    else Reflect.deleteProperty(navigator, 'geolocation');
    qc.clear();
  }
});

it('sipariş: masa bağlantısı belirteci ayıklanır ve QR sipariş başarılı olunca karta bağlanır', async () => {
  const { linkedClient, menuTokenOf } = await import('./MemberAppExtras');
  expect(menuTokenOf('https://x.test/m#abc.def ')).toBe('abc.def');
  expect(menuTokenOf('abc')).toBe('abc');
  const calls: string[] = [];
  const base = { get: async () => ({}) as never, post: async (p: string) => { calls.push('qr' + p); return { id: 'q1' } as never; } };
  const linked: unknown[] = [];
  const c = linkedClient(base, async (b) => { linked.push(b); });
  await c.post('/cart', { x: 1 });
  await c.post('/order', { session: 's', requestId: 'r', ticketToken: 't', lines: [] });
  expect(calls).toEqual(['qr/cart', 'qr/order']);
  expect(linked).toEqual([{ session: 's', requestId: 'r' }]);
});

it('panel: teslim kodu, kuyruktaki kampanya ve rapor karşılaştırması', async () => {
  const base = ownerAccess();
  const access = { ...base, permissions: { ...base.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
  const period = (n: number) => ({ activeMembers: n, installs: 1, notificationsSent: 10, notificationsOpened: 4, openRate: 0.4, storyViews: 7, inAppOrders: 2, inAppOrderTotal: 30000, giftsRedeemed: 1, ratingAvg: 4.5, ratings: 2 });
  const { api } = renderApp('/panel/sadakat/mobil-uygulama', {
    token: 'tok', accountId: ACCOUNT_ID,
    routes: {
      ...signedInRoutes(access),
      'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
      'GET /mobile-admin': { business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents: [], pushDriver: 'http', payDriver: 'FAKE',
        campaigns: [{ id: 'k1', title: 'Hafta sonu', body: 'Tatlı %20', url: null, audience: 'ALL', audienceValue: null, status: 'SENDING', targeted: 20000, delivered: 500, failed: 0, opened: 0, sentAt: null, sentByName: 'Sahip', createdByName: 'Sahip', createdAt: '2026-12-01T00:00:00Z' }] },
      'GET /mobile-admin/audience': { members: 5, withDevice: 1 },
      'GET /mobile-admin/catalog': { products: [{ id: 'p1', name: 'Bedava kahve', description: null, imageUrl: null, points: 1000, stock: 5, perMemberLimit: null, validDays: 7, minVisits: 0, sortOrder: 0, active: true, issued: 1, redeemed: 2 }], redemptions: [] },
      'POST /mobile-admin/redeem': { id: 'r1', productName: 'Bedava kahve', memberName: 'Ayşe · 12345678' },
      'GET /mobile-admin/reports': { days: 30, current: period(12), previous: period(8), devices: 3, daily: [{ day: '2026-12-20', activeMembers: 4, storyViews: 2, inAppOrders: 1 }], topContents: [{ id: 'c', title: 'Kış menüsü', kind: 'STORY', views: 9 }] },
    },
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Bildirimler' }));
  expect((await screen.findAllByText('Gönderiliyor')).length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('tab', { name: 'Hediye kataloğu' }));
  fireEvent.change(await screen.findByLabelText('Teslim kodu'), { target: { value: '48-29 13' } });
  fireEvent.click(screen.getByRole('button', { name: 'Teslim et' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/redeem')).toHaveLength(1));
  expect(api.find('POST', '/mobile-admin/redeem')[0]!.body).toEqual({ businessId: 'bz', code: '482913' });
  expect(await screen.findByText(/Bedava kahve teslim edildi/)).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Raporlar' }));
  expect((await screen.findByText('Kış menüsü')).parentElement).toHaveTextContent('9 görüntülenme');
  expect(screen.getAllByText('+%50').length).toBeGreaterThan(0);
});

it('üye dili panel tercihini değiştirmez, yön değişiminde formu ve işletme içeriğini korur', async () => {
  localStorage.setItem('ik.panel.dil', 'fr');
  const { unmount } = renderApp('/uye#' + TOKEN, { routes: { 'GET /mobile-app/home': { ...home, popup: null } } });
  fireEvent.change(await screen.findByLabelText(/Ad veya takma ad/), { target: { value: 'Ayşe' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Dil' }));
  fireEvent.click(await screen.findByRole('option', { name: 'English' }));
  expect(await screen.findByLabelText(/Name or nickname/, {}, { timeout: 6000 })).toHaveValue('Ayşe');
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: 'العربية' }));
  expect(await screen.findByRole('button', { name: 'انضم' }, { timeout: 6000 })).toBeVisible();
  expect(document.documentElement.dir).toBe('rtl');
  expect(screen.getByLabelText(/الاسم أو اللقب/)).toHaveValue('Ayşe');
  expect(screen.getByRole('heading', { name: 'Deneme Kahve' })).toBeVisible();
  expect(localStorage.getItem('uye-dil')).toBe('ar');
  expect(localStorage.getItem('ik.panel.dil')).toBe('fr');
  unmount();
  expect(document.documentElement.dir).not.toBe('rtl');
});

it('üyede ödeme sağlayıcısı yokken uygulama ödemesi sunulmaz, kasadan ödeme korunur', async () => {
  signedIn();
  renderApp('/uye', { routes: { 'GET /mobile-app/home': { ...home, payments: 'NONE' }, 'GET /mobile-app/me': me, 'GET /mobile-app/extras': extras, 'GET /mobile-app/branches': { items: [] } } });
  await screen.findByText('Müdavim');
  expect(screen.queryByText('Uygulamadan öde')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sipariş' }));
  expect(await screen.findByRole('button', { name: 'Kasada öde' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Teslimde öde' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('Uygulamadan öde')).toBeNull();
});

it('eski deneme ödeme ve siparişleri gerçek tahsilattan ayırır', async () => {
  signedIn();
  const createdAt = '2026-12-01T10:00:00Z';
  const payments = [{ id: 'pay1', provider: 'FAKE', amount: 700, status: 'PAID', createdAt }];
  const orders = [{ id: 'order1', provider: 'FAKE', payMode: 'APP', total: 700, createdAt }];
  renderApp('/uye', { routes: {
    'GET /mobile-app/home': { ...home, payments: 'NONE' },
    'GET /mobile-app/me': { ...me, payments },
    'GET /mobile-app/extras': { ...extras, orders },
    'GET /mobile-app/branches': { items: [] },
  } });
  fireEvent.click(await screen.findByRole('button', { name: 'Geçmiş' }));
  expect(await screen.findByText(/Deneme · Ödendi/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Sipariş' }));
  expect(await screen.findByText(/Deneme · Mobil ödeme/)).toBeVisible();
});

it('üye dili değişirken açık sipariş ve kasada ödeme tercihi korunur, panel dili değişmez', async () => {
  await setLanguage('fr');
  signedIn();
  localStorage.setItem('uye-dil', 'ar');
  const { api, unmount } = renderApp('/uye', { routes: {
    'GET /mobile-app/home': { ...home, payments: 'NONE' },
    'GET /mobile-app/me': me,
    'GET /mobile-app/extras': extras,
    'GET /mobile-app/branches': { items: [] },
  } });
  try {
    await waitFor(() => expect(document.documentElement.lang).toBe('ar'));
    fireEvent.click(await screen.findByRole('button', { name: t('Sipariş') }));
    fireEvent.change(await screen.findByLabelText(t('Masa bağlantısı')), { target: { value: 'table-url' } });
    for (const lng of COMPLETE_LANGUAGES) {
      fireEvent.mouseDown(screen.getByRole('combobox', { name: t('Dil') }));
      fireEvent.click(await screen.findByRole('option', { name: LANGUAGE_NAMES[lng] }));
      await waitFor(() => expect(document.documentElement.lang).toBe(lng));
      expect(document.documentElement.dir).toBe(lng === 'ar' ? 'rtl' : 'ltr');
      expect(screen.getByLabelText(t('Masa bağlantısı'))).toHaveValue('table-url');
      expect(screen.getByRole('button', { name: t('Kasada öde') })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: t('Teslimde öde') })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.queryByText(t('Uygulamadan öde'))).toBeNull();
      expect(localStorage.getItem('uye-oturum:b1')).toBe('oturum');
      expect(localStorage.getItem('ik.panel.dil')).toBe('fr');
    }
    expect(api.find('GET', '/mobile-app/me')).toHaveLength(1);
    expect(localStorage.getItem('uye-dil')).toBe(COMPLETE_LANGUAGES.at(-1));
  } finally {
    unmount();
    await waitFor(() => expect(currentLanguage()).toBe('fr'));
    await setLanguage('tr');
  }
});

it('panel: açılış duyurusu görsel, bağlantı ve yayın tarihleriyle eklenir; görüntülenme sayısı listede görünür', async () => {
  const base = ownerAccess();
  const access = { ...base, permissions: { ...base.permissions, LOYALTY_MANAGE: 'ACCOUNT' }, modules: { LOYALTY: true } } as MyAccess;
  let contents: Record<string, unknown>[] = [];
  const { api } = renderApp('/panel/sadakat/mobil-uygulama', { token: 'tok', accountId: ACCOUNT_ID, routes: {
    ...signedInRoutes(access),
    'GET /loyalty/scope': { items: [{ branchId: 'br', branchName: 'Merkez', businessId: 'bz', businessName: 'Deneme', canManage: true }], businesses: [{ id: 'bz', name: 'Deneme', canManage: true, programActive: true, programType: 'POINTS', programName: 'Kart' }], smsEnabled: false },
    'GET /mobile-admin': () => ({ business: 'Deneme', program: { active: true, name: 'Kart', type: 'POINTS' }, appToken: 'imza', stats: { members: 5, appUsers: 2, withDevice: 1 }, contents, pushDriver: 'http', payDriver: 'FAKE', campaigns: [] }),
    'POST /mobile-admin/contents': (r: { body: Record<string, unknown> }) => { contents = [{ ...r.body, id: 'yeni', frames: [], viewCount: 7 }]; return contents[0]; },
  } });
  const heading = await screen.findByRole('heading', { name: 'Açılış duyurusu' });
  const card = heading.closest('.MuiCard-root') as HTMLElement;
  fireEvent.click(within(card).getByRole('button', { name: /ekle/i }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
  const type = (label: RegExp | string, value: string) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
  type(/Başlık/, 'Yılbaşı');
  type('Metin', 'Akşam açığız');
  type('Görsel', 'https://cdn.example.com/y.webp');
  type('Bağlantı (isteğe bağlı)', '/menu');
  type('Yayın başlangıcı', '2020-01-01T10:00');
  type('Yayın bitişi', '2099-01-02T23:30');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
  await waitFor(() => expect(api.find('POST', '/mobile-admin/contents')).toHaveLength(1));
  expect(api.find('POST', '/mobile-admin/contents')[0]!.body).toMatchObject({
    businessId: 'bz', kind: 'POPUP', title: 'Yılbaşı', body: 'Akşam açığız', imageUrl: 'https://cdn.example.com/y.webp', linkUrl: '/menu', active: true,
    startsAt: new Date(2020, 0, 1, 10, 0).toISOString(), endsAt: new Date(2099, 0, 2, 23, 30).toISOString(),
  });
  const row = (await within(card).findByText('Yılbaşı')).closest('tr, li, .MuiCard-root') as HTMLElement;
  expect(row).toHaveTextContent('Yayında');
  expect(row).toHaveTextContent('7');
});

it('sonucu bekleyen ödeme ve yanıtı kaybolan hediye aynı kimlikle yinelenir', async () => {
  localStorage.setItem('uye-uygulama', TOKEN);
  localStorage.setItem('uye-oturum:b1', 'oturum');
  localStorage.setItem('uye-duyuru:p1:2026-12-01T00:00:00Z', '1');
  let pays = 0;
  let gifts = 0;
  const { api } = renderApp('/uye', { routes: {
    'GET /mobile-app/home': home,
    'GET /mobile-app/me': { ...me, acceptsRequestId: true, pendingPayments: [{ id: 'x', amount: 7700, note: 'Masa 9', createdAt: '2026-12-01T00:00:00Z' }] },
    'POST /mobile-app/payments': () => (++pays === 1 ? reply(409, { statusCode: 409, code: 'PAYMENT_PENDING', message: 'Ödemenin sonucu bekleniyor.' }) : { id: 'p', status: 'PAID', provider: 'FAKE', duplicate: true }),
    'POST /mobile-app/gifts': () => (++gifts === 1 ? reply(503, { statusCode: 503, message: 'Kapalı' }) : { id: 'g', balance: 1000, ...(gifts === 2 ? { duplicate: true } : {}) }),
  } });
  expect(await screen.findByRole('list', { name: 'Sonucu beklenen ödemeler' })).toHaveTextContent('Masa 9');
  fireEvent.change(screen.getByLabelText('Tutar (TL)'), { target: { value: '50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Öde' }));
  // İlk yanıt "sonuç bekleniyor": kişi bir şey yapmadan aynı istek yeniden sorulur.
  expect(await screen.findByText('Ödeme alındı.', {}, { timeout: 5000 })).toBeVisible();
  const paid = api.find('POST', '/mobile-app/payments').map((x) => (x.body as { clientRequestId: string }).clientRequestId);
  expect(paid).toHaveLength(2);
  expect(paid[1]).toBe(paid[0]);

  fireEvent.click(screen.getByRole('button', { name: 'Hediye' }));
  fireEvent.change(screen.getByLabelText('Alıcının kart kodu'), { target: { value: '87654321' } });
  fireEvent.change(screen.getByLabelText('Puan (TL)'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  expect(await screen.findByText(/Hediye gitmiş olabilir/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Yeniden dene' }));
  // Sunucu ilk hediyeyi döndürdü: yeni hediye gitmiş gibi yazılmaz.
  expect(await screen.findByText('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')).toBeVisible();
  expect(screen.queryByText('Hediye gönderildi.')).toBeNull();
  // Aynı bilgilerle bilerek yapılan sonraki hediye gerçekten yeni işlemdir.
  fireEvent.change(screen.getByLabelText('Alıcının kart kodu'), { target: { value: '87654321' } });
  fireEvent.change(screen.getByLabelText('Puan (TL)'), { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gönder' }));
  expect(await screen.findByText('Hediye gönderildi.')).toBeVisible();
  const sent = api.find('POST', '/mobile-app/gifts').map((x) => (x.body as { clientRequestId: string }).clientRequestId);
  expect(sent[1]).toBe(sent[0]);
  expect(sent[2]).not.toBe(sent[0]);
  expect(sent[0]).not.toBe(paid[0]);
}, 15_000);

it('yanıtı kaybolan ödeme yinelenince yeni ödeme gibi yazılmaz; sonraki ödeme yeni kimlikle gider', async () => {
  localStorage.setItem('uye-uygulama', TOKEN);
  localStorage.setItem('uye-oturum:b1', 'oturum');
  localStorage.setItem('uye-duyuru:p1:2026-12-01T00:00:00Z', '1');
  let pays = 0;
  const { api } = renderApp('/uye', { routes: {
    'GET /mobile-app/home': home,
    'GET /mobile-app/me': { ...me, acceptsRequestId: true },
    'POST /mobile-app/payments': () => (++pays === 1 ? reply(503, { statusCode: 503, message: 'Kapalı' }) : { id: 'p', status: 'PAID', provider: 'FAKE', ...(pays === 2 ? { duplicate: true } : {}) }),
  } });
  const press = async (name: string) => {
    fireEvent.change(await screen.findByLabelText('Tutar (TL)'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name }));
  };
  await press('Öde');
  expect(await screen.findByText(/Ödeme alınmış olabilir/)).toBeVisible();
  await press('Yeniden dene');
  expect(await screen.findByText('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')).toBeVisible();
  expect(screen.queryByText('Ödeme alındı.')).toBeNull();
  await press('Öde');
  expect(await screen.findByText('Ödeme alındı.')).toBeVisible();
  const ids = api.find('POST', '/mobile-app/payments').map((x) => (x.body as { clientRequestId: string }).clientRequestId);
  expect(ids[1]).toBe(ids[0]);
  expect(ids[2]).not.toBe(ids[0]);
});

it('kampanyanın görseli, gün ve saatleri, kalan hakkı görünür; eski sunucuda yalnız adı yeter', async () => {
  const row = { description: null, endsAt: null, membersOnly: false, couponCode: null };
  renderApp('/uye#' + TOKEN, { routes: { 'GET /mobile-app/home': { ...home, popup: null, campaigns: [
    { ...row, id: 'k1', name: 'Tatlı günü', description: 'Kahve alana', imageUrl: 'https://cdn.example.com/tatli.webp', featured: true, left: 12, weekdays: [2, 4], dailyStart: '14:00', dailyEnd: '17:00', schedule: null },
    { ...row, id: 'k2', name: 'Akşam', imageUrl: null, featured: false, left: null, weekdays: [], dailyStart: null, dailyEnd: null, schedule: [{ weekday: 5, start: '20:00', end: '23:00' }, { weekday: 6, start: '00:00', end: '00:00' }] },
    { ...row, id: 'k3', name: 'Eski' },
  ] } } });
  expect(await screen.findByText('Sal, Per 14:00–17:00 · Kalan hak: 12')).toBeVisible();
  expect(document.querySelector('img[src="https://cdn.example.com/tatli.webp"]')).toBeInTheDocument();
  expect(screen.getAllByText('Öne çıkan')).toHaveLength(1);
  expect(screen.getByText('Cum 20:00–23:00, Cmt')).toBeVisible();
  expect(screen.getByText('Eski')).toBeVisible();
});
