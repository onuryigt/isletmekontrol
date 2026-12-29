/** Üst sınırlı kategori indirimi: iki adisyon birleşince ya da tanımın sınırı düşünce ödeme alınabiliyor mu? (#607) DUSUR=1 */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx92', title: 'Birleşen adisyonda indirim sınırı ve ödeme', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const m = await addMudur(api, branchId); const O = process.env.OUT; const id = (n) => s.items[n].id ?? s.items[n];
  const kid = (await sql('SELECT id FROM pos_menu_categories WHERE business_id=$1 AND name=$2', [businessId, 'İçecekler']))[0].id;
  const def = await api.post('/pos/ops/discounts', { businessId, name: 'Mutlu saat', type: 'PERCENT', value: 0, maxAmount: 2000, scope: 'ANY', categoryRates: [{ categoryId: kid, value: 5000 }] });
  const { page: a } = await t.newDevice('Kasa'); a.setDefaultTimeout(12000); await pair(a, s.terminals[0].code).catch(() => {}); const dev = await deviceToken(a); const k = terminalApi(dev, await terminalApi(dev).login(m, '8642')); await k.ensureDrawer();
  const masa = await sql('SELECT t.id, t.name FROM pos_tables t JOIN pos_areas a ON a.id=t.area_id WHERE a.branch_id=$1 ORDER BY t.name LIMIT 2', [branchId]); const ac = async (tableId) => { let v = (await k.post('/pos/tickets', { clientOpId: crypto.randomUUID(), tableId })).ticket; for (const b of [{ type: 'ADD_ITEM', menuItemId: id('Kahve'), quantity: 1 }, { type: 'SEND' }, { type: 'DISCOUNT', discountId: def.id }]) v = (await k.cmd(v.id, { version: v.version, ...b })).ticket ?? v; return v; };
  let x = await ac(masa[0].id);
  if (process.env.DUSUR) await api.patch('/pos/ops/discounts/' + def.id, { maxAmount: 1500 });
  else { const y = await ac(masa[1].id); x = (await k.cmd(x.id, { version: x.version, type: 'MERGE', targetTicketId: y.id })).ticket ?? x; if (x.id !== y.id && x.status !== 'OPEN') x = (await k.get('/pos/tickets/' + y.id)); }
  t.log('sunucu ' + JSON.stringify([x.status, x.tableName ?? x.table?.name, x.total, x.discountTotal]));
  await enterPin(a, 'Mine Müdür', '8642'); await sleep(3000); await a.goto('/satis'); await sleep(2500); const ad = masa.find((q) => q.id === x.tableId)?.name ?? masa[1].name; await a.getByRole('button', { name: new RegExp('^' + ad) }).first().click(); await sleep(2500);
  t.log('sepet ' + (await a.locator('body').innerText()).replace(/\s+/g, ' ').slice(-260)); const n = a.getByRole('button', { name: /^Nakit/ }).first(); t.log('nakit kapalı ' + await n.isDisabled()); t.log('ödeme ekranı kapalı ' + await a.getByRole('button', { name: 'Ödeme ekranı' }).first().isDisabled().catch((e) => e.message.slice(0, 60))); await a.screenshot({ path: `${O}-zyx92.png` });
} };
