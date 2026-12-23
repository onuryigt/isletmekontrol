import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { MyAccess } from '../../api/types';
import { ACCOUNT_ID, BUSINESS_ID, reply, signedInRoutes, staffAccess } from '../../test/fakeApi';
import { renderApp } from '../../test/render';
import { visibleCards } from './StaffHome';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const TOKEN = 'tok_0123456789abcdef0123';

function seller(): MyAccess {
  const a = staffAccess();
  return { ...a, permissions: { ...a.permissions, POS_SELL: 'BRANCH' }, modules: { POS: true } } as MyAccess;
}

const my = (over: object = {}) => ({
  business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
  businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }],
  balance: 20,
  dailyPoints: 50,
  dailyUsed: 30,
  dailyLeft: 20,
  available: 40,
  items: [
    { menuItemId: 'i1', name: 'Filtre kahve', categoryName: 'Kahveler', price: 6000, points: 30, affordable: true, missing: 0 },
    { menuItemId: 'i2', name: 'Cheesecake', categoryName: 'Tatlılar', price: 14000, points: 70, affordable: false, missing: 30 },
  ],
  transactions: [
    { id: 't1', kind: 'SPEND', points: -30, ticketNumber: 12, items: [{ name: 'Latte', quantity: 1 }], note: null, byName: 'Deniz Kaya', reversed: false, createdAt: '2026-12-13T09:00:00.000Z' },
    { id: 't2', kind: 'GRANT', points: 20, note: 'Ay sonu', byName: 'Ayşe Yılmaz', reversed: false, createdAt: '2026-12-01T09:00:00.000Z' },
  ],
  ...over,
});

const purchase = (over: object = {}) => ({
  id: 'sp1',
  status: 'PENDING',
  businessName: 'Yılmaz Kafe',
  branchName: 'Kadıköy',
  ticketNumber: 57,
  items: [{ name: 'Cheesecake', quantity: 1, pointsEach: 70, points: 70 }],
  required: 70,
  short: 30,
  wallet: { balance: 20, dailyLeft: 20, available: 40 },
  expiresAt: '2026-12-13T10:05:00.000Z',
  mine: false,
  ...over,
});

describe('Puanım (/m/puanim)', () => {
  it('kart yalnız satış ekranı kullanan personelde görünür', () => {
    expect(visibleCards(staffAccess()).map((c) => c.key)).not.toContain('staffPoints');
    expect(visibleCards(seller()).map((c) => c.key)).toContain('staffPoints');
  });

  it('kalan ve günlük puan, alınabilir ürünler ve kaç puan eksik, son hareketler', async () => {
    renderApp('/m/puanim', { ...signedIn, routes: { ...signedInRoutes(seller()), 'GET /me/staff-points': my() } });
    expect(await screen.findByRole('heading', { name: 'Puanım' })).toBeInTheDocument();
    expect(await screen.findByText(/Şu an harcayabileceğiniz/)).toHaveTextContent('40 puan');
    const list = screen.getByRole('list', { name: 'Puanla alınabilen ürünler' });
    expect(within(within(list).getByRole('listitem', { name: 'Filtre kahve' })).getByText('Alabilirsiniz')).toBeInTheDocument();
    expect(within(within(list).getByRole('listitem', { name: 'Cheesecake' })).getByText('30 puan eksik')).toBeInTheDocument();
    const history = screen.getByRole('list', { name: 'Son puan hareketleri' });
    expect(within(history).getByText('Latte')).toBeInTheDocument();
    expect(within(history).getByText('-30')).toBeInTheDocument();
    expect(within(history).getByText('Puan yüklendi')).toBeInTheDocument();
  });

  it.each([
    ['tek hak', { freeItemLeft: 1, drinkUsed: false }, 'Bugün bir adet ücretsiz', 'Alabilirsiniz'],
    ['birden çok hak', { freeItemLeft: 3, drinkUsed: false }, 'Bugün 3 adet ücretsiz', 'Alabilirsiniz'],
    ['hak bitti', { freeItemLeft: 0, drinkUsed: true }, '70 puan · Günlük hak kullanıldı', '30 puan eksik'],
  ])('günlük ücretsiz hak ürünün satırında yazar: %s', async (_, wallet, text, chip) => {
    renderApp('/m/puanim', { ...signedIn, routes: { ...signedInRoutes(seller()), 'GET /me/staff-points': my({ drinkItemId: 'i2', ...wallet }) } });
    const list = await screen.findByRole('list', { name: 'Puanla alınabilen ürünler' });
    // Puanı yetmese de hakkı varken alabilir.
    const free = within(list).getByRole('listitem', { name: 'Cheesecake' });
    expect(within(free).getByText(text)).toBeVisible();
    expect(within(free).getByText(chip)).toBeVisible();
    expect(within(list).getByRole('listitem', { name: 'Filtre kahve' })).toHaveTextContent('30 puan');
  });

  it('personel puanı tanımlı değilse açıklayıcı boş durum', async () => {
    renderApp('/m/puanim', { ...signedIn, routes: { ...signedInRoutes(seller()), 'GET /me/staff-points': my({ business: null, businesses: [], items: [], transactions: [] }) } });
    expect(await screen.findByText('Personel puanı tanımlı değil')).toBeInTheDocument();
  });
});

describe('puanla alım onayı (/m/puanim/onay/:token)', () => {
  it('puan yetersizse uyarır ve onay düğmesi pasif', async () => {
    renderApp(`/m/puanim/onay/${TOKEN}`, { ...signedIn, routes: { ...signedInRoutes(seller()), [`GET /me/staff-points/purchases/${TOKEN}`]: purchase() } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Puanınız yetersiz: 30 puan eksik.');
    expect(screen.getByText('Gerekli puan').nextSibling).toHaveTextContent('70');
    expect(screen.getByText('Mevcut puanınız').nextSibling).toHaveTextContent('40');
    expect(screen.getByRole('button', { name: 'Onayla' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Vazgeç' })).toBeEnabled();
  });

  it('yeterli puanla onaylanır', async () => {
    const user = userEvent.setup();
    let confirmed = false;
    const { api } = renderApp(`/m/puanim/onay/${TOKEN}`, {
      ...signedIn,
      routes: {
        ...signedInRoutes(seller()),
        [`GET /me/staff-points/purchases/${TOKEN}`]: () => purchase({ required: 30, short: 0, items: [{ name: 'Filtre kahve', quantity: 1, points: 30 }], status: confirmed ? 'CONFIRMED' : 'PENDING' }),
        [`POST /me/staff-points/purchases/${TOKEN}/confirm`]: () => {
          confirmed = true;
          return purchase({ status: 'CONFIRMED', required: 30, short: 0 });
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(api.find('POST', `/me/staff-points/purchases/${TOKEN}/confirm`)).toHaveLength(1));
    expect(await screen.findByRole('status')).toHaveTextContent('Alım onaylandı');
  });

  it('süresi dolmuş ya da bilinmeyen QR', async () => {
    renderApp(`/m/puanim/onay/${TOKEN}`, { ...signedIn, routes: { ...signedInRoutes(seller()), [`GET /me/staff-points/purchases/${TOKEN}`]: reply(404, { code: 'STAFF_PURCHASE_NOT_FOUND', message: 'İstek bulunamadı.' }) } });
    expect(await screen.findByText(/bulunamadı ya da süresi doldu/)).toBeInTheDocument();
  });
});
