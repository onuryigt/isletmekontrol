/** Kasada ürün paketi: üyesiz satış, üye olmayan müşteri, hak kullanma, cevap kaybı, geri alma, son hak yarışı, kartla satış, kesinti (#622, #623). */
import { randomUUID } from 'node:crypto';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { addItem, deviceToken, enterPin, pair, sel, sleep } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx111', title: 'Kasada ürün paketi', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT;
  await api.put('/modules/LOYALTY', { enabled: true }); const id = (n) => s.items[n].id ?? s.items[n];
  await api.post('/loyalty/members', { businessId, name: 'Ayşe Deneme', phone: '05321110001', consent: true });
  await api.post('/pos/packages', { businessId, menuItemId: id('Tost'), itemIds: [id('Kahve')], categoryIds: [], quantity: 3, dailyLimit: null, validDays: 30 });
  const m = await addMudur(api, branchId);
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 800 } } }); a.setDefaultTimeout(9000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(a, s.terminals[0].code).catch(() => {});
  const k = terminalApi(await deviceToken(a), await terminalApi(await deviceToken(a)).login(m, '8642')); await k.ensureDrawer();
  await enterPin(a, 'Mine Müdür', '8642'); await sleep(1500);
  const yaz = async (ad, n = 420) => { t.log(ad + ' | ' + (await a.getByRole('dialog').last().innerText({ timeout: 1500 }).catch(() => 'pencere yok')).replace(/\s+/g, ' ').slice(0, n)); await a.screenshot({ path: `${O}-zyx111-${ad.replace(/[^a-z0-9]/gi, '')}.png` }); };
  const hak = async () => JSON.stringify((await api.get(`/pos/packages/grants?businessId=${businessId}`)).grants.map((g) => [g.member?.name, g.state, g.used + '/' + g.total]));
  const odeme = async () => JSON.stringify(await sql(`SELECT p.amount, p.status, t.number FROM pos_ticket_payments p JOIN pos_tickets t ON t.id=p.ticket_id WHERE t.branch_id=$1 ORDER BY p.created_at`, [branchId]));
  const musteri = async (deger) => { const d = a.getByRole('dialog').last(); await d.getByRole('textbox').first().fill(deger); await d.getByRole('button', { name: /Kaydet|Ekle|Tamam/ }).last().dblclick(); await sleep(1500); };
  const nakit = async () => { await sel.payCash(a).click(); await sleep(1300); const b = a.getByRole('button', { name: /^Ödemeyi al/ }); if (await b.count()) await b.last().click(); await sleep(1800); };
  if (!(await a.getByText('Yeni satış').count())) await a.getByText('Hızlı satış').first().click(); await sleep(1500);
  await addItem(a, 'Tost'); await sleep(1500);
  await nakit(); await yaz('1 uyesiz odeme');
  await musteri('Veli Bilinmez'); await yaz('2 uye olmayan ad'); if (!(await a.getByRole('dialog').count())) await nakit(); await yaz('3 uye olmayanla odeme');
  if (await a.getByRole('dialog').count()) { await musteri('05329998877'); await yaz('4 kayitsiz telefon'); if (!(await a.getByRole('dialog').count())) await nakit(); await yaz('5 kayitsiz telefonla odeme'); }
  if (await a.getByRole('dialog').count()) { await musteri('05321110001'); await yaz('6 uye telefonu'); }
  t.log('odeme oncesi ' + await odeme()); if (!(await a.getByRole('dialog').count())) await nakit(); await yaz('7 satis'); t.log('hak ' + await hak() + ' odeme ' + await odeme());
  await a.getByRole('button', { name: 'Yeni satış' }).last().click().catch((e) => t.log('yeni satış ' + e.message.slice(0, 80))); await sleep(1200);
  // Kullanım
  await addItem(a, 'Kahve'); await addItem(a, 'Kahve'); await sleep(1500); t.log('müşterisiz düğme ' + await a.getByRole('button', { name: 'Ürün paketleri' }).count());
  await a.getByRole('button', { name: 'Müşteri ekle' }).first().click(); await sleep(700); await musteri('05321110001');
  const ac = async () => { await a.getByRole('button', { name: 'Ürün paketleri' }).first().click(); await sleep(1300); }; await ac(); await yaz('8 paketler');
  const d = () => a.getByRole('dialog').last(); await d().getByRole('button', { name: /× Kahve/ }).first().click(); await sleep(400); await yaz('9 secili');
  let kayip = true, istek = 0; await context.route(/\/commands$/, async (r) => { const b = r.request().postData() ?? ''; if (b.includes('USE_PACKAGE')) { istek++; if (kayip) { kayip = false; await r.fetch(); return r.abort('connectionreset'); } } return r.continue(); });
  await d().getByRole('button', { name: /hak kullan/ }).dblclick(); await sleep(2500); await yaz('10 cevap kayip'); t.log('istek ' + istek + ' hak ' + await hak());
  if (await d().count()) { await d().getByRole('button', { name: 'Yenile' }).click().catch(() => t.log('Yenile yok')); await sleep(1500); await yaz('11 yenile'); await d().getByRole('button', { name: 'Kapat' }).click().catch(() => {}); }
  await sleep(800); t.log('sepet ' + (await a.locator('ul[aria-label="Kalemler"]').innerText()).replace(/\s+/g, ' ').slice(0, 300)); await a.screenshot({ path: `${O}-zyx111-sepet.png` });
  await ac().catch(() => t.log('açılmadı')); await yaz('12 yeniden'); await d().getByRole('button', { name: 'Kullanımı geri al' }).first().click().catch((e) => t.log('geri al ' + e.message.slice(0, 80))); await sleep(1500); t.log('geri alındı ' + await hak());
  // Pencere açıkken öteki kasa bütün hakkı alır
  await ac().catch(() => {}); const y = (await k.post('/pos/tickets', { clientOpId: randomUUID() })).ticket.id; await k.cmd(y, { type: 'ADD_ITEM', menuItemId: id('Kahve'), quantity: 3 }); await k.cmd(y, { type: 'SET_CUSTOMER', customer: '05321110001' });
  const yt = await k.get('/pos/tickets/' + y); const g = (await k.get('/pos/terminal/packages?ticketId=' + y)).packages[0].id; await k.cmd(y, { type: 'USE_PACKAGE', lineId: yt.lines[0].id, packageGrantId: g });
  await d().getByRole('button', { name: /× Kahve/ }).first().click(); await d().getByRole('button', { name: /hak kullan/ }).click(); await sleep(1800); await yaz('13 son hak gitti'); t.log(await hak()); await d().getByRole('button', { name: 'Kapat' }).click().catch(() => {});
  await sleep(600); await nakit(); t.log('son ' + await odeme() + await hak());
} };
