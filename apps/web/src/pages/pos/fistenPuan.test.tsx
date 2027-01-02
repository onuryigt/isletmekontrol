/** Kartını göstermeyi unutan müşteri puanını dijital fişinden alır: fişteki düğme, üye girişi ve sonuç; işletme ayarı. */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACCOUNT_ID, reply } from '../../test/fakeApi';
import { renderApp } from '../../test/render';

const APP = `${ACCOUNT_ID}.b1.imza`;
const FIS = 'a'.repeat(112);
const program = { name: 'Kahve puan', type: 'POINTS', stampThreshold: 10, stampReward: 'Kahve', codeFormat: 'QR', cardTitle: null, earnRateBp: 500, discountRateBp: 1000 };
const home = { business: 'Deneme Kahve', program, stories: [], sliders: [], popup: null, campaigns: [], pushPublicKey: 'BAAA', smsLogin: false, payments: 'FAKE' };
const me = {
  business: 'Deneme Kahve', member: { id: 'm1', name: 'Ayşe Yılmaz', code: '12345678', balance: 3000, visitCount: 1, frozen: false },
  program, transactions: [], orders: [], gifts: [], giftsLeftToday: 3, payments: [], devices: 0,
};
const bill = {
  fiscal: false, status: 'PAID', business: { name: 'Deneme Kahve' }, branchName: 'Merkez', ticketNumber: 42, tableName: '', timezone: 'Europe/Istanbul', currency: 'TRY',
  openedAt: '2026-01-01T10:00:00Z', closedAt: '2026-01-01T11:00:00Z', footer: '', lines: [], subtotal: 60000, discountTotal: 0, treatTotal: 0, serviceCharge: 0, total: 60000,
  taxes: [], payments: [], paidTotal: 60000, refundedTotal: 0, claim: { appToken: APP },
};
const CLAIM = 'POST /mobile-app/receipt-claim';
const routes = { 'GET /mobile-app/home': home, 'GET /mobile-app/me': me, 'POST /mobile-app/join': { session: 'oturum' }, [CLAIM]: { points: 3000, balance: 3000 } };
const calls = (v: ReturnType<typeof renderApp>) => v.api.find('POST', '/mobile-app/receipt-claim');
const withReceipt = { pathname: '/uye', hash: '#' + APP, state: { receipt: FIS } };

// Sayfalar ilk açılışta yüklenir; yükleme süresi testin bekleme süresinden yemesin.
beforeAll(async () => { await import('./MemberAppPage'); await import('./OrderTrackingPage'); }, 120_000);
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('fişten puan', () => {
  it('fişteki düğmeden üye olunca puan kendiliğinden yazılır', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(bill)));
    const view = renderApp('/siparis-takip#' + FIS, { routes });
    fireEvent.click(await screen.findByRole('button', { name: 'Puanımı al' }));
    expect(await screen.findByText(/Fişinizin puanı için üye olun/)).toBeVisible();
    expect(calls(view)).toHaveLength(0);
    await userEvent.type(screen.getByLabelText(/Ad veya takma ad/), 'Ayşe');
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Üye ol' }));
    expect(await screen.findByText(/Fişinizden .*30,00.* puan kazandınız/)).toBeVisible();
    expect(calls(view)[0].body).toEqual({ token: FIS });
  });

  it('puanı alınamayan fişte düğme yoktur', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...bill, claim: null })));
    renderApp('/siparis-takip#' + FIS, { routes });
    expect(await screen.findByText('Yazdır / PDF kaydet')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Puanımı al' })).toBeNull();
  });

  it('girişi açık üyede hemen yazılır; damga programında damga söylenir', async () => {
    localStorage.setItem('uye-oturum:b1', 'oturum');
    const stamp = { ...program, type: 'STAMP' };
    const view = renderApp(withReceipt, { routes: { ...routes, 'GET /mobile-app/me': { ...me, program: stamp }, 'GET /mobile-app/home': { ...home, program: stamp }, [CLAIM]: { points: 1, balance: 4 } } });
    expect(await screen.findByText(/Fişinizden 1 damga kazandınız/)).toBeVisible();
    expect(calls(view)).toHaveLength(1);
  });

  it('alınmış fişte sunucunun nedeni yazılır, yeniden deneme çıkmaz', async () => {
    localStorage.setItem('uye-oturum:b1', 'oturum');
    renderApp(withReceipt, { routes: { ...routes, [CLAIM]: reply(409, { message: 'Bu fişten puan alınamıyor.' }) } });
    expect(await screen.findByText('Bu fişten puan alınamıyor.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Yeniden dene' })).toBeNull();
  });

  it('bağlantı koparsa yeniden denenir', async () => {
    localStorage.setItem('uye-oturum:b1', 'oturum');
    let n = 0;
    const view = renderApp(withReceipt, { routes: { ...routes, [CLAIM]: () => (n++ ? { points: 3000, balance: 3000 } : reply(503, { message: 'Sunucu yanıt vermiyor.' })) } });
    await userEvent.click(await screen.findByRole('button', { name: 'Yeniden dene' }));
    expect(await screen.findByText(/Fişinizden .*30,00.* puan kazandınız/)).toBeVisible();
    await waitFor(() => expect(calls(view)).toHaveLength(2));
  });

  it('kesin yanıttan sonra fiş geçiş bilgisinden silinir: yenilemede yeniden istenmez', async () => {
    localStorage.setItem('uye-oturum:b1', 'oturum');
    const place = () => screen.getByTestId('location').dataset;
    for (const answer of [{ points: 3000, balance: 3000 }, reply(409, { message: 'Bugün bir fişin puanını aldınız.' })]) {
      const view = renderApp(withReceipt, { routes: { ...routes, [CLAIM]: answer } });
      expect(await screen.findByText(/puan kazandınız|Bugün bir fişin/)).toBeVisible();
      await waitFor(() => expect(place().state).toBe('null'));
      expect(place().hash).toBe('#' + APP);
      expect(screen.getByText(/puan kazandınız|Bugün bir fişin/)).toBeVisible();
      expect(calls(view)).toHaveLength(1);
      view.unmount();
    }
  });

  it('SMS ile giriş kapalıysa giriş önerilmez', async () => {
    const view = renderApp(withReceipt, { routes });
    expect(await screen.findByText('Fişinizin puanı için üye olun.')).toBeVisible();
    view.unmount();
    renderApp(withReceipt, { routes: { ...routes, 'GET /mobile-app/home': { ...home, smsLogin: true } } });
    expect(await screen.findByText('Fişinizin puanı için üye olun ya da giriş yapın.')).toBeVisible();
  });

  it('puan yazılırken geri dönen müşteri uygulama sayfasına geri çekilmez', async () => {
    localStorage.setItem('uye-oturum:b1', 'oturum');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(bill)));
    let answer!: () => void;
    const view = renderApp('/siparis-takip#' + FIS, { routes: { ...routes, [CLAIM]: () => new Promise((ok) => { answer = () => ok({ points: 3000, balance: 3000 }); }) } });
    fireEvent.click(await screen.findByRole('button', { name: 'Puanımı al' }));
    await waitFor(() => expect(calls(view)).toHaveLength(1));
    fireEvent.click(screen.getByTestId('location'));
    expect(await screen.findByRole('button', { name: 'Puanımı al' })).toBeVisible();
    await act(async () => { answer(); await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByTestId('location')).toHaveTextContent('/siparis-takip');
  });
});
