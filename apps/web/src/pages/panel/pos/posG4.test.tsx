import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, ownerAccess, signedInRoutes, staffAccess } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { assistantDestination } from '../../pos/assistantAccess';
import { AI_PATH } from '../../../lib/ai';
import { initialMoves } from '../RolesPage';
import { estimateConversations } from '../../../components/shell/ConversationEstimate';

const signedIn = { token: 'oturum', accountId: ACCOUNT_ID };
const businessId = BUSINESS_ID;

it('D·S7/22 yalnız verilebilen üç taşıma izni şube kapsamında başlar', () => {
  const keys = ['POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MOVE_LINES', 'POS_SELL'];
  const defs = keys.map((key) => ({ key, label: key, group: 'Satış', scopes: ['BRANCH' as const, 'ACCOUNT' as const] }));
  expect(initialMoves(defs, ownerAccess())).toEqual({ POS_MOVE_TABLE: 'BRANCH', POS_MERGE_TABLE: 'BRANCH', POS_MOVE_LINES: 'BRANCH' });
  expect(initialMoves(defs, staffAccess())).toEqual({});
  expect(initialMoves(defs)).toEqual({});
});

it('X-08/05 mola anahtarı diğer eşikleri değiştirmeden kaydedilir', async () => {
  const { api } = renderApp('/panel/mesai-kurallari', { ...signedIn, routes: {
    ...signedInRoutes(ownerAccess()), 'GET /break-rules': [], 'GET /attendance-policy': {
      businessId, canManage: true, breakNotifyEnabled: true, forgottenBreakMinutes: 120, breakBlockOnExhausted: false,
      secondConfirmEnabled: false, earlyCheckInMinutes: 30, lateCheckOutMinutes: 30, earlyCheckOutMinutes: 15,
      codeEntryEnabled: true, codeMaxAttempts: 5, codeLockSeconds: 60,
    }, 'PUT /attendance-policy': {},
  } });
  fireEvent.click(await screen.findByLabelText('Mola kullanımını aç'));
  expect(screen.getByText(/Açık molalar bitirilebilir/)).toBeVisible();
  fireEvent.click(screen.getByText('Kuralları kaydet'));
  await waitFor(() => expect(api.find('PUT', '/attendance-policy')[0]?.body).toMatchObject({ businessId, breaksEnabled: false, breakNotifyEnabled: true }));
});

const owner = ownerAccess();
const routes = {
  ...signedInRoutes({ ...owner, permissions: { ...owner.permissions, LOYALTY_MANAGE: 'ACCOUNT', POS_MANAGE: 'ACCOUNT', BONUS_MANAGE: 'ACCOUNT' } }),
  'GET /loyalty/scope': { businesses: [{ id: businessId, name: 'Deneme' }], items: [] },
  'GET /loyalty/program': { businessId, type: 'STAMP', name: 'Üyelik', active: true, stampThreshold: 2, earnRateBp: 500, discountRateBp: 1000, codeFormat: 'QR' },
  'GET /pos-admin/loyalty': { items: [], canEdit: true, methods: [], count: 7, balance: 123, qrTopUp: false, joinUrl: '/sadakat/katil#imza' },
};

