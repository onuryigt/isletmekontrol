/** İnternet varken bulut 502 verir, iki kasa yerel ağda birbirine ulaşır. */
import { fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { bekle, IKINCI, odemeler, onayla, ozet, type Sahne, sahne, uyarilar } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => s?.bitir());

it('ana kasaya ulaşan ikinci kasa 502 sırasında kendi hesabını ana kasaya doğrulatıp alır', async () => {
  s = await sahne({ ikinci: true });
  await bekle(3_000);
  s.srv.fetchImpl = (async () => new Response('<html>Bad Gateway</html>', { status: 502 })) as typeof fetch;
  const k = s.ikinci!;
  fireEvent.click(k.q.getByRole('button', { name: /^Tost, ₺/ }));
  await bekle(4_000);
  for (let i = 0; i < 40 && !k.q.queryByRole('dialog', { name: 'Nakit ile ödeme' }); i++) {
    const b = k.q.queryByRole('button', { name: 'Nakit ile öde' }) as HTMLButtonElement | null;
    if (b && !b.disabled) fireEvent.click(b);
    await bekle(300);
  }
  onayla(k.q.getByRole('dialog', { name: 'Nakit ile ödeme' }));
  await bekle(12_000);
  expect({ odeme: ozet(await odemeler(k)), uyari: uyarilar(k).filter((x) => /para almayın/.test(x)) }).toEqual({ odeme: [[IKINCI, 6000]], uyari: [] });
});

