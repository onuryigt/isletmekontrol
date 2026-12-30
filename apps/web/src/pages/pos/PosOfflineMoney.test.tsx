/**
 * Kesintide indirim, ikram, iptal ve zayi (docs/sozlesme/kesintide-indirim-ve-iptal.md):
 * tek kasada kuyruğa ekrandaki tutarla yazılır, hesap hemen değişir, bağlantı gelince bir kez gider.
 */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { TerminalOps } from '../../lib/posTicketOps';
import { ac, adet, baglan, ekle, gir, kes, korumaSunucusu, kasaUygulamasi, kuyruk, mutfaga, opsOf } from './kesintiKorumaKit';
import { openLineTools } from './ticketPanelTestTools';

let factory: IDBFactory;
let kasa: ReturnType<typeof kasaUygulamasi>;
beforeEach(() => { factory = new IDBFactory(); kasa = kasaUygulamasi(); });
afterEach(() => {
  cleanup();
  kasa.kapat();
  sessionStorage.clear();
  localStorage.clear();
});

const acikAyar = (o: Parameters<typeof opsOf>[0] = {}) => opsOf({
  offlineOps: { moveTable: false, soleTerminal: false, allowed: true }, usage: { day: '2020-01-01', treatAmount: 0, voidCount: 0, voidAmount: 0 },
  autoPromotions: { timezone: 'Europe/Istanbul', items: [] }, ...o,
} as Partial<TerminalOps>);
const toplam = () => screen.getByLabelText('Toplam').textContent;

async function basla(ops = acikAyar(), urunler = ['Çay', 'Tost']) {
  const srv = korumaSunucusu({ 'm-ali': ops });
  ac(srv, factory);
  await gir('Ali Demir');
  for (const u of urunler) await ekle(u);
  await waitFor(async () => expect(await kuyruk(factory)).toEqual([]));
  return srv;
}
async function kalemMenusu(ad: string) {
  await openLineTools(ad);
  await userEvent.click(await screen.findByRole('button', { name: `${ad} işlemleri` }));
}
async function adisyonMenusu() {
  await userEvent.click(await screen.findByRole('button', { name: 'Diğer işlemler' }));
  await userEvent.click(within(await screen.findByRole('menu')).getByText('Adisyon işlemleri'));
}
const oge = (re: RegExp) => screen.findByRole('menuitem', { name: re });

describe('kesintide indirim, ikram, iptal ve zayi', () => {
  it('ikram kuyruğa ekrandaki tutarla yazılır, toplam düşer, bağlantı gelince bir kez gönderilir', async () => {
    const srv = await basla();
    await kes(srv);
    expect(toplam()).toContain('₺75,00');
    await kalemMenusu('Tost');
    expect(screen.getByText(/İkram, iptal, zayi ve indirim kullanılabilir/)).toBeInTheDocument();
    expect(await oge(/^Fiyat değiştir/)).toBeDisabled();
    await userEvent.click(await oge(/^İkram/));
    await userEvent.click(await screen.findByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(screen.getByRole('button', { name: /^İkram et/ }));
    await waitFor(() => expect(toplam()).toContain('₺15,00'));
    expect(await screen.findByText(/Tost ikram edildi\..*Öbür kasalarda görünmez, hesabı bu kasadan alın\./)).toBeInTheDocument();
    const [kayit] = await kuyruk(factory);
    expect(kayit).toMatchObject({ offline: true, paymentCurrency: 'TRY', membershipId: 'm-ali', cmd: { type: 'TREAT', quantity: 1, offlineAmount: 6_000, reason: 'Sadık müşteri' } });
    const once = srv.applied.length;
    await baglan(srv);
    await waitFor(async () => expect(await kuyruk(factory)).toEqual([]), { timeout: 5000 });
    expect(srv.applied.slice(once)).toHaveLength(1);
    expect(srv.applied.at(-1)).toMatchObject({ clientOpId: kayit.opId, type: 'TREAT', offline: true, offlineAmount: 6_000, quantity: 1 });
  });

  it('adisyon indirimi: tutar doğru yazılır, ödeme indirimli tutarı ister', async () => {
    const srv = await basla();
    await kes(srv);
    await adisyonMenusu();
    expect(await oge(/^Adisyon notu/)).toBeDisabled();
    await userEvent.click(await oge(/^Adisyon indirimi/));
    const pencere = await screen.findByRole('dialog', { name: /indirim/ });
    await userEvent.type(within(pencere).getByRole('textbox', { name: /Yüzde/ }), '10');
    await userEvent.click(within(pencere).getByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(within(pencere).getByRole('button', { name: /^İndirim uygula/ }));
    await waitFor(() => expect(toplam()).toContain('₺67,50'));
    expect((await kuyruk(factory))[0].cmd).toMatchObject({ type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000, offlineAmount: 750 });
    // İkinci indirim ve kaldırma internet ister.
    await adisyonMenusu();
    expect(await oge(/^Adisyon indirimini değiştir/)).toBeDisabled();
    expect(await oge(/^Adisyon indirimini kaldır/)).toBeDisabled();
  });

  it('iptalde mutfağa haber verilmesi söylenir; kalem listeden çıkar', async () => {
    const srv = await basla(acikAyar(), ['Çay']);
    await kes(srv);
    await ekle('Tost');
    await mutfaga();
    await waitFor(async () => expect((await kuyruk(factory)).map(e => e.cmd?.type)).toEqual(['ADD_ITEM', 'SEND']));
    await kalemMenusu('Tost');
    await userEvent.click(await oge(/^İptal/));
    await userEvent.click(await screen.findByRole('radio', { name: 'Müşteri vazgeçti' }));
    await userEvent.click(screen.getByRole('button', { name: /^İptal et/ }));
    await waitFor(() => expect(adet('Tost')).toBe(0));
    expect(toplam()).toContain('₺15,00');
    expect(await screen.findByText(/Mutfağa sözlü haber verin\./)).toBeInTheDocument();
    expect((await kuyruk(factory)).at(-1)?.cmd).toMatchObject({ type: 'VOID_LINE', quantity: 1, offlineAmount: 6_000 });
  });

  it('onay isteyen işlem kuyruğa yazılmaz, nedeni pencerede kalır', async () => {
    const srv = await basla(acikAyar({ rules: [{ action: 'TREAT', threshold: 5_000 }] }));
    await kes(srv);
    await kalemMenusu('Tost');
    await userEvent.click(await oge(/^İkram/));
    await userEvent.click(await screen.findByRole('radio', { name: 'Sadık müşteri' }));
    await userEvent.click(screen.getByRole('button', { name: /^İkram et/ }));
    expect(await screen.findByText(/Kesintide yönetici onayı alınamaz\./)).toBeInTheDocument();
    expect(await kuyruk(factory)).toEqual([]);
    expect(toplam()).toContain('₺75,00');
  });

  it('ayar kapalıyken eskisi gibi kapalı kalır', async () => {
    const srv = await basla(acikAyar({ offlineOps: { moveTable: false, soleTerminal: true } }));
    await kes(srv);
    await kalemMenusu('Tost');
    expect(await oge(/^İkram/)).toBeDisabled();
    expect(await oge(/^İndirim/)).toBeDisabled();
  });
});
