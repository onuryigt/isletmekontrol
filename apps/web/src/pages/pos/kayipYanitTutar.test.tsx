/**
 * Eklenen ürünün yanıtı kaybolur, bağlantı kısa süre döner: kilit yanıtı ürünü zaten içerir, kuyruktaki kayıt
 * henüz gidememiştir. Ürün ekranda iki kez sayılmamalı, kesinti sürerse müşteriden iki katı para istenmemeli.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';

import { Snapshots } from './offline/snapshots';
import type { Ticket } from '../../lib/pos';
import { offlineServer, renderPos } from './offlineTestKit';

const uzun = { timeout: 20_000 };
afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

it.each([
  ['kısa dönüşte', false, false, false, false],
  ['sayfa yenilenince', true, false, false, false],
  ['cihaz deposu boşken sayfa yenilenince', true, true, false, false],
  ['kayıtlar geç okunurken sayfa yenilenince', true, false, true, false],
  ['iki kez yenilenince', true, false, false, true],
] as const)('yanıtı kaybolan ürün %s iki kez sayılmaz', async (_ad, yenile, bosDepo, yavas, tekrar) => {
  const factory = new IDBFactory();
  const srv = offlineServer();
  const asil = srv.fetchImpl;
  let yeniden = false;
  let kayip = false; let kapali = false; let kilit = 0; let degistir: ((t: Ticket) => Ticket) | null = null;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const id = /\/pos\/tickets\/([^/]+)\/lock$/.exec(url)?.[1];
    if (id && !srv.net.down) {
      const t = srv.tickets.get(id);
      if (t) { kilit++; return new Response(JSON.stringify({ ticket: degistir ? degistir(t) : t }), { status: 200 }); }
    }
    if (init?.method === 'POST' && /\/(commands|replay)$/.test(url)) {
      if (yeniden) {
        const res = await asil(input, init);
        if (res.ok) yeniden = false;
        return res;
      }
      if (kapali) return new Response(JSON.stringify({ message: 'x' }), { status: 502 });
      if (kayip) { await asil(input, init); srv.net.down = true; throw new TypeError('yanıt kayboldu'); }
    }
    return asil(input, init);
  }) as typeof fetch;
  let ekran = renderPos(srv, { signedIn: true, factory });
  const ekle = (ad: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${ad}, ₺`) }));
  const toplam = () => screen.getByLabelText('Toplam').textContent;
  await screen.findByRole('button', { name: /^Çay, ₺/ }, uzun);
  ekle('Çay');
  await waitFor(() => expect(srv.applied.filter((c) => c.type === 'ADD_ITEM')).toHaveLength(1), uzun);
  await waitFor(() => expect(toplam()).toContain('₺15,00'), uzun);
  await waitFor(() => expect(kilit).toBeGreaterThan(0), uzun);
  await act(async () => { await new Promise((r) => setTimeout(r, 600)); });

  kayip = true;
  ekle('Tost');
  await waitFor(() => expect(srv.applied.filter((c) => c.type === 'ADD_ITEM')).toHaveLength(2), uzun);
  await waitFor(() => expect(toplam()).toContain('₺75,00'), uzun);

  // Bağlantı döner: okuma ve kilit çalışır, kuyruk gönderilemez.
  kapali = true;
  const once = kilit;
  srv.net.down = false;
  if (yenile) {
    ekran.unmount();
    if (yavas) {
      let birak!: () => void;
      const bekle = new Promise<void>(resolve => { birak = resolve; });
      const oku = Snapshots.prototype.openTickets;
      const gecikme = vi.spyOn(Snapshots.prototype, 'openTickets').mockImplementationOnce(async function (this: Snapshots) {
        const rows = await oku.call(this);
        await bekle;
        return rows;
      });
      try {
        renderPos(srv, { signedIn: true, factory });
        await screen.findByRole('button', { name: /^Çay, ₺/ }, uzun);
        await waitFor(() => expect(gecikme).toHaveBeenCalled(), uzun);
        expect(kilit).toBe(once);
      } finally { birak(); gecikme.mockRestore(); }
    } else ekran = renderPos(srv, { signedIn: true, factory: bosDepo ? new IDBFactory() : factory });
  } else window.dispatchEvent(new Event('online'));
  await waitFor(() => expect(kilit).toBeGreaterThan(once), uzun);
  await act(async () => { await new Promise((r) => setTimeout(r, 500)); });
  expect(toplam()).toContain('₺75,00');

  if (tekrar) {
    const ilk = kilit;
    ekran.unmount();
    ekran = renderPos(srv, { signedIn: true, factory });
    await waitFor(() => expect(kilit).toBeGreaterThan(ilk), uzun);
    await act(async () => { await new Promise(r => setTimeout(r, 500)); });
    expect(toplam()).toContain('₺75,00');
  }

  // Başka kasanın ödemesi beklemeden görünür.
  if (!yenile) {
    degistir = (t) => ({ ...t, version: t.version + 1, paidTotal: 1500, remaining: t.total - 1500 });
    const simdi = kilit;
    await waitFor(() => expect(kilit).toBeGreaterThan(simdi), { timeout: 30_000 });
    await waitFor(() => expect(document.body.textContent).toMatch(/Ödenen/), uzun);
    expect(toplam()).toContain('₺75,00');
    expect(screen.getByText('Tahmini toplam')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
    degistir = null;
  }

  kapali = false; kayip = false; yeniden = !bosDepo;
  await act(async () => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(srv.applied.filter((c) => c.type === 'ADD_ITEM')).toHaveLength(2), uzun);
  await waitFor(() => expect(yeniden).toBe(false), uzun);
  await waitFor(() => expect(screen.queryByText('Tahmini toplam')).not.toBeInTheDocument(), uzun);
  expect(toplam()).toContain('₺75,00');
  expect(srv.applied.filter(c => c.type === 'ADD_ITEM')).toHaveLength(2);
}, 90_000);
