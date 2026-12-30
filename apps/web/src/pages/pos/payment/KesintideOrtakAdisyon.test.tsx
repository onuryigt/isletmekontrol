/**
 * İnternet varken açılmış adisyon, kesintide iki kasada birden açık. Ana kasanın
 * eklediği ürün ikinci kasanın ekranında ve hesabında da görünür; ikinci kasa
 * güncel tutarı ilk seferde alır.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { bekle, bekleyeniAc, IKINCI, kes, nakitAl, odemeler, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => { s?.bitir(); menuKutulariniBosalt(); });

it('ana kasa çay ekleyince ikinci kasa ₺75,00 görür ve uyarısız alır; ürünler bir kez kaydedilir', async () => {
  s = await sahne({ ikinci: true, ownTicket: true });
  const k = s.ikinci!;
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect([...s.srv.tickets.values()].at(-1)?.total).toBe(6000), UZUN);
  const id = [...s.srv.tickets.keys()].at(-1)!;
  await bekleyeniAc(k, '₺60,00');
  await kes(s);
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ net: 7500 }), UZUN);
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), UZUN);
  await nakitAl(k);
  await waitFor(async () => expect(ozet(await odemeler(k, id))).toEqual([[IKINCI, 7500]]), UZUN);
  expect(uyarilar(k).filter(x => /değiş/.test(x))).toEqual([]);
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ total: 7500, paidTotal: 7500 }), UZUN);
  await bekle(1_000);
  expect(s.srv.tickets.get(id)?.lines.map(l => [l.name, l.quantity])).toEqual([['Tost', 1], ['Çay', 1]]);
});

it('ana kasanın interneti önce dönerse eklediği ürün, hâlâ bağlantısız ikinci kasada kaybolmaz', async () => {
  s = await sahne({ ikinci: true, ownTicket: true });
  const k = s.ikinci!;
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect([...s.srv.tickets.values()].at(-1)?.total).toBe(6000), UZUN);
  const id = [...s.srv.tickets.keys()].at(-1)!;
  await bekleyeniAc(k, '₺60,00');
  await kes(s);
  fireEvent.click(s.ana.q.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00'), UZUN);
  k.ag.kopuk = true;
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ total: 7500 }), UZUN);
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ serverVersion: s.srv.tickets.get(id)!.version }), UZUN);
  await bekle(3_000);
  expect(k.q.getByLabelText('Toplam')).toHaveTextContent('₺75,00');
});
