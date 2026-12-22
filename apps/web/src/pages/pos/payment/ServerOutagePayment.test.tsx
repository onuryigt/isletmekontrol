/**
 * İnternet varken bulut hata verir, yanıt vermez ya da bir düzelip bir bozulur.
 * İkinci kasa ana kasayı doğrulamadan para almaz ve söyler; tek kasalı işletme satışa devam eder.
 */
import { fireEvent } from '@testing-library/react';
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
    const yazma = init?.method && init.method !== 'GET';
    if (tur === 'gidip gelen' && !yazma && n++ % 2) return iyi(i, init);
    return new Response('<html>hata</html>', { status: tur === 'gidip gelen' ? 502 : tur });
  }) as typeof fetch;
}

describe('bulut geçici hata verirken nakit', () => {
  it.each<number | 'gidip gelen'>([503, 504, 'gidip gelen'])('%s: tek kasa ₺60,00 hesabı bir kez alır', async (tur) => {
    s = await sahne();
    fireEvent.click(s.ana.q.getByRole('button', { name: /^Tost, ₺/ }));
    await bekle(3_000);
    boz(tur);
    await bekle(500);
    await nakitDene(s.ana);
    expect(ozet(await odemeler(s.ana))).toEqual([[ANA, 6000]]);
  });

  it.each([502, 503, 504])('%s: ikinci kasa ana kasa yolu yokken para almaz, fiş basmaz ve kasiyere söyler', async (tur) => {
    s = await sahne({ ikinci: true });
    const k = s.ikinci!;
    fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
    await bekle(3_000);
    boz(tur);
    await bekle(500);
    await nakitDene(k);
    expect(await odemeler(k)).toEqual([]);
    expect(uyarilar(k).join(' ')).toMatch(/para almayın|Yeniden tahsil etmeyin/);
    expect(s.kabuk.isler).toEqual([]);
  });
});
