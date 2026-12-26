/**
 * İkinci kasanın kesintide eklediği ürünü başka kasa kısmi ödeme alırken mutfağa bastı. İkinci kasa bunu ana
 * kasanın yayınından görür: aynı ürünü yeniden basmaz, sonra eklenen ürün ayrı satırda bekler.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, gonder, istek, kes, type Sahne, sahne, UCUNCU, YAZICI } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());
const kalemler = (): string[] => [...s.ikinci!.q.getByRole('list', { name: 'Kalemler' }).querySelectorAll('[aria-label]')].map((e: Element) => e.getAttribute('aria-label') ?? '').filter((t) => /^Tost, \d+ adet/.test(t));

it('başka kasanın bastığı ürün ikinci kasada kayda geçmiş görünür; sonraki ekleme ona katılmaz', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  expect((await gonder(s, istek(id, UCUNCU, { tutar: 2000, kalan: 6000, ek: { localPrinted: ['DRAWER', `${YAZICI}:KITCHEN:1000`] } }))).body).toMatchObject({ result: 'accepted' });
  await waitFor(() => expect(kalemler()).toEqual([expect.stringMatching(/^Tost, 1 adet.*kayda geçti/)]), UZUN);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: /^Tost, ₺/ }));
  // Kayda geçen ve yeni ürün ayrı sekmelerde durur.
  fireEvent.click(await s.ikinci!.q.findByRole('tab', { name: /^Tümü/ }, UZUN));
  await waitFor(() => expect(kalemler()).toHaveLength(2), UZUN);
  expect(kalemler().map((t) => /^Tost, 1 adet/.test(t) && /kayda geçti/.test(t)).sort()).toEqual([false, true]);
});

it('mutfak fişi basılmamış ödeme ürünü kayda geçmiş göstermez', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Tost'], '₺60,00');
  expect((await gonder(s, istek(id, UCUNCU, { tutar: 2000, kalan: 6000 }))).body).toMatchObject({ result: 'accepted' });
  await waitFor(() => expect(s.kabuk.yayin(id)?.paid).toBe(2000), UZUN);
  fireEvent.click(s.ikinci!.q.getByRole('button', { name: /^Tost, ₺/ }));
  await waitFor(() => expect(kalemler()).toEqual([expect.stringMatching(/^Tost, 2 adet/)]), UZUN);
  expect(kalemler()[0]).not.toMatch(/kayda geçti/);
});

it('ana kasanın mutfağa göndermediği ürün ikinci kasanın ödeme fişinde eksik kalmaz', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  await waitFor(() => expect(s.kabuk.yayin(id)?.lines).toEqual([expect.objectContaining({ quantity: 1, sent: false })]), UZUN);
  expect((await gonder(s, istek(id, UCUNCU, { tutar: 2000, kalan: 6000, ek: { localPrinted: ['DRAWER', `${YAZICI}:KITCHEN:1000`] } }))).body).toMatchObject({ result: 'accepted' });
  await waitFor(() => expect(s.kabuk.yayin(id)?.lines).toEqual([expect.objectContaining({ sent: true })]), UZUN);
});
