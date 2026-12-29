/** Kasada kampanya penceresi: kalan hak, iki kasa, müşteri değişimi, kupon yazarken adisyonun değişmesi (#609). */
import { randomUUID } from 'node:crypto';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, goFloor, openTable, pair, sleep, until } from '../lib/pos.mjs';
import { sql } from '../lib/db.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { seed, newTerminal } from '../lib/seed.mjs';
export default { name: 'zyx94', title: 'Kampanya penceresinde kalan hak', timeoutMs: 290_000, async run(t) {
  const s = await seed(); const api = ownerApi(s.owner); const { businessId, branchId } = s.owner; const O = process.env.OUT; const id = (n) => s.items[n].id ?? s.items[n];
  await api.put('/modules/LOYALTY', { enabled: true }); const uye = async (name, phone) => (await api.post('/loyalty/members', { businessId, name, phone, consent: true })).id;
  const ayse = await uye('Ayşe Deneme', '05321110001'); await uye('Mehmet Deneme', '05321110002');
  const P = '/pos/ops/promotions'; const kur = (b) => api.post(P, { businessId, effectType: 'PERCENT', effectValue: 1000, scope: 'TICKET', ...b }).catch((e) => t.log('kampanya ' + e.message.slice(0, 300)));
  await kur({ name: 'Ayşe özel', customerLimit: 2, customerLimitDays: 30, memberIds: [ayse] }); await kur({ name: 'Kış kuponu', applyMode: 'COUPON', couponCode: 'KIS10', customerLimit: 1 }); await kur({ name: 'Elle seçilen', applyMode: 'MANUAL' });
  const m = await addMudur(api, branchId); const cash = (await api.get(`/pos/payment-methods?businessId=${businessId}`)).methods.find((x) => x.kind === 'CASH').id;
  const { page: a, context } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 900 } } }); a.setDefaultTimeout(12000); a.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(a, s.terminals[0].code).catch(() => {});
  const k = terminalApi(await deviceToken(a), await terminalApi(await deviceToken(a)).login(m, '8642')); await k.ensureDrawer();
  const masa = (await sql('SELECT id, name FROM pos_tables WHERE branch_id=$1 ORDER BY name', [branchId]))[0];
  const ac = async (tel, tableId) => { const id0 = (await k.post('/pos/tickets', { clientOpId: randomUUID(), ...(tableId && { tableId }) })).ticket.id; await k.cmd(id0, { type: 'ADD_ITEM', menuItemId: id('Tost'), quantity: 1 }); await k.cmd(id0, { type: 'SET_CUSTOMER', customer: tel }); return id0; };
  const x = await ac('05321110001', masa.id); await k.cmd(x, { type: 'SEND' }).catch((e) => t.log('gönder ' + e.message.slice(0, 120)));
  await enterPin(a, 'Mine Müdür', '8642'); await sleep(1500); await goFloor(a).catch(() => {}); await openTable(a, masa.name); await sleep(2500);
  await a.keyboard.press('F6'); await sleep(1200); await a.getByText(/Kampanya|Promosyon/).last().click().catch((e) => t.log('açılmadı ' + e.message.slice(0, 100))); await sleep(1800);
  const d = a.getByRole('dialog').filter({ hasText: 'Kupon kodu' }).last(); const oku = async (ad) => t.log(ad + ' | ' + (await d.innerText().catch(() => 'pencere yok')).replace(/\s+/g, ' ').slice(0, 520)); await oku('ilk'); await a.screenshot({ path: `${O}-zyx94-ilk.png` });
  t.log('sunucu ' + JSON.stringify((await k.get(`/pos/terminal/promotions?ticketId=${x}`)).customerRights));
  // Öteki kasada aynı üye hakkını kullanır
  const y = await ac('05321110001'); const top = (await k.get('/pos/tickets/' + y)).total; await k.cmd(y, { type: 'PAY', paymentMethodId: cash, amount: top, tendered: top }); await d.getByRole('button', { name: 'Yenile' }).click(); await sleep(1500); await oku('öteki kasada kullanıldı');
  // Kupon yazılırken adisyon başka cihazdan değişir
  const kod = d.getByRole('textbox', { name: /Kupon kodu/ }); await kod.fill('KIS'); await k.cmd(x, { type: 'ADD_ITEM', menuItemId: id('Çay'), quantity: 1 }).catch((e) => t.log('ekle ' + e.message.slice(0, 200))); await sleep(4500); t.log('yazılan kod: "' + await kod.inputValue().catch(() => '?') + '"');
  // Çift gönderim
  let n = 0; a.on('request', (r) => { if (r.method() === 'POST' && (r.postData() ?? '').includes('APPLY_PROMOTION')) n++; });
  await kod.fill('KIS10'); await kod.press('Enter'); await kod.press('Enter').catch(() => {}); await sleep(3000); t.log('kupon isteği ' + n); await oku('kupon'); await a.screenshot({ path: `${O}-zyx94-kupon.png` });
  await kod.fill('YOKBU'); await kod.press('Enter'); await sleep(1500); await oku('geçersiz kupon'); 
  // Müşteri değişir: Ayşe'nin hakları kalmamalı; yanıt gecikirken de
  await context.route(/terminal\/promotions/, async (r) => { await sleep(2500); await r.continue().catch(() => {}); }); await k.cmd(x, { type: 'SET_CUSTOMER', customer: '05321110002' }); await until(async () => !(await d.innerText().catch(() => '')).includes('Ayşe özel'), { message: 'eski müşterinin hakkı kaldı', timeout: 12000 }).catch((e) => t.log(e.message.slice(0, 200))); await sleep(4500); await oku('müşteri değişti'); await a.screenshot({ path: `${O}-zyx94-son.png` });
} };
