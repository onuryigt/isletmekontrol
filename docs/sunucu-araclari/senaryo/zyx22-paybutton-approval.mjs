/** Ödeme düğmesindeki indirim yönetici onayı isterse: vazgeç, yanlış PIN, doğru PIN; tahsilat onaydan önce açılmaz. */
import { sql } from '../lib/db.mjs';
import { ownerApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { addItem, enterPin, goQuickSale, noPendingLines, pair, sleep, until } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx22', title: 'Ödeme düğmesinde yönetici onayı', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const { businessId, branchId } = s.owner; const api = ownerApi(s.owner); await addMudur(api, branchId);
  const kat = (await sql("SELECT id FROM pos_menu_categories WHERE business_id=$1 AND name='İçecekler'", [businessId]))[0].id; await api.get(`/pos/payment-methods?businessId=${businessId}`).catch(() => {}); const nakit = (await sql("SELECT id FROM pos_payment_methods WHERE business_id=$1 AND kind='CASH'", [businessId]))[0].id;
  const d = await api.post('/pos/ops/discounts', { businessId, name: 'İçecek 50', type: 'PERCENT', value: 0, scope: 'ANY', categoryRates: [{ categoryId: kat, value: 5000 }] });
  const ind = d.id ?? (await sql('SELECT id FROM pos_discounts WHERE business_id=$1', [businessId]))[0].id;
  await api.put('/pos/settings', { businessId, settings: { payButtons: [{ name: 'İçecek indirimli', steps: [{ type: 'DISCOUNT', discountId: ind }, { type: 'PAY', paymentMethodId: nakit }] }] } });
  { const rol = (await sql("SELECT m.role_id id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.account_id=$1 AND u.full_name LIKE 'Mine%'", [s.owner.accountId]).catch(async (e) => { t.log(e.message); return []; }))[0]?.id; await addMudur(api, branchId, 'Okan Müdür', '7531'); await sql("INSERT INTO member_permission_overrides (id, account_id, membership_id, permission, effect, updated_at) SELECT gen_random_uuid(), m.account_id, m.id, 'POS_APPROVE', 'REVOKE', now() FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.account_id=$1 AND u.full_name='Mine Müdür'", [s.owner.accountId]); t.log('rol ' + !!rol); await api.put('/pos/ops/limits', { businessId, limits: [{ roleId: rol, maxDiscountPercent: Number('10') }] }); }
  const { page: a } = await t.newDevice('A'); a.setDefaultTimeout(12000); const istek = []; a.on('request', (r) => { const m = r.method() === 'POST' && /"type":"(\w+)"/.exec(r.postData() ?? ''); if (m) istek.push(m[1]); }); a.on('response', (r) => { if (r.status() >= 400) r.text().then((x) => t.log('RET ' + r.status() + ' ' + x.slice(0, 200))).catch(() => {}); });
  await a.goto('/kasa'); await pair(a, s.terminals[0].code).catch(() => {}); await enterPin(a, 'Mine Müdür', '8642'); await goQuickSale(a); const dlg = () => a.getByRole('dialog').last();
  const yaz = async (e) => t.log(e + ' ' + JSON.stringify((await a.locator('[role=dialog],[role=alert],[role=status]').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').slice(0, 260)).filter(Boolean)) + ' ' + JSON.stringify(await sql('SELECT total, status FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId])));
  const bas = async () => { if (await a.getByRole('button', { name: 'Ödeme ekranı' }).count()) { await a.getByRole('button', { name: 'Ödeme ekranı' }).click(); await sleep(1000); } await a.getByRole('button', { name: 'İçecek indirimli' }).click(); await sleep(1200); };

  const onay = () => a.getByRole('dialog').filter({ hasText: 'Onaylayacak kişi' }).last();
  const sec = async (pin) => { const o = onay(); if (await o.getByRole('combobox').count()) { await o.getByRole('combobox').first().click(); await a.getByRole('option', { name: /Okan/ }).first().click().catch(() => {}); await sleep(300); }
    const f = o.locator('input[type=password],input[autocomplete="one-time-code"],input[inputmode="numeric"]').first(); if (await f.count()) await f.fill(pin); else for (const n of pin) await o.getByRole('button', { name: n, exact: true }).click(); await sleep(300); };
  await addItem(a, 'Kahve'); await addItem(a, 'Tost'); await until(() => noPendingLines(a), { message: 'gitmedi' }); await bas(); await yaz('ilk basış');
  if (await a.getByRole('button', { name: 'Kasayı aç' }).count()) { await a.getByRole('textbox', { name: /Açılış tutarı/ }).first().fill('0'); await a.getByRole('button', { name: 'Kasayı aç' }).last().click(); await sleep(2000); await a.keyboard.press('Escape'); await sleep(1000); if (!(await a.getByRole('button', { name: 'Devam et' }).count())) await bas(); }
  const devam = async () => { if (await a.getByRole('button', { name: 'Devam et' }).count()) { await a.getByRole('button', { name: 'Devam et' }).dblclick(); await sleep(2500); } };
  await devam(); await yaz('onay istendi'); t.log('onay penceresi ' + await onay().count() + ' ' + JSON.stringify(istek)); await a.screenshot({ path: `${process.env.OUT}-zyx22-onay.png` });
  await onay().getByRole('button', { name: 'Vazgeç' }).click(); await sleep(1200); await yaz('vazgeçince'); 
  await bas(); await devam(); await yaz('yeniden');
  await sec('1111'); await yaz('yanlış PIN yazıldı'); if (await onay().getByRole('button', { name: /^Onayla/ }).count()) await onay().getByRole('button', { name: /^Onayla/ }).last().click().catch((e) => t.log(e.message.slice(0, 80))); await sleep(2000); await yaz('yanlış PIN sonrası'); t.log(JSON.stringify(istek));
  await sec('7531'); if (await onay().count() && await onay().getByRole('button', { name: /^Onayla/ }).count()) await onay().getByRole('button', { name: /^Onayla/ }).last().dblclick().catch((e) => t.log(e.message.slice(0, 80))); await sleep(3000); await yaz('doğru PIN sonrası'); t.log(JSON.stringify(istek)); await a.screenshot({ path: `${process.env.OUT}-zyx22-sonra.png` });
  const al = dlg().getByRole('button', { name: /^Ödemeyi al/ }); t.log('ödeme düğmesi ' + await al.count()); if (await al.count()) { await al.dblclick(); await sleep(2500); } await yaz('son');
  t.log(JSON.stringify(await sql('SELECT kind, amount, status FROM pos_ticket_payments WHERE account_id=$1', [s.owner.accountId])) + JSON.stringify(istek));
  t.log(JSON.stringify(await sql("SELECT total, discount_total, status FROM pos_tickets WHERE branch_id=$1", [branchId])));
} };
