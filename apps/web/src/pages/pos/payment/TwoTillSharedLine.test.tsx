/** İkinci kasanın açtığı kalemi ana kasa artırır. */
import { fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { adisyon, bekle, bekleyeniAc, kes, type Sahne, sahne } from '../twoTillTestKit';

vi.setConfig({ testTimeout: 180_000 });
const UZUN = { timeout: 30_000 };
let s: Sahne;
afterEach(() => s?.bitir());

it('ana kasa iki çay daha ekleyince ikinci kasa da ₺45,00 gösterir', async () => {
  s = await sahne({ ikinci: true });
  await kes(s);
  const id = await adisyon(s.ikinci!, ['Çay'], '₺15,00');
  await bekleyeniAc(s.ana, '₺15,00');
  for (const t of ['₺30,00', '₺45,00']) {
    fireEvent.click(await s.ana.q.findByRole('button', { name: /^Çay, ₺/ }, UZUN));
    await waitFor(() => expect(s.ana.q.getByLabelText('Toplam')).toHaveTextContent(t), UZUN);
  }
  await waitFor(() => expect(s.kabuk.yayin(id)).toMatchObject({ net: 4500 }), UZUN);
  await bekle(4_000);
  expect(s.ikinci!.q.getByLabelText('Toplam').textContent).toContain('₺45,00');
});

