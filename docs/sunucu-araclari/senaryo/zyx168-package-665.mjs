/** #665: bir tur daha, özel ödeme düğmesi, hızlı nakit (çift dokunuş), öneri; QR "Hesabım" iki adisyonlu masada ve ödeme sonrası. YALNIZ=kasa|qr EN=1366 */
import { randomUUID } from 'node:crypto';
import { sleep, pair, enterPin, openTable, addItem } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx168', title: '#665 kasa ve misafir hesabı', timeoutMs: 280_000, async run(t) {
  const O = process.env.OUT, EN = Number(process.env.EN ?? 1366), Y = process.env.YALNIZ; const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner;
  const ms = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods; const nakit = ms.find((m) => m.kind === 'CASH'), kart = ms.find((m) => /Kredi/.test(m.name));
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false, cashQuickPay: true, multiTicket: Y === 'qr', payButtons: [{ name: 'Kart hızlı', onTicket: true, steps: [{ type: 'PAY', paymentMethodId: kart.id }] }, { name: 'Nakit hızlı', onTicket: true, steps: [{ type: 'CONFIRM', text: 'Emin misiniz?' }, { type: 'PAY', paymentMethodId: nakit.id }] }] } });
  for (const m of ['QR', 'CHANNELS']) await api.put('/modules/' + m, { enabled: true });
  const { page: p } = await t.newDevice('K' + EN, { contextOptions: { viewport: { width: EN, height: EN < 600 ? 844 : 768 } } }); p.setDefaultTimeout(6000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); let pay = 0; p.on('request', (r) => { if (/commands$/.test(r.url()) && /"PAY"/.test(r.postData() ?? '')) pay++; });
  await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, s.staff.lead.name ?? 'Selin Sorumlu', s.staff.lead.pin); await sleep(1500); { const dv = await deviceToken(p); await terminalApi(dv, await terminalApi(dv).login(s.staff.lead.membershipId, s.staff.lead.pin)).ensureDrawer(); }
  const metin = async () => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  const gonder = async () => { await p.locator('button:visible', { hasText: /^Gönder$/ }).last().click(); await sleep(1500); };
  const adis = async () => sql(`select t.number, t.status, t.total, (select coalesce(json_agg(json_build_array(l.name,l.quantity,l.sent_at is not null)), '[]') from pos_ticket_lines l where l.ticket_id=t.id and l.removed_at is null) satir, (select coalesce(json_agg(json_build_array(p.amount,p.tendered,p.change,p.status)),'[]') from pos_ticket_payments p where p.ticket_id=t.id) odeme from pos_tickets t where t.branch_id='${branchId}' order by t.opened_at`);
  if (Y !== 'qr') {
    await openTable(p, 'Masa 1'); await addItem(p, 'Çay'); await addItem(p, 'Çay'); await addItem(p, 'Tost'); await gonder(); await openTable(p, 'Masa 1').catch((e) => t.log('masa ' + e.message.slice(0, 100))); await sleep(1500);
    const tur = p.getByRole('button', { name: /tur daha/i }); t.log('tur düğmesi ' + JSON.stringify(await tur.allInnerTexts())); await p.screenshot({ path: `${O}-zyx168-${EN}-1.png` });
    await tur.first().dblclick().catch((e) => t.log('tur ' + e.message.slice(0, 80))); await sleep(2500); t.log('tur sonrası ' + JSON.stringify(await adis())); t.log('tur düğmesi hâlâ ' + await tur.count()); await p.screenshot({ path: `${O}-zyx168-${EN}-2.png` });
    const kh = p.getByRole('button', { name: /Kart hızlı/ }); t.log('özel düğme ' + await kh.count()); await (process.env.TEK ? kh.first().click() : kh.first().dblclick()).catch((e) => t.log('kart hızlı ' + e.message.slice(0, 80))); await sleep(800); await p.screenshot({ path: `${O}-zyx168-${EN}-2b.png` }); await sleep(3000); t.log(`kart düğmesi sonrası PAY=${pay} ${JSON.stringify(await adis())}`); await p.screenshot({ path: `${O}-zyx168-${EN}-3.png` }); t.log('ekran ' + (await metin()).slice(0, 300));
    await p.goto('/satis'); await sleep(2500); if (await p.getByText('Kasaya giriş yap').count()) { await enterPin(p, 'Selin Sorumlu', s.staff.lead.pin); await sleep(1200); }
    await openTable(p, 'Masa 2'); await addItem(p, 'Tost'); await sleep(600); pay = 0;
    await p.getByRole('button', { name: /^Nakit/ }).first().click().catch(async (e) => t.log('nakit ' + e.message.slice(0, 80))); await sleep(1500); await p.screenshot({ path: `${O}-zyx168-${EN}-4.png` });
    const b = p.getByRole('dialog').last().getByRole('button', { name: /alındı$/ }); t.log('hazır tutar ' + JSON.stringify(await b.evaluateAll((x) => x.map((e) => e.getAttribute('aria-label'))))); await b.first().dblclick().catch((e) => t.log('hazır ' + e.message.slice(0, 80))); await sleep(2500); t.log(`hızlı nakit PAY=${pay} ${JSON.stringify((await adis()).slice(-1))}`); t.log('ekran ' + (await metin()).slice(0, 260)); await p.screenshot({ path: `${O}-zyx168-${EN}-5.png` });
  }
  if (Y !== 'kasa') {
    const d = await api.get(`/pos/delivery/${branchId}`); const { qr } = d.settings ?? d; const body = { ...(qr ?? d.qr), published: true, orders: true, calls: true, showBill: true };
    await api.post(`/pos/delivery/${branchId}/menu`, body); const masa = (await sql(`select id,name from pos_tables where branch_id='${branchId}' order by name`))[2]; const lk = (await api.get(`/pos/delivery/${branchId}`)).links; const url = (lk.find((l) => JSON.stringify(l).includes(masa.id)) ?? (t.log('link yok ' + JSON.stringify([masa, lk[0]])), lk[0])).url; const token = url.split('#')[1];
    const dev = await deviceToken(p); const k = terminalApi(dev, await terminalApi(dev).login(s.staff.lead.membershipId, s.staff.lead.pin)); await k.ensureDrawer(); const ac = async () => (await k.post('/pos/tickets', { tableId: masa.id, clientOpId: randomUUID() })).ticket; const urun = (x) => s.items[x].id ?? s.items[x];
    const A = await ac(); await k.cmd(A.id, { type: 'ADD_ITEM', menuItemId: urun('Çay'), quantity: 1 }); 
    const { page: m } = await t.newDevice('M', { contextOptions: { viewport: { width: 390, height: 844 } } }); m.setDefaultTimeout(6000); await m.goto('/menu#' + token); await sleep(3000); const h = m.getByRole('button', { name: /Hesabım/ }); t.log('Hesabım düğmesi ' + await h.count()); await h.first().click(); await sleep(1500); const mt = async () => (await m.getByRole('dialog').last().innerText().catch(() => m.locator('body').innerText())).replace(/\s+/g, ' ').slice(0, 420); t.log('A hesabı: ' + await mt()); await m.screenshot({ path: `${O}-zyx168-qr1.png` });
    const B = await ac(); t.log('ikinci adisyon ' + (B.id !== A.id) + ' ' + B.number); await k.cmd(B.id, { type: 'ADD_ITEM', menuItemId: urun('Tost'), quantity: 2 }); await m.getByRole('button', { name: /^Yenile/ }).last().click(); await sleep(1500); t.log('B açılınca A yenile: ' + await mt()); await m.screenshot({ path: `${O}-zyx168-qr2.png` });
    if (!process.env.ACIKKAL) await m.reload(); if (process.env.ACIKKAL) await h.first().click(); await sleep(3000); await h.first().click(); await sleep(1500); t.log('sayfa yenilenince: ' + await mt());
    await k.cmd(B.id, { type: 'PAY', paymentMethodId: nakit.id, mode: 'FULL', tendered: 18000 }).catch((e) => t.log('ode ' + e.message.slice(0, 200))); await k.cmd(A.id, { type: 'PAY', paymentMethodId: nakit.id, mode: 'FULL', tendered: 2000 }).catch((e) => t.log('ode ' + e.message.slice(0, 200)));
    await m.getByRole('button', { name: /^Yenile/ }).last().click(); await sleep(1500); t.log('ödendikten sonra: ' + await mt()); await m.screenshot({ path: `${O}-zyx168-qr3.png` });
  }
} };
