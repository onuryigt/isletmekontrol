/** İki kasa birlikte kopar, ikisi de aynı masanın hesabını nakit alır: dönüşte iki çekmece ve hesap ne olur? KARAR = seçilecek düğme. */
import { terminalApi, ownerApi } from '../lib/http.mjs';
import { payments, sql } from '../lib/db.mjs';
import { TEXT, addItem, deviceToken, enterPin, goFloor, openTable, pair, sel, sleep, waitConn, waitOfflineReady } from '../lib/pos.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx140', title: 'İki kasa birlikte kesik, aynı masa', timeoutMs: 280_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT;
  const m = [await addMudur(api, branchId), await addMudur(api, branchId, 'Okan Müdür', '7531')]; const ad = ['Mine Müdür', 'Okan Müdür'], pin = ['8642', '7531'];
  await api.put('/pos/settings', { businessId, offline: { enabled: true, maxMinutes: 240, allowCash: true } });
  const till = await api.post(`/pos-admin/drawers/${branchId}/tills`, { name: 'Bahçe kasası' }); await api.patch('/pos/terminals/' + s.terminals[1].id, { drawerId: till.id });
  const D = [];
  for (const i of [0, 1]) {
    const x = await t.newDevice('Kasa ' + 'AB'[i], { contextOptions: { viewport: { width: 1366, height: 768 } } }); const p = x.page; p.setDefaultTimeout(8000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message));
    await pair(p, s.terminals[i].code).catch(() => {}); const dv = await deviceToken(p); const k = terminalApi(dv, await terminalApi(dv).login(m[i], pin[i])); await k.ensureDrawer().catch((e) => t.log('çekmece ' + e.message.slice(0, 200))); await enterPin(p, ad[i], pin[i]); await sleep(2000); D.push({ ...x, p, k });
  }
  const [A, B] = D;
  const flat = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  await goFloor(A.p); await openTable(A.p, 'Masa 1'); await addItem(A.p, 'Tost'); await sleep(700); await A.p.locator('button', { hasText: /^Gönder$/ }).first().click(); await sleep(1500); await goFloor(A.p); await sleep(1500);
  const id = (await sql('SELECT id FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at DESC LIMIT 1', [branchId]))[0].id;
  await goFloor(B.p); await sleep(1500); await openTable(B.p, 'Masa 1'); await sleep(1500); await goFloor(B.p); await sleep(1500);
  for (const x of D) await waitOfflineReady(x.p, { requireIdb: false }).catch((e) => t.log('hazır: ' + e.message.slice(0, 90)));
  for (const x of D) await x.context.setOffline(true); for (const x of D) await waitConn(x.p, TEXT.offline, 40_000).catch((e) => t.log(e.message.slice(0, 120)));
  for (const [i, x] of D.entries()) {
    await openTable(x.p, 'Masa 1').catch((e) => t.log('masa ' + e.message.slice(0, 120))); await sleep(800); await addItem(x.p, i ? 'Su' : 'Çay'); await sleep(700);
    await sel.payCash(x.p).click(); await sleep(700); const c = sel.cashDialog(x.p); t.log(`${'AB'[i]} nakit: ` + (await c.count() ? (await c.innerText()).replace(/\s+/g, ' ').slice(0, 200) : 'pencere yok'));
    if (await c.count()) await c.locator('button[aria-keyshortcuts="Enter"]').last().click(); await sleep(1500); await x.p.screenshot({ path: `${O}-zyx140-${'AB'[i]}-kesik.png` }); await x.p.getByRole('button', { name: 'Yeni satış' }).first().click({ timeout: 3000 }).catch(() => {}); await sleep(500);
  }
  const son = async (l) => { const T = await sql('SELECT number,status,total,paid_total FROM pos_tickets WHERE branch_id=$1 ORDER BY opened_at', [branchId]); const P = await sql(`SELECT p.amount,p.status,p.change,t.number FROM pos_ticket_payments p JOIN pos_tickets t ON t.id=p.ticket_id WHERE t.branch_id=$1`, [branchId]); const F = await sql('SELECT amount,resolution,reason FROM pos_cash_diffs WHERE branch_id=$1', [branchId]); const L = await sql('SELECT l.name,l.quantity,t.number FROM pos_ticket_lines l JOIN pos_tickets t ON t.id=l.ticket_id WHERE t.branch_id=$1 AND l.removed_at IS NULL', [branchId]); t.log(`${l}: hesap ${JSON.stringify(T)} · ödeme ${JSON.stringify(P)} · fark ${JSON.stringify(F)} · ürün ${L.map((y) => `#${y.number} ${y.name}x${Number(y.quantity)}`).join()}`); };
  await A.context.setOffline(false); await sleep(12000); await son('A döndü'); await B.context.setOffline(false); await sleep(15000); await son('B döndü');
  await B.p.screenshot({ path: `${O}-zyx140-B-donus.png` }); t.log('B ekran: ' + (await flat(B.p)).slice(0, 900));
  if (!(await sel.conflict(B.p).count())) { if (await sel.conflictToast(B.p).count()) await sel.conflictToast(B.p).first().click(); else { await B.p.getByRole('button', { name: /akışma/ }).first().click().catch(() => {}); await sleep(700); if (await sel.panelConflicts(B.p).count()) await sel.panelConflicts(B.p).click(); } await sleep(1200); }
  const adimlar = (process.env.KARAR ?? '').split('|').filter(Boolean);
  for (let n = 0; n < 6; n++) {
    const d = B.p.getByRole('dialog').last(); if (!(await d.count())) { t.log('pencere kalmadı'); break; }
    t.log(`pencere ${n}: ` + (await d.innerText()).replace(/\s+/g, ' ').slice(0, 1300)); await B.p.screenshot({ path: `${O}-zyx140-karar${n}.png` });
    t.log('düğmeler ' + JSON.stringify(await d.getByRole('button').evaluateAll((b) => b.map((e) => [e.innerText.replace(/\s+/g, ' ').slice(0, 45), e.disabled]))));
    if (!adimlar[n]) break; await d.getByRole('button', { name: new RegExp(adimlar[n]) }).first()[process.env.TEK ? 'click' : 'dblclick']().catch((e) => t.log('basılamadı ' + e.message.slice(0, 150))); await sleep(4000); await son('karar ' + adimlar[n]);
  }
  for (const [i, x] of D.entries()) { const g = await x.k.get('/pos/day-end').catch((e) => ({ e: e.message.slice(0, 200) })); t.log(`gün sonu ${'AB'[i]}: ` + JSON.stringify(g).match(/"(system|expected|cashDiffs?|kept|offline)[^}]{0,400}/g) ?? JSON.stringify(g).slice(0, 500)); }
  for (const [i, x] of D.entries()) { const g = await x.k.get('/pos/day-end'); t.log(`kontrol ${'AB'[i]}: kasa ` + JSON.stringify(g.tillControl?.offline) + ' şube ' + JSON.stringify(g.control?.offline)); await x.p.getByRole('button', { name: 'Diğer işlemler' }).first().click().catch(() => {}); await sleep(500); await x.p.getByRole('menuitem', { name: /Kasa ve/ }).click().catch((e) => t.log('menü ' + e.message.slice(0, 80))); await sleep(1200); const d = x.p.getByRole('dialog').last(); await d.getByRole('tab', { name: 'Gün sonu' }).click().catch(() => {}); await sleep(1800); t.log(`kapanış ekranı ${'AB'[i]}: ` + (((await d.innerText().catch(() => '')).replace(/\s+/g, ' ')).match(/Kapanış kontrolleri.{0,700}/)?.[0] ?? 'yok')); await x.p.screenshot({ path: `${O}-zyx140-kapanis-${'AB'[i]}.png` }); await d.getByRole('button', { name: 'Kapat', exact: true }).last().click().catch(() => {}); await sleep(500); }
  await goFloor(B.p).catch(() => {}); await sleep(1500); t.log('masa: ' + (await sel.table(B.p, 'Masa 1').innerText().catch(() => 'yok')).replace(/\s+/g, ' ')); t.log('durum: ' + (await flat(B.p)).match(/.{0,60}(akışma|Çevrimiçi|gönderilmedi).{0,80}/)?.[0]);
} };
