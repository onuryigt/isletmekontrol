/**
 * İnternet varken bulut hata verir, yanıt vermez ya da bir düzelip bir bozulur.
 * İkinci kasa ana kasayı doğrulamadan para almaz ve söyler; tek kasalı işletme satışa devam eder.
 */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ANA, bekle, type Kasa, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

async function nakitDene(k: Kasa) {
  for (let i = 0; i < 40; i++) {
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) fireEvent.click(b);
    await bekle(300);
    const p = k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' });
    if (!p) continue;
    onayla(p);
    await bekle(12_000);
    return;
  }
}
function boz(tur: number | 'gidip gelen') {
  const iyi = s.srv.fetchImpl;
  let n = 0;
  s.srv.fetchImpl = (async (i: RequestInfo | URL, init?: RequestInit) => {
    // Sonucu sorulan ödeme de yanıtsız kalır; "işlem yok" yanıtı ödemeyi bilerek durdurur.
    const bozuk = (init?.method && init.method !== 'GET') || /\/pos\/ops\//.test(String(i));
    if (tur === 'gidip gelen' && !bozuk && n++ % 2) return iyi(i, init);
    return new Response('<html>hata</html>', { status: tur === 'gidip gelen' ? 502 : tur });
  }) as typeof fetch;
  return () => { s.srv.fetchImpl = iyi; };
}

describe('bulut geçici hata verirken nakit', () => {
  it.each<number | 'gidip gelen'>([503, 504, 'gidip gelen'])('%s: tek kasa ₺60,00 hesabı bir kez alır, bulut düzelince aynı tutar bir kez işlenir', async (tur) => {
    s = await sahne();
    fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
    const hesap = () => [...s.srv.tickets.values()].find((t) => t.total === 6000 && t.lines.length === 1);
    await waitFor(() => expect(hesap()).toBeTruthy(), { timeout: 30_000 });
    const id = hesap()!.id;
    await bekle(3_000);
    const duzelt = boz(tur);
    await bekle(500);
    await nakitDene(s.ana);
    expect(ozet(await odemeler(s.ana))).toEqual([[ANA, 6000]]);
    duzelt();
    await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID', paidTotal: 6000 }), { timeout: 60_000 });
    await waitFor(async () => expect(await odemeler(s.ana)).toEqual([]), { timeout: 30_000 });
    expect(s.srv.paymentsByOp.size).toBe(1);
  });

  it.each([502, 503, 504])('%s: ikinci kasa ana kasa yolu yokken para almaz, fiş basmaz ve kasiyere söyler', async (tur) => {
    s = await sahne({ ikinci: true });
    const k = s.ikinci!;
    fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
    await waitFor(() => expect([...s.srv.tickets.values()].some((t) => t.total === 6000 && t.lines.length === 1)).toBe(true), { timeout: 30_000 });
    await bekle(3_000);
    boz(tur);
    await bekle(500);
    await nakitDene(k);
    expect(await odemeler(k)).toEqual([]);
    expect(uyarilar(k).join(' ')).toMatch(/para almayın|Yeniden tahsil etmeyin/);
    expect(s.kabuk.isler).toEqual([]);
  });
});
