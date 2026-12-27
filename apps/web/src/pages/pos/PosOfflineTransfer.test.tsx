/**
 * Kesintide açık kalan adisyon başka cihazda kapanınca ürünler yeni adisyona aktarılır.
 * Aktarma gönderim gruplarını, sıralarını ve basım işaretlerini korur: mutfağa ikinci fiş
 * çıkmaz, basılmış ürün yeni adisyonda da izinsiz çıkarılamaz (docs/sozlesme/kesinti-islemleri.md, kural 11).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, arti, baglan, dur, ekle, eksi, fisler, kasaUygulamasi, kes, korumaSunucusu, type KorumaSunucusu, kuyruk, mutfaga, opsOf, RET, sil, sunucuGonderimleri } from './kesintiKorumaKit';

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

const gonderim = async () => (await kuyruk(factory)).filter((e) => e.cmd?.type === 'SEND').length;
async function bas() {
  const once = await gonderim();
  await mutfaga();
  await waitFor(async () => expect(await gonderim()).toBe(once + 1));
}
const bosaldi = () => waitFor(async () => expect(await kuyruk(factory)).toEqual([]));

/** Sunucudaki boş adisyonda kesinti başlar; `kesikte` yapılanlardan sonra adisyon başka kasada kapanır ve çakışma açılır. */
async function cakisma(kesikte: () => Promise<void>) {
  const srv = korumaSunucusu({ 'm-ayse': opsOf() });
  const view = ac(srv, factory, true);
  await ekle('Çay');
  await waitFor(() => expect(srv.applied).toHaveLength(1));
  await bosaldi();
  await eksi('Çay');
  await waitFor(() => expect(srv.applied).toHaveLength(2));
  await bosaldi();
  await waitFor(() => expect(adet('Çay')).toBe(0));
  const eski = [...srv.tickets.keys()][0];
  await kes(srv);
  await kesikte();
  srv.close(eski);
  srv.applied.length = 0;
  await baglan(srv);
  await userEvent.click(await screen.findByRole('button', { name: 'Çakışmayı aç' }, { timeout: 5000 }));
  const pencere = await screen.findByRole('dialog', { name: /^Çakışma/ });
  return {
    srv,
    view,
    async aktar() {
      await userEvent.click(within(pencere).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).toBeNull());
    },
  };
}
/** Çay basılır, sonra iki tost ayrı fişle basılır. */
const ikiGonderim = async () => {
  await ekle('Çay');
  await bas();
  await ekle('Tost');
  await ekle('Tost');
  await bas();
  expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Tost: 2 }]);
};
/** Düğme açıksa basılır; basılacak yeni ürün yoksa kasadan fiş çıkmamalıdır. */
async function yenidenGonder() {
  const dugme = screen.queryByRole('button', { name: /^Mutfağa gönder/ }) as HTMLButtonElement | null;
  if (dugme && !dugme.disabled) await userEvent.click(dugme);
  await dur();
}
async function cikarilamaz(ad: string, n: number) {
  await sil(ad);
  expect(await screen.findByText(RET)).toBeInTheDocument();
  await dur(100);
  expect(adet(ad)).toBe(n);
}
/** Yeni adisyon sunucuda: ürünler tam, gönderimler aynı grup, sıra ve basım işaretiyle; kasa yeniden basmadı. */
async function yeniAdisyonda(srv: KorumaSunucusu, adetler: Record<string, number>, gruplar: Record<string, number>[]) {
  await bosaldi();
  expect(srv.tickets.size).toBe(2);
  const t = [...srv.tickets.values()][1];
  expect(Object.fromEntries(t.lines.map((l) => [l.name, l.quantity]))).toEqual(adetler);
  expect(sunucuGonderimleri(srv, t.id)).toEqual({
    gonderimler: gruplar.map((urunler) => ({ urunler, basilan: Object.values(urunler).reduce((a, b) => a + b, 0) })),
    gonderilmemis: {},
  });
  expect(fisler(kasa)).toEqual(gruplar);
}

