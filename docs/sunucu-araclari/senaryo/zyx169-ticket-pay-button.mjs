/** #665: bir tur daha, özel ödeme düğmesi, hızlı nakit (çift dokunuş), öneri; QR "Hesabım" iki adisyonlu masada ve ödeme sonrası. YALNIZ=kasa|qr EN=1366 */
import { randomUUID } from 'node:crypto';
import { sleep, pair, enterPin, openTable, addItem } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { deviceToken } from '../lib/pos.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx169', title: '#665 kasa ve misafir hesabı', timeoutMs: 280_000, async run(t) {
  const O = process.env.OUT, EN = Number(process.env.EN ?? 1366), Y = process.env.YALNIZ; const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner;
  const ms = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods; const nakit = ms.find((m) => m.kind === 'CASH'), kart = ms.find((m) => /Kredi/.test(m.name));
  await api.put('/pos/settings', { businessId, settings: { askGuestCount: false, cashQuickPay: true, multiTicket: Y === 'qr', payButtons: [{ name: 'Kart hızlı', onTicket: true, steps: [{ type: 'PAY', paymentMethodId: kart.id }] }, { name: 'Nakit hızlı', onTicket: true, steps: [{ type: 'CONFIRM', text: 'Emin misiniz?' }, { type: 'PAY', paymentMethodId: nakit.id }] }] } });
  for (const m of ['QR', 'CHANNELS']) await api.put('/modules/' + m, { enabled: true });
  const { page: p } = await t.newDevice('K' + EN, { contextOptions: { viewport: { width: EN, height: EN < 600 ? 844 : 768 } } }); p.setDefaultTimeout(6000); p.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); let pay = 0; p.on('request', (r) => { if (/commands$/.test(r.url()) && /"PAY"/.test(r.postData() ?? '')) pay++; });
  await pair(p, s.terminals[0].code).catch(() => {}); await enterPin(p, s.staff.lead.name ?? 'Selin Sorumlu', s.staff.lead.pin); await sleep(1500); { const dv = await deviceToken(p); await terminalApi(dv, await terminalApi(dv).login(s.staff.lead.membershipId, s.staff.lead.pin)).ensureDrawer(); }
  const metin = async () => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  const gonder = async () => { await p.locator('button:visible', { hasText: /^Gönder$/ }).last().click(); await sleep(1500); };
  const adis = async () => sql(`select t.number, t.status, t.total, (select coalesce(json_agg(json_build_array(l.name,l.quantity,l.sent_at is not null)), '[]') from pos_ticket_lines l where l.ticket_id=t.id and l.removed_at is null) satir, (select coalesce(json_agg(json_build_array(p.amount,p.tendered,p.change,p.status)),'[]') from pos_ticket_payments p where p.ticket_id=t.id) odeme from pos_tickets t where t.branch_id='${branchId}' order by t.opened_at`);
  p.on('console', (m) => { if (/TANI/.test(m.text())) t.log(m.text()); });
  p.on('response', async (r) => { if (/commands$/.test(r.url())) t.log('  komut ' + JSON.parse(r.request().postData()).type + ' ' + r.status() + (r.status() >= 400 ? (await r.text()).slice(0, 160) : '')); });
  let n = 0; const dene = async (ad, dugme, { gonderili, icerden, tek }) => { n++; await p.goto('/satis'); await sleep(2500); if (await p.getByText('Kasaya giriş yap').count()) { await enterPin(p, 'Selin Sorumlu', s.staff.lead.pin); await sleep(1500); }
    t.log('== ' + ad); if (tek) { await (await import('../lib/pos.mjs')).goQuickSale(p); await addItem(p, 'Tost'); await sleep(1200); } else { await openTable(p, 'Masa ' + n); await addItem(p, 'Tost'); await sleep(1000); if (gonderili) { await gonder(); await openTable(p, 'Masa ' + n); await sleep(1500); } }
    if (icerden) { await p.locator('button:visible').filter({ hasText: /^(Ödeme ekranı|Ödeme al)/ }).first().click(); await sleep(1500); }
    await p.getByRole('button', { name: dugme }).last().click().catch((e) => t.log('tık ' + e.message.slice(0, 80))); for (const x of [400, 1200, 2500]) { await sleep(x); t.log('  pencereler ' + JSON.stringify((await p.getByRole('dialog').allInnerTexts()).map((v) => v.replace(/\s+/g, ' ').slice(0, 70)))); } await p.screenshot({ path: `${O}-zyx169-${n}.png` }); t.log('  ' + JSON.stringify((await adis()).slice(-1)));
  };
  if (process.env.ODE) { await dene('nakit çift', /Nakit hızlı/, { gonderili: true }); await p.getByRole('button', { name: 'Devam et' }).dblclick(); await sleep(1500); await p.locator('button[aria-keyshortcuts="Enter"]:visible').last().dblclick().catch((e) => t.log('onay ' + e.message.slice(0, 80))); await sleep(2500); t.log('nakit sonrası PAY=' + pay + ' ' + JSON.stringify((await adis()).slice(-1))); pay = 0;
    await dene('kart çift', /Kart hızlı/, {}); t.log('düğmeler ' + JSON.stringify(await p.getByRole('dialog').last().getByRole('button').allInnerTexts())); await p.getByRole('dialog').last().getByRole('button').last().dblclick(); await sleep(3000); t.log('kart sonrası PAY=' + pay + ' ' + JSON.stringify((await adis()).slice(-1))); return; }
  await dene('kart, gönderili, satış ekranı', /Kart hızlı/, { gonderili: true }); await dene('kart, taslak, satış ekranı', /Kart hızlı/, {}); await dene('nakit, gönderili, satış ekranı', /Nakit hızlı/, { gonderili: true }); await dene('kart, gönderili, ödeme ekranından', /Kart hızlı/, { gonderili: true, icerden: true }); await dene('kart, hızlı satış', /Kart hızlı/, { tek: true });
} };
