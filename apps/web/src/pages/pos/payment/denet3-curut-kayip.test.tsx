import { fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { cihazBasinaMenu, menuKutulariniBosalt } from '../cihazMenusu';
import { ITEM_TOST, type Json } from '../offlineTestKit';
import { bekle, bekleyeniAc, nakitPenceresi, type Kasa, type Sahne, sahne, uyarilar } from '../twoTillTestKit';
import { createPosDb } from '../offline/idb';
vi.mock('../../../lib/posTerminal', async (asil) => cihazBasinaMenu(await asil<Record<string, unknown>>()));
vi.setConfig({ testTimeout: 180_000 });
let s: Sahne;
afterEach(() => { vi.restoreAllMocks(); s?.bitir(); menuKutulariniBosalt(); });
const meta = async (k: Kasa) => { const db = createPosDb(k.depo); try { return { lost: (await db.get<Json[]>('meta', 'lostOps'))?.length ?? 0, inceleme: (await db.get<Json[]>('meta', 'paymentPrintReview:' + k.id))?.length ?? 0, oturum: sessionStorage.getItem('ik.pos.confirm.' + k.id) }; } finally { db.close(); } };
const kisa = (k: Kasa) => uyarilar(k).map(x => String(x).slice(0, 70));
// PAY anında internet tümden kesilir, 5 sn sonra döner (kontrol: istek sunucuda işlendi, yalnız yanıt kayıp).
it.each([false, true])('tek kasa kart; sunucuda işlendi=%s', async (islendi) => {
  s = await sahne();
  const k = s.ana;
  const id = crypto.randomUUID();
  await s.srv.fetchImpl('/api/pos/tickets', { method: 'POST', body: JSON.stringify({ id, clientOpId: crypto.randomUUID() }) });
  s.srv.otherDevice(id, { type: 'ADD_ITEM', menuItemId: ITEM_TOST, quantity: 1 });
  await bekleyeniAc(k, '₺60,00');
  const asil = s.srv.fetchImpl;
  let n = 0; const pays: string[] = [];
  
  s.srv.fetchImpl = async (url, init) => {
    if (String(init?.body).includes('"PAY"')) { pays.push(JSON.parse(String(init!.body)).clientOpId); if (n++ === 0) { if (islendi) await asil(url, init); s.srv.net.down = true; throw new TypeError('Failed to fetch'); } }
    return asil(url, init);
  };
  const ode = async (kasa: Kasa) => {
    const b = kasa.q.queryByRole('button', { name: 'Kredi kartı ile öde' });
    if (!b || b.hasAttribute('disabled')) return 'kapalı';
    fireEvent.click(b); await bekle(1500);
    const d = kasa.q.queryByRole('dialog', { name: 'Kredi kartı ile ödeme' });
    const o = d && within(d).queryByRole('button', { name: /Cihazda onaylandı/ });
    if (o) fireEvent.click(o); await bekle(4000); return !!o;
  };
  const p = await nakitPenceresi(k, 'Kredi kartı');
  fireEvent.click(within(p).getByRole('button', { name: /Cihazda onaylandı/ }));
  await bekle(5000);
  const yaz = async (ad: string, kasa: Kasa) => console.log('DENET', islendi, ad, JSON.stringify({ pay: pays.length, sunucu: s.srv.tickets.get(id)!.payments.map(x => x.amount), uyari: kisa(kasa), kontrol: kasa.q.queryAllByRole('button', { name: 'Kontrol et' }).length, ...(await meta(kasa)) }));
  await yaz('1 hemen', k);
  s.srv.net.down = false;
  s.ileri(600_000); await bekle(35_000);
  await yaz('2 on dk sonra', k);
  if (!islendi) { console.log('DENET dene', await ode(k)); await yaz('3 yeniden kart', k); }
  k.kapat();
  const y = s.yenidenAc(k);
  await y.q.findByRole('button', { name: /^Tost, ₺/ }, { timeout: 30_000 });
  await bekle(5000);
  await yaz('4 yeniden açıldı', y);
  if (islendi) return;
  await bekleyeniAc(y, '₺60,00').catch(e => console.log('DENET açılamadı', String(e).slice(0, 100)));
  console.log('DENET dene', await ode(y)); await yaz('5 açılıştan sonra kart', y);
  s.ileri(600_000); await bekle(3000);
  console.log('DENET dene', await ode(y)); await yaz('6 on dk sonra yine', y);
  expect((await meta(y)).inceleme).toBe(0);
});
