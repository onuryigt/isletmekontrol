/** Bir işletme lira ve dolarla satınca satış özeti birimleri toplamaz; ekrandaki rakamlar veritabanıyla tutar. */
import { sql } from '../lib/db.mjs';
import { call, ownerApi, terminalApi } from '../lib/http.mjs';
import { sleep } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zys', title: 'Çok para birimli satış özeti', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const { owner } = s; const api = ownerApi(owner);
  const { page: p } = await t.newDevice('Kasa', {}); const { pair, enterPin, goQuickSale, addItem, noPendingLines, until, sel, visible } = await import('../lib/pos.mjs');
  await pair(p, s.terminals[0].code); await enterPin(p, s.staff.lead.name, s.staff.lead.pin);
  const sat = async (ad) => { await goQuickSale(p); await addItem(p, ad); await until(() => noPendingLines(p), {}); await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(900); const d = p.getByRole('dialog').last(); if (/Açılış tutarı/.test(await d.innerText())) { await d.getByRole('textbox', { name: /Açılış tutarı/ }).fill('0'); await d.getByRole('button', { name: 'Kasayı aç' }).click(); await sleep(1500); await d.getByRole('button', { name: 'Kapat' }).last().click(); await sleep(500); await p.getByRole('button', { name: /^Nakit/ }).last().click(); await sleep(900); } await p.getByRole('dialog').last().locator('button[aria-keyshortcuts="Enter"]').last().click(); await sleep(1800); await p.getByRole('button', { name: /^Yeni satış/ }).last().click(); await sleep(700); };
  await sat('Tost'); await sat('Çay'); await api.patch(`/businesses/${owner.businessId}`, { currency: 'USD' }); await sleep(2500); await sat('Kahve');
  t.log('veritabanı ' + JSON.stringify(await sql('SELECT currency, count(*)::int n, sum(total)::int net FROM sales WHERE business_id=$1 GROUP BY 1 ORDER BY 1', [owner.businessId])));
  const { page: q } = await t.newDevice('Panel', { contextOptions: { viewport: { width: 1366, height: 900 } } }); q.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  const istek = []; q.on('response', (r) => { if (/\/sales\//.test(r.url())) istek.push(r.status() + ' ' + r.url().replace(/.*\/sales\//, '').slice(0, 90)); });
  await q.goto('/giris'); await q.getByLabel(/E-posta/).fill(owner.email); await q.getByLabel(/^Parola/).first().fill(PASSWORD); await q.getByRole('button', { name: 'Giriş yap' }).click(); await sleep(4000); await q.goto('/panel/satislar'); await sleep(4000); await q.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 2000 }).catch(() => {}); await q.keyboard.press('Escape');
  const oku = async () => (await q.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 1100); t.log('ilk ' + await oku()); await q.screenshot({ path: `${process.env.OUT}-zys-1.png` });
  await q.getByRole('button', { name: /^USD/ }).click(); await sleep(800); t.log('USD ' + await oku()); await q.screenshot({ path: `${process.env.OUT}-zys-2.png` });
  for (const ad of ['Günler', 'Ödemeler', 'Ürünler']) { const x = q.getByRole('tab', { name: new RegExp(ad.slice(0, 4)) }); if (await x.count()) { await x.first().click(); await sleep(700); t.log(ad + ' ' + (await q.locator('main table').last().innerText().catch(() => 'tablo yok')).replace(/\s+/g, ' ').slice(0, 250)); } }
  t.log('istekler ' + JSON.stringify(istek));
} };
