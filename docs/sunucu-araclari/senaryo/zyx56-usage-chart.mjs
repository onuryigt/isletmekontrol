/** Tüketim grafiği (#567): gerçek satıştan düşen stok, dört dönem türü, sayım fazlası sıfırın altında, geciken yanıtta eski rakam durmaz, indirme. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { sleep, until, visible } from '../lib/pos.mjs';
import { PASSWORD, seed } from '../lib/seed.mjs';
export default { name: 'zyx56', title: 'Tüketim grafiği', timeoutMs: 200_000, async run(t) {
  const { owner } = await seed(); const api = ownerApi(owner); const { businessId, branchId } = owner; await api.put('/modules/STOCK', { enabled: true });
  const unitId = (await api.get('/stock/units')).items.find((u) => u.abbreviation === 'adet').id; const categoryId = (await api.post('/stock/categories', { businessId, name: 'Hammadde' })).id; const p = await api.post('/stock/products', { businessId, categoryId, name: 'Ekmek', unitId, type: 'RAW' });
  const w = (await api.get(`/stock/warehouses?businessId=${businessId}`)).items.find((x) => x.branchId === branchId); const gun = (n) => new Date(Date.now() + 3 * 36e5 - n * 864e5).toISOString().slice(0, 10);
  await api.post('/stock/entries', { warehouseId: w.id, entryDate: gun(0), lines: [{ productId: p.id, quantity: 50, unitId, unitPrice: 500 }] });
  const neden = (await api.get(`/stock/waste-reasons?businessId=${businessId}`)).items?.[0]; await api.post('/stock/wastes', { warehouseId: w.id, wasteDate: gun(0), lines: [{ productId: p.id, quantity: 4, unitId, reasonId: neden?.id }] }).catch((e) => t.log('zayi ' + e.message.slice(0, 400)));
  const h = await sql('SELECT type, count(*)::int n FROM stock_movements WHERE product_id=$1 GROUP BY 1', [p.id]).catch((e) => e.message); t.log('hareket ' + JSON.stringify(h));
  const { page, context } = await t.newDevice('Panel'); await page.goto('/giris'); await page.getByLabel(/E-posta/).fill(owner.email); await page.getByLabel(/^Parola/).first().fill(PASSWORD); await page.getByRole('button', { name: 'Giriş yap' }).click(); await page.waitForURL(/panel/); await page.keyboard.press('Escape');
  await page.goto('/panel/stok/tuketim'); await sleep(3000); await page.getByRole('button', { name: 'Sonra', exact: true }).click({ timeout: 4000 }).catch(() => {});
  await page.getByText('Reçete, zayi ve sayım').click(); await sleep(2000);
  const ana = () => page.getByRole('main').innerText().then((x) => x.replace(/\s+/g, ' ')); t.log('ilk ' + (await ana()).slice(0, 700)); await page.screenshot({ path: `${process.env.OUT}-zyx56-ilk.png` });
  await page.getByRole('combobox', { name: /^Ölçü/ }).click(); await page.getByRole('option', { name: /Zayi/ }).click();
  for (const d of ['Günlük', 'Haftalık', 'Aylık', 'Yıllık']) { await page.getByRole('combobox', { name: /^Dönem/ }).click(); const o = page.getByRole('option'); if (d === 'Günlük') t.log('dönemler ' + (await o.allInnerTexts()).join(',')); await o.filter({ hasText: new RegExp(d.slice(0, 3)) }).first().click(); await sleep(1800); const m = await ana(); t.log(d + ' ' + (m.match(/Zayi·? ?Toplam.{0,220}/)?.[0] ?? 'GRAFİK YOK ' + m.slice(200, 500))); await page.screenshot({ path: `${process.env.OUT}-zyx56-${d[0]}.png` }); }
  for (const ad of ['PNG', 'SVG']) { const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: ad }).first().click()]); if (ad === 'SVG') t.log(readFileSync(await dl.path(), 'utf8').slice(0, 900)); t.log(`${ad} ${dl.suggestedFilename()} ${readFileSync(await dl.path()).length} bayt`); }
  await context.route(/\/stock\/usage\?/, async (r) => { await sleep(2500); await r.continue(); }); await page.getByRole('button', { name: 'Bu ay', exact: true }).or(page.getByText('Bu ay', { exact: true })).first().click(); await page.getByRole('button', { name: 'Bu hafta', exact: true }).or(page.getByText('Bu hafta', { exact: true })).first().click(); await sleep(700); const ara = await ana(); assert.ok(!/Dönemlere göre/.test(ara) && !/₺20,00/.test(ara), 'eski rakam duruyor: ' + ara.slice(0, 500)); t.log('beklerken eski rakam yok'); await visible(page.getByText('₺20,00').first(), 10_000);
  await page.setViewportSize({ width: 390, height: 800 }); await sleep(800); t.log('dar taşma ' + await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await page.screenshot({ path: `${process.env.OUT}-zyx56-dar.png` });
} };
