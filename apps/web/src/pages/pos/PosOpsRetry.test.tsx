/**
 * Kasa işlem ayarları sunucu hatasıyla alınamayınca "Yenile" çıkar: yalnız ayar
 * yeniden okunur, sepetteki ürün ve kuyruk olduğu gibi kalır. Yetki reddi ve eski
 * sunucu geçici hata sayılmaz.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS } from '../../lib/posFloor';
import { ac, adet, dur, ekle, korumaSunucusu, kuyruk, opsOf, urun } from './kesintiKorumaKit';
import { home } from './offlineTestKit';
import { Snapshots } from './offline/snapshots';

const UYARI = 'İşlem ayarları alınamadı.';
const yenile = () => screen.queryByRole('button', { name: 'Yenile' });

afterEach(() => { cleanup(); sessionStorage.clear(); localStorage.clear(); });

const masa = { id: 'm1', name: 'Bahçe 1', shape: 'RECT', seats: 4, x: 0, y: 0, w: 1, h: 1, tickets: [], state: 'EMPTY' };
/** Masalı satış yapan ve masalar ekranında açılan kasa. */
const masali: Record<string, object> = {
  '/pos/terminal': { ...home, settings: { role: 'CASHIER', roleLabel: 'Kasa', profile: null, bridge: null, settings: { ...DEFAULT_SETTINGS, tableSales: true, quickSales: true, startPage: 'TABLES' }, source: {}, version: 'masali' } },
  '/pos/floor': { serverNow: new Date().toISOString(), quickTickets: [], areas: [{ id: 'a1', name: 'Bahçe', gridCols: 4, gridRows: 3, fixtures: [], showPlan: false, colorRules: [], tables: [masa] }] },
};

/** Ayar isteği `durum.kod` ile yanıtlanır; 200 gerçek ayarı verir. */
function kur(kod: number, govde: object = { message: 'x' }, yanitlar: Record<string, object> = {}) {
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const asil = srv.fetchImpl;
  const durum = { kod, bekle: undefined as Promise<void> | undefined, istek: 0 };
  srv.fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
    if ((init?.method ?? 'GET') === 'GET' && yanitlar[path]) return new Response(JSON.stringify(yanitlar[path]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (path === '/pos/terminal/ops') {
      durum.istek++;
      await durum.bekle;
      if (durum.kod !== 200) return new Response(JSON.stringify({ statusCode: durum.kod, ...govde }), { status: durum.kod, headers: { 'Content-Type': 'application/json' } });
    }
    return asil(input, init);
  }) as typeof fetch;
  return { srv, durum };
}
/** Satışa, ödemeye ya da adisyona dokunan istekler; arka plandaki durum bildirimleri sayılmaz. */
const satisYazmalari = (srv: ReturnType<typeof korumaSunucusu>) => srv.istekler.filter((i) => i.method !== 'GET' && /^\/pos\/tickets(\/[^/]+\/(commands|payments))?$/.test(i.path));