it('X-L01/23–25 damga düğmeleri sınırda durur ve eksik kurulum ileri geçemez', async () => {
  renderApp('/panel/sadakat/kasa', { ...signedIn, routes });
  const dec = await screen.findByLabelText('Damga eşiğini azalt');
  const inc = screen.getByLabelText('Damga eşiğini artır');
  expect(dec).toBeDisabled();
  fireEvent.click(inc);
  expect(screen.getByLabelText('Ödül için damga')).toHaveValue(3);
  fireEvent.click(dec);
  expect(screen.getByLabelText('Ödül için damga')).toHaveValue(2);
  fireEvent.change(screen.getByLabelText('Ödül için damga'), { target: { value: '100' } });
  expect(inc).toBeDisabled();
  expect(screen.getByRole('tab', { name: 'Ödül ürünleri' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Program adı'), { target: { value: ' ' } });
  expect(screen.getByRole('tab', { name: 'Kart görünümü' })).toBeDisabled();
  expect(screen.getByText('Sonraki adım')).toBeDisabled();
  expect(screen.getByText('Müşteri katılım bağlantısı')).toHaveAttribute('href', '/sadakat/katil#imza');
});

it('X-L03/13 müşteri oturum açmadan rızasıyla yeni kartını alır', async () => {
  const path = '/pos/loyalty-join';
  const { api } = renderApp('/sadakat/katil#imza', { routes: {
    ['GET ' + path]: { business: 'Deneme', program: 'Kart' }, ['POST ' + path]: { code: '00001111' },
  } });
  fireEvent.change(await screen.findByLabelText(/Ad veya takma ad/), { target: { value: 'Üye' } });
  expect(screen.getByText('Kartımı oluştur')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByText('Kartımı oluştur'));
  expect(await screen.findByText('00001111')).toBeVisible();
  expect(api.find('POST', path)[0].headers['x-join-token']).toBe('imza');
});

it('X-L06/14–15 kart satırında arşiv durumu ve yeniden etkinleştirme menüsü var', async () => {
  const action = '/loyalty/members/k/restore';
  const { api } = renderApp('/panel/sadakat/kasa', { ...signedIn, routes: { ...routes,
    'GET /pos-admin/loyalty/records': { items: [{ id: 'k', code: '00001111', name: 'Üye', balance: 0, archivedAt: '2026-01-01T00:00:00Z' }] },
    ['POST ' + action]: {},
  } });
  fireEvent.click(await screen.findByRole('tab', { name: 'Kartlar' }));
  fireEvent.click(await screen.findByLabelText('Üye kart işlemleri'));
  expect(screen.getByRole('cell', { name: 'Arşivde', hidden: true })).toBeInTheDocument();
  fireEvent.click(screen.getByText('Kartı etkinleştir'));
  await waitFor(() => expect(api.find('POST', action)).toHaveLength(1));
});

it('X-08/13–14 ücretsiz adet ve prim planı ayrı, günlük puan korunur', async () => {
  const path = '/pos-admin/staff-points/wallets';
  const { api } = renderApp('/panel/satis-ekrani/personel-indirimleri', { ...signedIn, routes: {
    ...routes, 'GET /me/branches': [{ id: BRANCH_ID, name: 'Şube', businessId, businessName: 'Deneme' }],
    'GET /pos-admin/staff-points/items': { items: [{ id: 'u', name: 'Tost', staffAllowed: true, staffPoints: 5 }] },
    ['GET ' + path]: { items: [{ membershipId: 'm', name: 'Personel', dailyPoints: 8, balance: 0, usedToday: 0, freeItemLimit: 1, drinkItemId: 'u' }] },
    ['PUT ' + path + '/m']: {},
  } });
  const limit = await screen.findByLabelText('Ücretsiz adet');
  expect(screen.getByText('Prim yüzdesi ve hedefler')).toHaveAttribute('href', '/panel/prim');
  fireEvent.change(limit, { target: { value: '3' } });
  fireEvent.blur(limit);
  await waitFor(() => expect(api.find('PUT', path + '/m')[0]?.body).toEqual({ businessId, dailyPoints: 8, freeItemLimit: 3 }));
});

it('X-25/01,06,08 masaüstü menüsü kapanır, dil değişir, yarım kalan rehber sayılır', async () => {
  const media = window.matchMedia;
  const mock = vi.spyOn(window, 'matchMedia').mockImplementation((s) => ({ ...media(s), matches: s.includes('min-width') }));
  try {
    renderApp('/panel', { ...signedIn, routes: {
      ...routes, 'GET /guides/progress': { items: [{ guideKey: 'kabuk', status: 'STARTED', step: 1 }, { guideKey: 'bitmiş', status: 'DONE' }] },
    } });
    expect(await screen.findByLabelText('1 yarım kalan rehber')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Menüyü kapat'));
    expect(screen.queryByLabelText('Ana menü')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Menüyü aç'));
    // Dil menüsü (panel dili, s-dil): seçilen dilin sözlüğü yüklenir, menü çevrilir.
    fireEvent.click(screen.getByLabelText('Dil · Türkçe'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'English' }));
    expect(await screen.findByLabelText('Main menu')).toHaveTextContent('Overview');
    fireEvent.click(await screen.findByLabelText('Language · English'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Türkçe/ }));
    expect(await screen.findByLabelText('Ana menü')).toHaveTextContent('Genel bakış');
  } finally { mock.mockRestore(); }
});

it('X-25/13 konuşma tahmini kişisel limiti aşmaz, ücretsiz yanıtı ortalamaya eklemez', () => {
  expect(estimateConversations(100, 10, 30, [3, 0, 5])).toBe(5);
  expect(estimateConversations(11, 10, null, [3, 5])).toBe(2);
  expect(estimateConversations(40, 0, null, [0])).toBeNull();
});

it('X-A01/02,03 anahtar kredisi ve API değişiklikleri kendi sekmelerinde', async () => {
  const { api } = renderApp('/panel/ayarlar/api', { ...signedIn, routes: {
    ...signedInRoutes({ ...owner, permissions: { ...owner.permissions, API_MANAGE: 'ACCOUNT' } }),
    'GET /api-access/keys': { keys: [{ id: 'k', name: 'Deneme', scope: 'READ', allBranches: true, status: 'ACTIVE', prefix: 'test', createdAt: '2026-01-01T00:00:00Z', today: { requests: 2, rejected: 0 }, remainingRequests: 118 }], salesKeys: [], limits: { perMinute: 120 } },
    'GET /release-notes': { items: [] },
  } });
  expect(await screen.findByText(/118 istek kaldı/)).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Yenilikler' }));
  expect(await screen.findByText('API yenilikleri')).toBeVisible();
  await waitFor(() => expect(api.find('GET', '/release-notes').some((q) => q.query.get('scope') === 'API')).toBe(true));
});

it('X-09/23,26 içerik izni tek başına pano ve canlı şerit sorgularını açmaz', async () => {
  const { api } = renderApp('/panel', { ...signedIn, routes: signedInRoutes({
    ...staffAccess(), permissions: { ...staffAccess().permissions, SALES_VIEW: 'ACCOUNT' },
  }) });
  await screen.findByLabelText('Dil · Türkçe');
  expect(api.find('GET', '/overview/period')).toHaveLength(0);
  expect(api.find('GET', '/overview/pulse')).toHaveLength(0);
});

it('X-25/13 üst menüde kişisel hak ve geçmişle hesaplanan tahmin görünür', async () => {
  renderApp('/panel', { ...signedIn, routes: {
    ...signedInRoutes({ ...owner, permissions: { ...owner.permissions, AI_USE: 'ACCOUNT' } }),
    'GET /ai': { features: { freeText: true }, me: { used: 10, limit: 30 }, balance: { balance: 100 } },
    'GET /ai/conversations': { items: [{ creditsUsed: 3 }, { creditsUsed: 0 }, { creditsUsed: 5 }] },
  } });
  fireEvent.click(await screen.findByLabelText('Kullanıcı menüsü'));
  expect(await screen.findByText(/Tahmini konuşma sayısı 5 ·/)).toBeVisible();
});

it('X-A01/09 satıştan farklı veya doğrulanmamış panel üyeliğine geçilmez', () => {
  expect(assistantDestination('başka', 'üye')).toBeNull();
  expect(assistantDestination(undefined, 'üye')).toBeNull();
  expect(assistantDestination('üye', 'üye')).toBe(AI_PATH + '?sekme=asistan');
  expect(assistantDestination(null, 'üye')).toBe(AI_PATH + '?sekme=asistan');
});
