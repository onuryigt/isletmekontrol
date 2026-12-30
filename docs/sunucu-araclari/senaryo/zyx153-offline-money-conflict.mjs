/** Kesintide ikram + kalan nakit; bu sırada DURUM: izin (ayar kapandı) | odendi (hesap başka kasadan kapandı) | iptal (kalem başka kasadan iptal) | gecmis. Dönüşte pencereler ve kararlar.
 * KARAR='Vazgeç|...' sırayla basılacak düğmeler. */
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { sql } from '../lib/db.mjs';
import { addItem, deviceToken, enterPin, openTable, pair, sel, sleep, waitConn, TEXT } from '../lib/pos.mjs';
import { seed } from '../lib/seed.mjs';
const E = process.env;
export default { name: 'zyx153', title: 'Kesintide para işlemi, dönüşte itiraz', timeoutMs: 200_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const m = [await addMudur(api, branchId), await addMudur(api, branchId, 'Okan Müdür', '7531')]; const ayar = (o) => api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true, allowOps: o } }); await ayar(true);
  const { page: q } = await t.newDevice('B'); await pair(q, s.terminals[1].code).catch(() => {}); const kb = terminalApi(await deviceToken(q), await terminalApi(await deviceToken(q)).login(m[1], '7531'));
  const { page: p, context } = await t.newDevice('A', { contextOptions: { viewport: { width: Number(E.EN ?? 1366), height: 768 } } }); p.setDefaultTimeout(7000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
  await pair(p, s.terminals[0].code).catch(() => {}); const k = terminalApi(await deviceToken(p), await terminalApi(await deviceToken(p)).login(m[0], '8642')); await k.ensureDrawer(); await enterPin(p, 'Mine Müdür', '8642'); await sleep(2000);
  const d = () => p.getByRole('dialog').last(); const kapat = async () => { for (let i = 0; i < 4 && await p.getByRole('dialog').count(); i++) { await p.keyboard.press('Escape'); await sleep(350); } };
  await openTable(p, 'Masa 1'); await addItem(p, 'Tost'); await addItem(p, 'Çay'); await sleep(700); await p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500);
  const [{ id }] = await sql('SELECT id FROM pos_tickets WHERE branch_id=$1', [branchId]); await sleep(1500);
  await context.setOffline(true); await waitConn(p, TEXT.offline, 40_000).catch(() => {}); await openTable(p, 'Masa 1'); await sleep(900);
  const li = p.locator('li[data-line]', { hasText: 'Tost' }).first(); await li.locator('button[aria-expanded]').first().click(); await sleep(300); await p.getByRole('button', { name: /işlemleri$/ }).last().click(); await d().getByRole('menuitem', { name: /^İkram/ }).click(); await sleep(400); await d().getByRole('radiogroup').getByRole('radio').first().click({ timeout: 1200 }).catch(() => {}); await d().getByRole('button', { name: /^İkram et/ }).click(); await sleep(1000);
  t.log('bildirim ' + (await p.locator('[role=status],[role=alert]').allInnerTexts()).join(' | ').replace(/\s+/g, ' ').slice(0, 300)); await p.screenshot({ path: `${E.OUT}-zyx153-ikram.png` });
  if (!E.ODEMESIZ) { await sel.payCash(p).click(); await sleep(800); await d().locator('button[aria-keyshortcuts="Enter"]').last().click(); await sleep(1500); await kapat(); }
  if (E.DURUM === 'izin') await ayar(false);
  if (E.DURUM === 'odendi' || E.DURUM === 'iptal') { await sql("UPDATE pos_tickets SET locked_until=now()-interval '1 hour' WHERE id=$1", [id]).catch((e) => t.log('kilit ' + e.message)); const v = await kb.get('/pos/tickets/' + id); const w = v.ticket ?? v;
    if (E.DURUM === 'iptal') await kb.cmd(id, { type: 'VOID_LINE', lineId: w.lines.find((l) => l.name === 'Tost').id, reason: process.env.SEBEP ?? 'Müşteri vazgeçti' }).catch((e) => t.log('B iptal ' + e.message.slice(0, 200)));
    else { await kb.ensureDrawer().catch(() => {}); const N = (await kb.get('/pos/menu/terminal')).paymentMethods.find((x) => x.kind === 'CASH').id; await kb.cmd(id, { type: 'PAY', paymentMethodId: N, amount: w.total, mode: 'FULL' }).catch((e) => t.log('B öde ' + e.message.slice(0, 200))); } await kb.post('/pos/tickets/' + id + '/unlock', {}).catch(() => {}); }
  const son = async (l) => t.log(`${l}: ` + JSON.stringify(await sql('SELECT total,paid_total,status FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at', [branchId])) + ' satır ' + JSON.stringify(await sql('SELECT l.name,l.quantity::int q,(l.treat IS NOT NULL) ikram,(l.removed_at IS NOT NULL) cikti FROM pos_ticket_lines l WHERE l.branch_id=$1', [branchId]).catch(() => sql('SELECT l.name,l.quantity::int q,(l.treat IS NOT NULL) ikram,(l.removed_at IS NOT NULL) cikti FROM pos_ticket_lines l WHERE l.ticket_id=$1', [id]))) + ' ödeme ' + JSON.stringify(await sql('SELECT p.amount,p.status FROM pos_ticket_payments p JOIN pos_tickets k ON k.id=p.ticket_id WHERE k.branch_id=$1', [branchId])) + ' fark ' + JSON.stringify(await sql('SELECT amount,resolution FROM pos_cash_diffs WHERE branch_id=$1', [branchId])));
  await son('dönmeden'); await context.setOffline(false); await sleep(12_000); await son('döndü');
  if (!(await sel.conflict(p).count())) { if (await sel.conflictToast(p).count()) await sel.conflictToast(p).first().click(); else { await p.getByRole('button', { name: /akışma/ }).first().click().catch(() => t.log('çakışma düğmesi yok')); await sleep(700); if (await sel.panelConflicts(p).count()) await sel.panelConflicts(p).click(); } await sleep(1200); }
  const adim = (E.KARAR ?? '').split('|').filter(Boolean);
  for (let n = 0; n < 6; n++) { if (!(await p.getByRole('dialog').count())) { t.log('pencere kalmadı'); break; } t.log(`pencere ${n}: ` + (await d().innerText()).replace(/\s+/g, ' ').slice(0, 1100)); await p.screenshot({ path: `${E.OUT}-zyx153-${E.DURUM}-${n}.png` }); if (!adim[n]) break; await d().getByRole('button', { name: new RegExp(adim[n]) }).first().click().catch((e) => t.log('basılamadı ' + e.message.slice(0, 120))); await sleep(4000); await son('karar ' + adim[n]); }
  t.log('durum: ' + (await p.locator('body').innerText()).replace(/\s+/g, ' ').match(/.{0,40}(akışma|gönderilmedi).{0,60}/)?.[0]);
} };