describe('işlem ayarları alınamayınca', () => {
  it('500 ve sonraki kesinti, bilinen kısıt yoksa nakit yöntemini kaldırmaz', async () => {
    const { srv } = kur(500);
    ac(srv, new IDBFactory(), true);
    await ekle('Tost');
    await screen.findByText(UYARI);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled());
    srv.net.down = true;
    await ekle('Çay');
    await screen.findByRole('button', { name: /^Bağlantı: Çevrimdışı/ });
    expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeInTheDocument();
  });

  it('429 yanıtında kısıtsız nakit açık kalır', async () => {
    const { srv } = kur(429);
    ac(srv, new IDBFactory(), true);
    await ekle('Tost');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled(), { timeout: 2500 });
  });

  it('yenilemede 500 aynı kişinin kapalı kartını açmaz, nakit açık kalır', async () => {
    const { srv, durum } = kur(200);
    srv.ops['m-ayse'] = opsOf({ restrictedPaymentMethodIds: ['0b000000-0000-4000-8000-000000000002'] });
    ac(srv, new IDBFactory(), true);
    await ekle('Tost');
    await screen.findByRole('button', { name: /^Nakit ile öde/ });
    expect(screen.queryByRole('button', { name: /^Kredi kartı ile öde/ })).toBeNull();
    durum.kod = 500;
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    await screen.findByText(UYARI);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Nakit ile öde/ })).toBeEnabled());
    expect(screen.queryByRole('button', { name: /^Kredi kartı ile öde/ })).toBeNull();
  });

  it.each([500, 503])('%s: Yenile yalnız ayarı okur; ürün bir kez kalır, satış tekrarlanmaz', async (kod) => {
    const factory = new IDBFactory();
    const { srv, durum } = kur(kod);
    ac(srv, factory, true);
    await ekle('Çay');
    await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
    expect(await screen.findByText(UYARI)).toBeInTheDocument();
    const once = { yazma: satisYazmalari(srv).length, komut: srv.applied.length, istek: durum.istek };
    expect(once.komut).toBe(1);

    // Hâlâ bozuk: uyarı kalır, düğme yeniden basılabilir.
    await userEvent.click(yenile()!);
    await waitFor(() => expect(durum.istek).toBe(once.istek + 1));
    await waitFor(() => expect(yenile()).toBeEnabled());

    // Düzeldi: iki hızlı basış tek istek; uyarı kalkar.
    let birak!: () => void;
    durum.kod = 200;
    durum.bekle = new Promise<void>((r) => { birak = r; });
    await userEvent.dblClick(yenile()!);
    expect(yenile()).toBeDisabled();
    birak();
    await waitFor(() => expect(screen.queryByText(UYARI)).toBeNull());
    expect(durum.istek).toBe(once.istek + 2);

    await dur();
    expect(satisYazmalari(srv)).toHaveLength(once.yazma);
    expect(srv.applied).toHaveLength(once.komut);
    expect(await kuyruk(factory)).toEqual([]);
    expect(adet('Çay')).toBe(1);
  });

  it('masalar ekranında da çıkar; düzelince kalkar ve masa planı yerinde kalır', async () => {
    const { srv, durum } = kur(500, undefined, masali);
    ac(srv, new IDBFactory(), true);
    expect(await screen.findByText('Bahçe 1')).toBeInTheDocument();
    expect(await screen.findByText(UYARI)).toBeInTheDocument();
    durum.kod = 200;
    const istek = durum.istek;
    await userEvent.click(yenile()!);
    await waitFor(() => expect(screen.queryByText(UYARI)).toBeNull());
    expect(durum.istek).toBe(istek + 1);
    expect(screen.getByText('Bahçe 1')).toBeInTheDocument();
    expect(satisYazmalari(srv)).toEqual([]);
  });

  it.each([[403, { code: 'FORBIDDEN', message: 'Yetkiniz yok.' }], [404, { message: 'Not Found' }]])('%s geçici hata sayılmaz: Yenile çıkmaz', async (kod, govde) => {
    const { srv, durum } = kur(kod, govde);
    ac(srv, new IDBFactory(), true);
    await urun('Çay');
    await waitFor(() => expect(durum.istek).toBeGreaterThan(0));
    await dur();
    expect(screen.queryByText(UYARI)).toBeNull();
    expect(yenile()).toBeNull();
  });
});

it.each([401, 403])('işlem ayarı %s gelince yalnız yetki reddi kaydedilir', async kod => {
  const write = vi.spyOn(Snapshots.prototype, 'saveOps');
  try {
    const { srv, durum } = kur(kod);
    ac(srv, new IDBFactory(), true);
    await waitFor(() => expect(durum.istek).toBeGreaterThan(0));
    await dur();
    if (kod === 401) expect(write).not.toHaveBeenCalled();
    else expect(write).toHaveBeenCalledWith(expect.any(String), 'm-ayse', null, true);
  } finally { write.mockRestore(); }
});
