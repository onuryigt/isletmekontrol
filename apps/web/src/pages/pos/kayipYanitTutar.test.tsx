/**
 * Eklenen ürünün yanıtı kaybolur, bağlantı kısa süre döner: kilit yanıtı ürünü zaten içerir, kuyruktaki kayıt
 * henüz gidememiştir. Ürün ekranda iki kez sayılmamalı, kesinti sürerse müşteriden iki katı para istenmemeli.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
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
  { ad: 'kısa dönüşte' },
  { ad: 'işlem listesiyle kısa dönüşte', liste: true },
  { ad: 'işlem listesiyle eski sürümden iki kez yenilenince', liste: true, yenile: true, tekrar: true, eski: true },
  { ad: 'sayfa yenilenince', yenile: true },
  { ad: 'cihaz deposu boşken sayfa yenilenince', yenile: true, bosDepo: true },
  { ad: 'kayıtlar geç okunurken sayfa yenilenince', yenile: true, yavas: true },
  { ad: 'iki kez yenilenince', yenile: true, tekrar: true },
  { ad: 'eski sürümden iki kez yenilenince', yenile: true, tekrar: true, eski: true },
])('yanıtı kaybolan ürün $ad iki kez sayılmaz', async ({ yenile, bosDepo, yavas, tekrar, eski, liste }) => {
  const factory = new IDBFactory();
  const srv = offlineServer({ appliedOps: liste });
  const asil = srv.fetchImpl;
  let gonderiliyor = false;
  let devam!: () => void;
  const bekleyenGonderim = new Promise<void>(resolve => { devam = resolve; });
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
      if (kapali && liste && !yenile) {
        gonderiliyor = true;
        await bekleyenGonderim;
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
  // Önceki sürüm ilk gönderim sürümünü diske yazmıyordu.
  const put = IDBObjectStore.prototype.put;
  let eksikYazildi = false;
  const onceki = eski && vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
    if (this.name === 'outbox' && args[0]?.sentFrom) {
      args[0] = { ...args[0] };
      delete args[0].sentFrom;
      eksikYazildi = true;
    }
    return put.apply(this, args);
  });
  try {
    ekle('Tost');
    await waitFor(() => expect(srv.applied.filter((c) => c.type === 'ADD_ITEM')).toHaveLength(2), uzun);
    await waitFor(() => expect(toplam()).toContain('₺75,00'), uzun);
    if (eski) expect(eksikYazildi).toBe(true);
    await act(async () => { await new Promise(r => setTimeout(r, 300)); });
  } finally { if (onceki) onceki.mockRestore(); }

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

  // Yalnızca sunucunun işlem listesi yanıtı kaybolan eklemeyi kesinleştirir.
  const kontrolEt = () => {
    const nakit = screen.getByRole('button', { name: 'Nakit ile öde' });
    if (liste) {
      expect(screen.queryByText('Tahmini toplam')).not.toBeInTheDocument();
      expect(nakit).toBeEnabled();
    } else {
      expect(screen.getByText('Tahmini toplam')).toBeVisible();
      expect(nakit).toBeDisabled();
    }
  };
  if (eski) await waitFor(kontrolEt, uzun);

  // Başka kasanın ödemesi beklemeden görünür.
  if (!yenile) {
    const bakiyeyiDogrula = () => {
      expect(toplam()).toContain('₺75,00');
      expect(screen.getByLabelText('Ödenen')).toHaveTextContent('₺15,00');
      expect(screen.getByLabelText('Kalan')).toHaveTextContent(liste ? '₺60,00' : 'Kalan —');
    };
    try {
      // Kuyruk yeniden gönderilirken kilit yanıtı gelebilir. Bakiye görünse de
      // işlem sürerken yeni tahsilat başlatılamaz.
      if (liste) await waitFor(() => expect(gonderiliyor).toBe(true), uzun);
      degistir = (t) => ({ ...t, version: t.version + 1, paidTotal: 1500, remaining: t.total - 1500 });
      const simdi = kilit;
      await waitFor(() => expect(kilit).toBeGreaterThan(simdi), { timeout: 30_000 });
      await waitFor(bakiyeyiDogrula, uzun);
      if (liste) expect(screen.getByRole('button', { name: 'Nakit ile öde' })).toBeDisabled();
      else kontrolEt();
    } finally { devam(); }
    // Gönderim bitince aynı bakiye korunur. Nakit yalnız kesin tutarda açılır.
    await waitFor(() => { bakiyeyiDogrula(); kontrolEt(); }, uzun);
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

it('sürüm reddinin hemen ardından bağlantı koparsa gönderilemeyen tost toplamda kalır', async () => {
  const srv = offlineServer();
  const asil = srv.fetchImpl;
  let ret = 0;
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const kilit = /\/pos\/tickets\/([^/]+)\/lock$/.exec(url)?.[1];
    if (kilit && !srv.net.down) return Response.json({ ticket: srv.tickets.get(kilit) });
    const id = /\/pos\/tickets\/([^/]+)\/commands$/.exec(url)?.[1];
    if (id && !srv.net.down && srv.applied.some(c => c.type === 'ADD_ITEM')) {
      const ticket = srv.tickets.get(id)!;
      srv.tickets.set(id, { ...ticket, version: ticket.version + 1 });
      const res = await asil(input, init);
      ret = res.status;
      srv.net.down = true;
      return res;
    }
    return asil(input, init);
  }) as typeof fetch;
  renderPos(srv, { signedIn: true, factory: new IDBFactory() });
  fireEvent.click(await screen.findByRole('button', { name: /^Çay, ₺/ }, uzun));
  await waitFor(() => expect(srv.applied.filter(c => c.type === 'ADD_ITEM')).toHaveLength(1), uzun);
  await act(async () => { await new Promise(r => setTimeout(r, 600)); });
  fireEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(ret).toBe(409), uzun);
  await act(async () => { await new Promise(r => setTimeout(r, 600)); });
  expect(screen.getByLabelText('Toplam').textContent).toContain('₺75,00');
  expect(srv.applied.filter(c => c.type === 'ADD_ITEM')).toHaveLength(1);
});
