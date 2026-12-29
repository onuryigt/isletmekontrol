/** Servis tutarı haklı olarak 0 çıkan satışlar durmamalı: tamamı ikram, servisi kaldırılmış, kişi sayısı atlanmış, kuruşa yuvarlanınca 0. Kasada nakit ekranı da açılmalı. */
import assert from 'node:assert/strict';
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { deviceToken, enterPin, pair, sel, sleep, visible } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx57', title: 'Sıfır servisli satış', timeoutMs: 240_000, async run(t) {
  const { inconsistentService: bozuk } = await import(process.env.TDC); const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); const uye = await addMudur(api, branchId); const id = (n) => s.items[n].id ?? s.items[n];
  const politika = (serviceChargeType, serviceChargeValue) => api.put('/pos/ops/policy', { businessId, serviceChargeType, serviceChargeValue, serviceChargeAuto: true, serviceChargeOrderTypes: ['DINE_IN', 'TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  await politika('PERCENT', 1000); await api.patch(`/pos/menu/items/${id('Su')}`, { price: 3 }); await api.post('/pos/menu/publish', { businessId });
  const { page } = await t.newDevice('A'); await pair(page, s.terminals[0].code).catch(() => {}); await enterPin(page, 'Mine Müdür', '8642'); const dev = await deviceToken(page); const k = terminalApi(dev, await terminalApi(dev).login(uye, '8642')); await k.ensureDrawer(); const sebep = [(await k.get('/pos/terminal/ops')).reasons.DISCOUNT].flat()[0].name;
  const masalar = await sql('SELECT t.id, t.name FROM pos_tables t JOIN pos_areas a ON a.id=t.area_id WHERE a.branch_id=$1 ORDER BY t.name', [branchId]); const ac = async (i, ...kalem) => { let v = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID(), tableId: masalar[i].id })).ticket; for (const n of kalem) v = (await k.cmd(v.id, { version: v.version, type: 'ADD_ITEM', menuItemId: id(n), quantity: 1, options: [] })).ticket; return v; }; const c = async (v, b) => (await k.cmd(v.id, { version: v.version, ...b })).ticket;
  const kayit = {}; let v = await ac(0, 'Çay'); v = await c(v, { type: 'TREAT', lineId: v.lines[0].id, quantity: 1, reason: 'Sadık müşteri' }); kayit['tamamı ikram'] = [0, v];
  v = await ac(1, 'Tost'); v = await c(v, { type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason: sebep }); kayit['servis kaldırıldı'] = [1, v];
  v = await ac(2, 'Su'); kayit['yuvarlanınca 0'] = [2, v];
  await politika('PER_GUEST', 700); v = await ac(3, 'Kahve'); kayit['kişi sayısı yok'] = [3, v]; v = await ac(4, 'Kahve'); v = await c(v, { type: 'SET_INFO', guestCount: 2 }); kayit['kişi başı 2 kişi'] = [4, v];
  for (const [ad, [, x]] of Object.entries(kayit)) { t.log(`${ad}: toplam ${x.total} servis ${x.serviceChargeTotal} ${JSON.stringify(x.serviceCharge)} durdurur mu ${bozuk(x)}`); assert.equal(bozuk(x), false, ad); }
  await page.reload(); await sleep(2500); if (await page.getByText('Kim satış yapıyor?').isVisible()) await enterPin(page, 'Mine Müdür', '8642');
  for (const [ad, [i, x]] of Object.entries(kayit)) { if (!x.total) continue; await page.goto('/satis'); await visible(sel.table(page, masalar[i].name), 15_000); await sel.table(page, masalar[i].name).click(); await sleep(1500); if (await page.getByRole('dialog').count()) { t.log(ad + ' sorulan: ' + (await page.getByRole('dialog').last().innerText()).slice(0, 60).replace(/\s+/g, ' ')); await page.keyboard.press('Escape'); await sleep(500); } await sel.payCash(page).click(); await sleep(1200); const ac2 = await sel.cashDialog(page).isVisible(); const y = ac2 ? (await sel.cashDialog(page).innerText()).replace(/\s+/g, ' ').slice(0, 70) : (await page.getByRole('dialog').last().innerText().catch(() => 'pencere yok')).replace(/\s+/g, ' ').slice(0, 160); t.log(`${ad} ekranda: ${y}`); assert.ok(ac2 || ad === 'kişi sayısı yok', ad + ' nakit açılmadı'); await page.keyboard.press('Escape'); await sleep(400); await page.keyboard.press('Escape'); }
} };
