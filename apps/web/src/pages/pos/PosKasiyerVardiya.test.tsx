/**
 * Kesintide kasiyer değişir. İşlem yetkisi kişinindir (sözleşme, kural 3), fiyat
 * kuralları ve servis bedeli ise şubenindir: kasa kuralı bu gün başka kasiyerle
 * okuduysa yeni gelen kasiyerin satışı da aynı kuralla sürer.
 */
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ac, gir, kes, kilitle, korumaSunucusu, type KorumaSunucusu, opsOf, pinKaydi } from './kesintiKorumaKit';
import { autoPromo, autoPromotions } from './offline/hub/fiyatOrnekleri';
import { createPosDb } from './offline/idb';

vi.setConfig({ testTimeout: 120_000 });
const UZUN = { timeout: 20_000 };
const SAAT = 3600_000;

let factory: IDBFactory;
beforeEach(() => { factory = new IDBFactory(); });
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

/** 75,00 ve üstünde %10. */
const kural = () => opsOf({ autoPromotions: autoPromotions(autoPromo({ name: 'Sepet', scope: 'TICKET', minSubtotal: 7_500 })) });

async function ayarKaydi(kisi: string) {
  const db = createPosDb(factory);
  for (const key of await anahtarlar()) {
    if (!key.includes('ops') || !key.includes(kisi)) continue;
    const v = await db.get<{ savedAt: string; value: unknown }>('snapshots', key);
    if (v?.value) return { db, key, v };
  }
  return null;
}
function anahtarlar(): Promise<string[]> {
  return new Promise((ok, no) => {
    void factory.databases().then(([d]) => {
      const r = factory.open(d.name!);
      r.onerror = () => no(r.error);
      r.onsuccess = () => {
        const q = r.result.transaction('snapshots').objectStore('snapshots').getAllKeys();
        q.onsuccess = () => { r.result.close(); ok(q.result.map(String)); };
      };
    });
  });
}
async function girVeKilitle(srv: KorumaSunucusu, ad: 'Ayşe Yılmaz' | 'Ali Demir', kayit: number) {
  await gir(ad);
  await pinKaydi(factory, kayit);
  await waitFor(async () => expect(await ayarKaydi(ad === 'Ali Demir' ? 'm-ali' : 'm-ayse')).toBeTruthy(), UZUN);
  await kilitle();
  return srv;
}

it.each([
  ['Ali 5 saat önce (sabah vardiyası)', 5, true],
  ['Ali 26 saat önce (dün)', 26, false],
])('%s girmiş, Ayşe kuralları az önce okumuş: kesintide Ali girince satış kampanyalı tutarla sürer', async (_ad, saat, yetkiGecerli) => {
  const srv = korumaSunucusu({ 'm-ayse': kural(), 'm-ali': kural() });
  const ilk = ac(srv, factory);
  await girVeKilitle(srv, 'Ali Demir', 1);
  ilk.unmount();
  const k = (await ayarKaydi('m-ali'))!;
  await k.db.put('snapshots', { ...k.v, savedAt: new Date(Date.now() - saat * SAAT).toISOString() }, k.key);
  ac(srv, factory);
  await girVeKilitle(srv, 'Ayşe Yılmaz', 2);
  await kes(srv);
  await gir('Ali Demir');
  await userEvent.click(screen.getByRole('button', { name: /^Tost, ₺/ }));
  await userEvent.click(screen.getByRole('button', { name: /^Çay, ₺/ }));
  await waitFor(() => expect(screen.getByLabelText('Toplam')).toHaveTextContent(/₺(67,50|75,00)/), UZUN);
  await new Promise((r) => setTimeout(r, 1_500));
  expect(screen.getByLabelText('Toplam')).toHaveTextContent('₺67,50');
  expect(screen.queryByText(/doğrulanamadı/)).toBeNull();
  const nakit = screen.queryByRole('button', { name: 'Nakit ile öde' });
  if (yetkiGecerli) {
    expect(nakit).toBeEnabled();
  } else {
    // Şube fiyatı güncel olsa da bir başkasının tahsilat yetkisi devralınmaz.
    expect(nakit).toBeNull();
    await userEvent.keyboard('{F8}');
    expect(screen.queryByRole('dialog', { name: 'Nakit ile ödeme' })).toBeNull();
  }
});
