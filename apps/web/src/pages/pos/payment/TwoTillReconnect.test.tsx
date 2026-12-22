/**
 * Ödeme sürerken durum değişir: fiş basılırken internet gelir ya da ana kasanın
 * ekranı kilitlenir. Para bir kez ve doğru tutarla buluta gider.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, basariEkrani, bekle, IKINCI, kes, nakitAl, odemeler, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 40_000 };
let s: Sahne;
afterEach(() => s?.bitir());

it.each(['ana', 'ikinci'] as const)('%s kasa fişi basarken internet gelir: ₺75,00 bir kez yazılır, uyarı çıkmaz', async (kim) => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const k = s[kim]!;
  const id = await adisyon(k, ['Tost', 'Çay'], '₺75,00');
  s.kabuk.yazici = 'tut';
  await nakitAl(k);
  await waitFor(() => expect(s.kabuk.tutulan).toHaveLength(1), UZUN);
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'OPEN', total: 7500, payments: [] }), UZUN);
  await bekle(2_000);
  await s.kabuk.birak();
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 7500 }), UZUN);
  await waitFor(() => expect(basariEkrani(k)).toBeInTheDocument(), UZUN);
  await waitFor(async () => expect([...(await odemeler(s.ana)), ...(await odemeler(s.ikinci!))]).toEqual([]), UZUN);
  expect(s.srv.paymentsByOp.size).toBe(1);
  expect(s.kabuk.isler.filter((x) => x.kind === 'RECEIPT')).toHaveLength(1);
  expect([...uyarilar(s.ana), ...uyarilar(s.ikinci!)].filter((t) => /çakışma|belirsiz|fazla/i.test(t))).toEqual([]);
});

it('ana kasanın ekranı kilitliyken ikinci kasa ürün ekler ve öder: aynı tutar ana kasada ve bulutta bir kez', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const k = s.ikinci!;
  const id = await adisyon(k, ['Tost', 'Çay'], '₺75,00');
  fireEvent.click(s.ana.q.getByRole('button', { name: 'Ekranı kilitle' }));
  await waitFor(() => expect(s.ana.q.queryByRole('button', { name: /^Tost, ₺/ })).not.toBeInTheDocument(), UZUN);
  fireEvent.click(await k.q.findByRole('button', { name: /^Çay, ₺/ }, UZUN));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺90,00'), UZUN);
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ net: 9000, remaining: 9000 }), UZUN);
  await nakitAl(k);
  await waitFor(async () => expect(ozet(await odemeler(s.ana, id))).toEqual([[IKINCI, 9000]]), UZUN);
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 9000 }), UZUN);
  expect(s.srv.paymentsByOp.size).toBe(1);
});
