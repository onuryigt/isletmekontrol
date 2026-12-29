/** Ödeme düğmesinde servis ücreti: yokken, zaten uygulanmışken ve indirimle birlikte; nakitten vazgeçip yeniden basma. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx34', title: 'Ödeme düğmesinde servis ücreti', timeoutMs: 260_000, async run(t) {
  const s = await seed(); const { businessId, branchId, accountId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  await api.get(`/pos/payment-methods?businessId=${businessId}`); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [businessId]))[0].id;
  await api.put('/pos/ops/policy', { businessId, serviceChargeType: 'PERCENT', serviceChargeValue: 1000, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true });
  await api.post('/pos/ops/discounts', { businessId, name: 'Yarım', type: 'PERCENT', value: 5000, scope: 'ANY' }); const ind = (await sql('SELECT id FROM pos_discounts WHERE business_id=$1', [businessId]))[0].id; const P = { type: 'PAY', paymentMethodId: nakit };
  await api.put('/pos/settings', { businessId, settings: { payButtons: [{ name: 'Servisli nakit', steps: [{ type: 'SERVICE_CHARGE', action: 'APPLY' }, P] }, { name: 'İndirim ve servis', steps: [{ type: 'DISCOUNT', discountId: ind }, { type: 'SERVICE_CHARGE', action: 'APPLY' }, P] }, { name: 'Servissiz nakit', steps: [{ type: 'SERVICE_CHARGE', action: 'REMOVE' }, P] }] } });
  const { page: a } = await t.newDevice('A'); a.setDefaultTimeout(12000); const istek = []; a.on('request', (r) => { const m = r.method() === 'POST' && /"type":"(\w+)"/.exec(r.postData() ?? ''); if (m) istek.push(m[1]); }); a.on('response', (r) => { if (r.status() >= 400) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))).catch(() => {}); });
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a);
  const yaz = async (e) => t.log(e + ' ' + JSON.stringify((await a.locator('[role=dialog],[role=alert]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 200)).filter(Boolean)) + ' ' + JSON.stringify(await sql('SELECT total, service_charge_total sc, status, version FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId])) + ' ' + istek.splice(0));
  const bas = async (ad) => { if (await a.getByRole('button', { name: 'Ödeme ekranı' }).count()) { await a.getByRole('button', { name: 'Ödeme ekranı' }).click(); await sleep(1000); } await a.getByRole('button', { name: ad }).click(); await sleep(1200); };
  const devam = async () => { for (let i = 0; i < 3 && await a.getByRole('button', { name: 'Devam et' }).count(); i++) { await a.getByRole('button', { name: 'Devam et' }).dblclick(); await sleep(1800); } }; const ekle = async () => { await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' }); };
  const al = async () => { const b = a.getByRole('dialog').last().getByRole('button', { name: /^Ödemeyi al/ }); t.log('nakit ekranı ' + await b.count()); if (await b.count()) { await b.dblclick(); await sleep(2500); await yaz('alındı'); await a.getByRole('button', { name: 'Yeni satış' }).click().catch(() => {}); await sleep(1000); } };
  await ekle(); await bas('Servisli nakit'); if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); await a.keyboard.press('Escape'); await sleep(1000); if (!(await a.getByRole('button', { name: 'Devam et' }).count())) await bas('Servisli nakit'); }
  await devam(); await yaz('servis uygulandı (165)'); await a.getByRole('dialog').last().getByRole('button', { name: 'Vazgeç' }).first().click().catch((e) => t.log('vazgeç ' + e.message.slice(0, 60))); await sleep(1200); await yaz('vazgeçince');
  await bas('Servisli nakit'); await devam(); await yaz('servis zaten varken'); await al();
  await ekle(); await bas('İndirim ve servis'); await devam(); await yaz('indirim ve servis (82,50)'); await al();
  await ekle(); await bas('Servissiz nakit'); await devam(); await yaz('servis yokken kaldır (150)'); await al();
  await ekle(); await bas('Servisli nakit'); await devam(); await yaz('servis eklendi (165)'); await a.getByRole('dialog').last().getByRole('button', { name: 'Vazgeç' }).first().click(); await sleep(1200); await bas('Servissiz nakit'); await yaz('kaldırma onayı'); await devam(); await yaz('servis varken kaldır (150)'); await al();
  t.log(JSON.stringify(await sql('SELECT kind, amount, status FROM pos_ticket_payments WHERE account_id=$1 ORDER BY created_at', [accountId])));
} };