describe('çakışmada yeni adisyona aktarma', () => {
  it('hiç basılmamış ürünler aktarılınca serbest kalır ve bir kez basılır', async () => {
    const { srv, aktar } = await cakisma(async () => {
      await ekle('Çay');
      await ekle('Tost');
      await ekle('Tost');
    });
    await kes(srv);
    await aktar();
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([1, 2]));
    await sil('Çay');
    await waitFor(() => expect(adet('Çay')).toBe(0));
    expect(screen.queryByText(RET)).toBeNull();
    await bas();
    await baglan(srv);
    await yeniAdisyonda(srv, { Tost: 2 }, [{ Tost: 2 }]);
  });

  it('iki ayrı gönderim sunucuya aynı grup, sıra ve basım işaretiyle ulaşır', async () => {
    const { srv, aktar } = await cakisma(ikiGonderim);
    await aktar();
    await yeniAdisyonda(srv, { Çay: 1, Tost: 2 }, [{ Çay: 1 }, { Tost: 2 }]);
  });

  it('gönderimler arasında artırılan adet de kendi grubunda kalır', async () => {
    const { srv, aktar } = await cakisma(async () => {
      await ekle('Çay');
      await bas();
      await arti('Çay');
      await waitFor(() => expect(adet('Çay')).toBe(2));
      await bas();
    });
    await aktar();
    await yeniAdisyonda(srv, { Çay: 2 }, [{ Çay: 1 }, { Çay: 1 }]);
  });

  it('kesinti sürerken basılmış ürünler yeni adisyondan çıkarılamaz ve yeniden basılmaz', async () => {
    const { srv, aktar } = await cakisma(ikiGonderim);
    await kes(srv);
    await aktar();
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([1, 2]));
    await yenidenGonder();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Tost: 2 }]);
    await cikarilamaz('Çay', 1);
    await eksi('Tost');
    expect(await screen.findByText(RET)).toBeInTheDocument();
    expect(adet('Tost')).toBe(2);
    await baglan(srv);
    await yeniAdisyonda(srv, { Çay: 1, Tost: 2 }, [{ Çay: 1 }, { Tost: 2 }]);
  });

  it('sayfa yenilense de basılmış ürün korunur, sonradan eklenen ürün tek başına basılır', async () => {
    const { srv, view, aktar } = await cakisma(ikiGonderim);
    await kes(srv);
    await aktar();
    await ekle('Çay');
    view.unmount();
    ac(srv, factory, true);
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([2, 2]));
    await bas();
    expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Tost: 2 }, { Çay: 1 }]);
    await cikarilamaz('Tost', 2);
    await baglan(srv);
    await yeniAdisyonda(srv, { Çay: 2, Tost: 2 }, [{ Çay: 1 }, { Tost: 2 }, { Çay: 1 }]);
  });

  it('bir kısmı basılmış adisyonda yalnız basılmamış ürün çıkar', async () => {
    const { srv, aktar } = await cakisma(async () => {
      await ekle('Çay');
      await bas();
      await ekle('Tost');
    });
    await kes(srv);
    await aktar();
    await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([1, 1]));
    await sil('Tost');
    await waitFor(() => expect(adet('Tost')).toBe(0));
    expect(screen.queryByText(RET)).toBeNull();
    await cikarilamaz('Çay', 1);
    await baglan(srv);
    await yeniAdisyonda(srv, { Çay: 1 }, [{ Çay: 1 }]);
  });
});

it('basılı üründe ikinci ret önceki uyarının süresi dolunca kaybolmaz', async () => {
  const { srv, aktar } = await cakisma(ikiGonderim);
  await kes(srv);
  await aktar();
  await waitFor(() => expect([adet('Çay'), adet('Tost')]).toEqual([1, 2]));
  await cikarilamaz('Çay', 1);
  await dur(2450);
  await eksi('Tost');
  expect(await screen.findByText(RET)).toBeVisible();
  await dur(2100);
  expect(screen.getByText(RET)).toBeVisible();
  expect([adet('Çay'), adet('Tost')]).toEqual([1, 2]);
  expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Tost: 2 }]);
});

it('aynı basılı ürünün azaltılması iki kez reddedildiğinde ikinci uyarı yeniden açılır', async () => {
  const { srv, aktar } = await cakisma(ikiGonderim);
  await kes(srv);
  await aktar();
  await waitFor(() => expect(adet('Tost')).toBe(2));
  await eksi('Tost');
  const first = await screen.findByText(RET);
  await eksi('Tost');
  await waitFor(() => expect(first).not.toBeInTheDocument());
  expect(screen.getByText(RET)).toBeVisible();
  expect(adet('Tost')).toBe(2);
  expect(fisler(kasa)).toEqual([{ Çay: 1 }, { Tost: 2 }]);
});
