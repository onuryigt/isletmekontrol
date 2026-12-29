/** Ödeme düğmesinin onayı kapanırken ikinci dokunuş arkadaki tutarı değiştirmemeli; sonraki gerçek tuşlar çalışmalı. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx48', title: 'Ödeme düğmesi onayında çift dokunma', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const { businessId, branchId, accountId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  await api.get(`/pos/payment-methods?businessId=${businessId}`); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [businessId]))[0].id;
  const tarife = (serviceChargeType, serviceChargeValue) => api.put('/pos/ops/policy', { businessId, serviceChargeType, serviceChargeValue, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).catch((e) => t.log('tarife ' + e.message.slice(0, 200)));
  await tarife('PERCENT', 1000); await api.put('/pos/settings', { businessId, settings: { payButtons: [{ name: 'Servisli nakit', steps: [{ type: 'SERVICE_CHARGE', action: 'APPLY' }, { type: 'PAY', paymentMethodId: nakit }] }] } });
  const { page: a, context } = await t.newDevice('A'); a.setDefaultTimeout(9000); const istek = []; a.on('request', (r) => { const m = r.method() === 'POST' && /"type":"(\w+)"/.exec(r.postData() ?? ''); if (m) istek.push(m[1]); }); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); a.on('response', (r) => { if (r.status() >= 400) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))).catch(() => {}); });
  let eski = null; await context.route(/\/pos\/terminal\/ops/, async (r) => { if (r.request().method() !== 'GET') return r.continue(); const y = await r.fetch(); if (y.status() !== 200) return r.fulfill({ response: y }); const j = await y.json(); if (eski) j.policy = { ...j.policy, ...eski }; return r.fulfill({ response: y, json: j }); });
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a);
  const yaz = async (e) => t.log(e + ' ' + JSON.stringify((await a.locator('[role=dialog],[role=alert]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 210)).filter(Boolean)) + ' ' + JSON.stringify(await sql('SELECT total, service_charge_total sc, status FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId])) + ' ' + istek.splice(0));
  const bas = async () => { const b = a.getByRole('button', { name: 'Ödeme ekranı' }); if (await b.count()) { await b.click(); await sleep(900); } await a.getByRole('button', { name: 'Servisli nakit' }).click(); await sleep(1300); };
  const devam = async () => { await a.getByRole('button', { name: 'Devam et' }).click(); await sleep(2000); };
  const ekle = async () => { await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' }); };
  const al = async () => { const b = a.getByRole('dialog').last().getByRole('button', { name: /^Ödemeyi al/ }); if (!(await b.count())) return t.log('NAKİT EKRANI YOK'); await b.dblclick(); await sleep(2500); await yaz('  alındı'); await a.getByRole('button', { name: 'Yeni satış' }).click().catch(() => {}); await sleep(900); };
  await ekle(); await bas(); if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); await a.keyboard.press('Escape'); await sleep(1000); if (!(await a.getByRole('button', { name: 'Devam et' }).count())) await bas(); }
  const tutar = async () => (await a.getByRole('dialog').first().innerText()).replace(/\s+/g, ' ').match(/Ödenecek tutar (₺[\d.,]+)/)?.[1]; const hata = [];
  const bekle = async (ad, v) => { const g = await tutar(); t.log(`${ad}: ${g}`); if (g !== v) hata.push(ad + ' ' + g); };
  for (const [ad, ara] of [['Vazgeç', 0], ['Vazgeç', 120], ['Vazgeç', 300], ['Devam et', 0], ['Devam et', 250]]) {
    if (!(await a.getByRole('button', { name: 'Devam et' }).count())) await bas();
    if (ad === 'Devam et') { const on = (await sql('SELECT service_charge_value v FROM pos_ops_policies WHERE business_id=$1', [businessId]).catch(() => [{ v: 1000 }]))[0]?.v; await tarife('PERCENT', on === 2000 ? 1500 : 2000); await sleep(1800); }
    const k = await a.getByRole('button', { name: ad }).last().boundingBox(); const X = k.x + k.width / 2, Y = k.y + k.height / 2; await a.mouse.click(X, Y); if (ara) await sleep(ara); await a.mouse.click(X + 3, Y + 2, { clickCount: 2 }); await sleep(1500);
    if (await a.getByRole('button', { name: 'Devam et' }).count()) { t.log('pencere açık kaldı ' + ad); hata.push('açık'); } await bekle(`${ad}, ${ara} ms arayla iki kez`, '₺150');
  }
  await a.screenshot({ path: `${process.env.OUT}-zyx48.png` }); await bas(); await a.getByRole('button', { name: 'Vazgeç' }).last().click(); await a.getByRole('dialog').first().getByRole('button', { name: '7', exact: true }).click(); await a.getByRole('dialog').first().getByRole('button', { name: '7', exact: true }).click(); await sleep(400); await bekle('vazgeçip hemen 7 ve 7', '₺77');
  t.log('komutlar ' + istek); if (hata.length) throw new Error(hata.join(' | '));
} };
