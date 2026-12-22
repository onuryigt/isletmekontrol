import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, baglan, basimIsareti, dur, ekle, fisler, kasaUygulamasi, kes, korumaSunucusu, opsOf } from './kesintiKorumaKit';
import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { home } from './offlineTestKit';

let kasa: ReturnType<typeof kasaUygulamasi>;
let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
  kasa = kasaUygulamasi();
});
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

describe('mutfağa ikinci fiş çıkmaz', () => {
  it('ödeme fişi basılırken sayfa kapanırsa mutfağa giden ürün bağlantı gelince yeniden gönderilmez', async () => {
    const srv = korumaSunucusu({ 'm-ayse': opsOf({ autoPromotions: { timezone: 'Europe/Istanbul', items: [] } }) });
    const asil = srv.fetchImpl;
    srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://test.local').pathname;
      if (!srv.net.down && path === '/api/pos/terminal') {
        return new Response(JSON.stringify({ ...home, settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: false, quickSales: true, startPage: 'QUICK' }, source: {}, version: 'oto', offline: { enabled: true, maxMinutes: 240, allowCash: true, cardLater: false, kitchenOnSync: 'AUTO' } } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return asil(input, init);
    }) as typeof fetch;
    const view = ac(srv, factory, true);
    await screen.findByRole('button', { name: /^Tost, ₺/ });
    await dur(2500); // kasa (çekmece) durumu ve kurallar öğrenildi
    await kes(srv);
    await ekle('Tost');
    kasa.kapat(); // yazıcı işi alır, sonucu sayfa kapanmadan gelmez
    const canli = setInterval(() => localStorage.setItem('ik.pos.till', JSON.stringify({ at: Date.now() })), 50);
    try {
      const dugme = await screen.findByRole('button', { name: 'Nakit ile öde' });
      await waitFor(() => expect(dugme).toBeEnabled(), { timeout: 5000 });
      fireEvent.click(dugme);
      const p = await screen.findByRole('dialog', { name: 'Nakit ile ödeme' });
      fireEvent.click(within(p).getByRole('button', { name: /^Ödemeyi al/ }));
      await waitFor(() => expect(JSON.parse(localStorage.getItem('ik.pos.lp.q') ?? '[]').length).toBeGreaterThan(0), { timeout: 5000 });
    } finally {
      clearInterval(canli);
    }
    view.unmount();
    kasa = kasaUygulamasi();
    await waitFor(() => expect(fisler(kasa)).toEqual([{ Tost: 1 }]));
    ac(srv, factory, true);
    await waitFor(() => expect(adet('Tost')).toBe(1), { timeout: 10_000 });
    srv.applied.length = 0;
    await baglan(srv);
    await dur(5000);
    expect(srv.applied.filter((c) => c.type === 'SEND' && !basimIsareti(c))).toEqual([]);
    expect(srv.istekler.filter((i) => i.method === 'POST' && !i.kesikken && /SEND/.test(JSON.stringify(i.body ?? '')) && !/:KITCHEN:/.test(JSON.stringify(i.body))).map((i) => i.path)).toEqual([]);
  });
});
