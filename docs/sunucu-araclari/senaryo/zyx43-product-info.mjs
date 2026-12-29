/** Satış ekranında alerjen ve kalori: alanı göndermeyen sunucu, gönderen sunucu, kesinti, barkod, gizli kategori, sepete dokunmama. */
import { sql } from '../lib/db.mjs';
import { addItem, enterPin, goQuickSale, pair, sleep, waitOfflineReady } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx43', title: 'Kasada alerjen ve kalori', timeoutMs: 260_000, async run(t) {
  const s = await seed(); const api = t.api ?? s.owner; const id = (n) => s.items[n].id ?? s.items[n];
  const o = (await import('../lib/http.mjs')).ownerApi(s.owner);
  await o.patch(`/pos/menu/items/${id('Çay')}`, { allergens: [], barcode: '23987' }).catch((e) => t.log('çay ' + e.message.slice(0, 200)));
  await o.patch(`/pos/menu/items/${id('Tost')}`, { allergens: ['GLUTEN', 'MILK'], calories: 320, barcode: '123987' }).catch((e) => t.log('tost ' + e.message.slice(0, 200)));
  await o.patch(`/pos/menu/items/${id('Su')}`, { calories: 0 }).catch((e) => t.log('su ' + e.message.slice(0, 200)));
  const { page: p, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); p.setDefaultTimeout(9000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  let ver = false; const besin = { [id('Çay')]: { allergens: [], calories: null }, [id('Tost')]: { allergens: ['GLUTEN', 'MILK'], calories: 320 }, [id('Su')]: { allergens: [], calories: 0 }, [id('Kahve')]: { allergens: ['EGGS'], calories: 40 }, [id('Simit')]: { allergens: ['SESAME'], calories: 280 } };
  await context.route(/\/pos\/menu\/terminal/, async (r) => { const y = await r.fetch(); if (y.status() !== 200) return r.fulfill({ response: y }); const j = await y.json(); const ilk = (j.items ?? j.menu?.items ?? [])[0] ?? {}; t.log(`paket: alan var mı ${'allergens' in ilk}/${'calories' in ilk}, eklenen ${ver}`); if (ver) for (const i of j.items ?? []) Object.assign(i, besin[i.id] ?? {}); return r.fulfill({ response: y, json: j }); });
  await p.goto('/kasa'); await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, s.staff.waiter.name, s.staff.waiter.pin); await goQuickSale(p).catch(() => {}); await sleep(800);
  const sepet = () => p.evaluate(() => [...document.querySelectorAll('ul[aria-label="Kalemler"] > li')].map((l) => l.innerText.replace(/\s+/g, ' ').slice(0, 40)));
  const d = () => p.getByRole('dialog').filter({ hasText: 'Alerjen ve kalori' });
  const oku = async () => p.evaluate(() => [...document.querySelectorAll('[role=dialog] article')].map((l) => l.innerText.replace(/\s+/g, ' ')));
  const ac = async () => { if (!(await d().isVisible().catch(() => false))) { await p.getByRole('button', { name: 'Alerjen ve kalori' }).first().dblclick(); await d().waitFor(); await sleep(400); } };
  const kapat = async () => { await p.keyboard.press('Escape'); await sleep(500); };
  await addItem(p, 'Çay'); await sleep(900); await ac(); t.log('alansız ' + JSON.stringify(await oku())); await p.screenshot({ path: `${process.env.OUT}-zyx43-a.png` });
  const ara = d().getByRole('textbox', { name: 'Ürün ara' }); await ara.fill('23987'); await sleep(400); t.log('tam barkod ' + JSON.stringify(await oku())); await ara.fill('2398'); await sleep(400); t.log('kısmi barkod ' + JSON.stringify(await oku())); await ara.press('Enter'); await sleep(500); t.log('enter sonrası açık mı ' + (await d().isVisible()) + ' sepet ' + JSON.stringify(await sepet())); await kapat();
  ver = true; await p.reload(); await sleep(4000); await enterPin(p, s.staff.waiter.name, s.staff.waiter.pin).catch(() => {}); await goQuickSale(p).catch(() => {}); await sleep(1500); await ac(); t.log('alanlı ' + JSON.stringify(await oku())); await p.screenshot({ path: `${process.env.OUT}-zyx43-b.png` }); await kapat();
  await waitOfflineReady(p, { requireIdb: false }); await context.setOffline(true); await sleep(2500); await ac(); t.log('kesintide ' + JSON.stringify(await oku()) + ' uyarı ' + JSON.stringify(await d().getByRole('status').allInnerTexts())); await p.screenshot({ path: `${process.env.OUT}-zyx43-c.png` });
  await context.setOffline(false); await sleep(6000); t.log('bağlanınca ' + JSON.stringify(await d().getByRole('status').allInnerTexts().catch(() => []))); await kapat(); await addItem(p, 'Tost'); await sleep(1200); t.log('sepet ' + JSON.stringify(await sepet())); t.log('adisyon ' + JSON.stringify(await sql('SELECT number,total FROM pos_tickets WHERE business_id=$1', [s.owner.businessId])));
} };
