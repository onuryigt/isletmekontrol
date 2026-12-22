/**
 * Kesintide açık kalan adisyon başka cihazda kapanınca ürünler yeni adisyona aktarılır.
 * Aktarma gönderim gruplarını, sıralarını ve basım işaretlerini korur: mutfağa ikinci fiş
 * çıkmaz, basılmış ürün yeni adisyonda da izinsiz çıkarılamaz (docs/sozlesme/kesinti-islemleri.md, kural 11).
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ac, adet, baglan, ekle, eksi, fisler, kasaUygulamasi, kes, korumaSunucusu, type KorumaSunucusu, kuyruk, mutfaga, opsOf, RET, sil, sunucuGonderimleri } from './kesintiKorumaKit';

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
  ac(srv, factory, true);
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
    async aktar() {
      await userEvent.click(within(pencere).getByRole('button', { name: /^Kuyruktaki ürünleri yeni adisyona aktar/ }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Çakışma/ })).toBeNull());
    },
  };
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
});
