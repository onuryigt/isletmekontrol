/** Bir sekme bağlanıp ödemeyi buluta gönderir, kuyruk boşalır; hâlâ kopuk olan öbür sekme aynı parayı ikinci kez almamalıdır. */
import { waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, bekle, kes, nakitAl, nakitPenceresi, odemeler, onayla, type Sahne, sahne } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

it('öbür sekmenin gönderdiği ödeme kuyruktan silinse de aynı ₺60,00 ikinci kez alınmaz', async () => {
  s = await sahne();
  await kes(s);
  const id = await adisyon(s.ana, ['Tost'], '₺60,00');
  const b = s.yenidenAc(s.ana);
  await b.q.findByRole('button', { name: /^Tost, ₺/ }, UZUN);
  await waitFor(() => expect(b.q.getByLabelText('Toplam')).toHaveTextContent('₺60,00'), UZUN);
  await nakitAl(s.ana);
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(1), UZUN);
  b.ag.kesik = true;
  s.srv.net.down = false;
  await waitFor(() => expect(s.srv.tickets.get(id)).toMatchObject({ status: 'PAID' }), UZUN);
  await waitFor(async () => expect(await odemeler(s.ana, id)).toHaveLength(0), UZUN);
  await bekle(2_000);
  const fis = s.kabuk.isler.length;
  onayla(await nakitPenceresi(b));
  await bekle(5_000);
  expect({ odeme: (await odemeler(b, id)).map((o) => o.tutar), fis: s.kabuk.isler.length }).toEqual({ odeme: [], fis });
});

