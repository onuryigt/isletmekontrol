/**
 * Kesintide hesabın tamamını başka kasa aldı, ana kasanın ekranında aynı adisyon açık: adisyon ana kasada da
 * kapanmalı. Açık kalırsa kasiyer kapanmış hesaba ürün ekler, mutfağa bastırır ve yeniden para alır.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, ayir, fazlaUyarisi, IKINCI, kes, kesinKayit, type Kasa, odemeler, ozet, type Sahne, sahne, UCUNCU } from '../twoTillTestKit';
import { createPosDb } from '../offline/idb';
import type { OutboxEntry } from '../offline/outbox';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };
const kuyrukTurleri = async (kasa: Kasa, id: string) => {
  const db = createPosDb(kasa.depo);
  try { return (await db.getAll<OutboxEntry>('outbox')).filter((e) => e.ticketId === id).map((e) => e.cmd?.type ?? e.kind); } finally { db.close(); }
};
let s: Sahne;
afterEach(() => s?.bitir());

it('başka kasa hesabın tamamını alınca ana kasadaki açık ekran o adisyona ürün eklemez', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  expect(await ayir(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(await kesinKayit(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
  await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺0,00'), UZUN);
  const once = await kuyrukTurleri(s.ana, id);
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(s.ana.q.getByText('Bu adisyonun ödemesi alındı ve kapandı. Yeni satış açın.')).toBeInTheDocument(), UZUN);
  expect(await kuyrukTurleri(s.ana, id)).toEqual(once);
  expect(s.ana.q.queryByText(/adisyon açık kaldı/)).not.toBeInTheDocument();
  expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000]]);
});

it.each([['TRY', '₺'], ['EUR', '€']] as const)('kapanan hesaba gelen fazla nakit ana kasada ve kuyrukta doğru birimde kalır (%s)', async (currency, symbol) => {
  s = await sahne({ currency });
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], symbol + '60,00');
  expect(await kesinKayit(s, id, IKINCI, 6000, 6000)).toMatchObject({ result: 'accepted' });
  expect(await ayir(s, id, UCUNCU, 2500, 6000)).toMatchObject({ result: 'rejected' });
  expect(await kesinKayit(s, id, UCUNCU, 2500, 6000)).toMatchObject({ result: 'accepted' });
  expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 6000], [UCUNCU, 2500]]);
  const db = createPosDb(s.ana.depo);
  try {
    const rows = (await db.getAll<OutboxEntry>('outbox')).filter(e => e.ticketId === id && e.cmd?.type === 'PAY');
    expect(rows.map(e => e.paymentCurrency)).toEqual([currency, currency]);
  } finally { db.close(); }
  await waitFor(() => expect(fazlaUyarisi(s.ana, symbol + '25,00 fazla tahsilat')).not.toEqual([]), UZUN);
});

it('kısmi ödeme adisyonu kapatmaz: ana kasa ürün eklemeye devam eder', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  expect(await kesinKayit(s, id, IKINCI, 2000, 6000)).toMatchObject({ result: 'accepted' });
  await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺40,00'), UZUN);
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(s.ana.q.getByLabelText('Kalan')).toHaveTextContent('₺55,00'), UZUN);
});
