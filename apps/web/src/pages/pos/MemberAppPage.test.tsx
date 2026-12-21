import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';

import { ACCOUNT_ID, ownerAccess, signedInRoutes } from '../../test/fakeApi';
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
