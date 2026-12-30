/** Kurye telefonunda teslim yanıtı kaybolur: para bir kez yazılır, kurye takılıp kalmaz (#633). */
import { sql } from '../lib/db.mjs';
import { ownerApi, terminalApi } from '../lib/http.mjs';
import { deviceToken, enterPin, pair, sleep } from '../lib/pos.mjs';
import { addMudur } from '../lib/mudur.mjs';
import { randomUUID } from 'node:crypto';
import { seed } from '../lib/seed.mjs';
export default { name: 'zyx124', title: 'Kurye teslimi: kayıp yanıt', timeoutMs: 260_000, async run(t) {
  const { owner, staff, items, terminals: [till, phone] } = await seed(); const api = ownerApi(owner); const O = process.env.OUT; const m = await addMudur(api, owner.branchId);
  const { branch } = await api.get(`/pos/delivery/${owner.branchId}`); await api.post(`/pos/delivery/${owner.branchId}/settings`, { ...branch, assign: true, couriers: [staff.waiter.membershipId] });
  const { page } = await t.newDevice('Kasa', { contextOptions: { viewport: { width: 1366, height: 768 } } }); await pair(page, till.code); const dv = await deviceToken(page); const k = terminalApi(dv, await terminalApi(dv).login(m, '8642')); await k.ensureDrawer();
  const { page: c } = await t.newDevice('Kurye', { contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true } }); c.setDefaultTimeout(10000); c.on('pageerror', (e) => t.log('SAYFA HATASI ' + e.message)); await pair(c, phone.code); await enterPin(c, staff.waiter.name, staff.waiter.pin); await c.goto('/m/kurye'); await c.getByRole('button', { name: 'Vardiya aç' }).click(); await sleep(1500);
  const R = '/pos/terminal/delivery'; const vardiya = (await sql('SELECT id FROM pos_courier_shifts WHERE branch_id=$1 AND closed_at IS NULL', [owner.branchId]))[0].id;
  await k.post(R + '/customer', { name: 'Ayşe Yılmaz', kind: 'Bireysel', phone: '05321112233', address: 'Gül Sok. 5', note: '' }); const [mu] = await k.post(R + '/customers', { query: '05321112233' }); const id = (x) => items[x].id ?? items[x];
  const yolda = async (x, pay = 'CASH') => { const o = await k.post(R + '/orders', { clientOpId: randomUUID(), items: [{ menuItemId: id(x), quantity: 1 }], orderType: 'DELIVERY', paymentChannel: pay, customerId: mu.id, addressId: mu.addresses[0].id }).catch((e) => t.log('sipariş ' + e.message.slice(0, 300))); for (const a of [{ action: 'approve', minutes: 15 }, { action: 'prepared' }, { action: 'call', shiftId: vardiya }, { action: 'handover' }]) await k.post(`${R}/orders/${o.id}`, a).catch((e) => t.log(a.action + ' ' + e.message.slice(0, 200))); return o.id; };
  const dur = async (o) => { const [r] = await sql('SELECT d.status, d.collected, (SELECT count(*) FROM pos_ticket_payments p WHERE p.ticket_id=d.ticket_id)::int AS odeme FROM pos_deliveries d WHERE id=$1', [o]); return JSON.stringify(r); };
  const a = await yolda('Tost'), b = await yolda('Kahve'), d = await yolda('Simit'); t.log('hazır ' + await dur(a)); await c.reload(); await sleep(2500); await c.screenshot({ path: `${O}-zyx124-yolda.png` });
  const kart = (n) => c.getByRole('article').filter({ has: c.getByRole('heading', { name: new RegExp(`^#${n} `) }) }); const yaz = async (n) => (await kart(n).innerText().catch(() => 'KART YOK')).replace(/\s+/g, ' ').slice(-260);
  let say = {}; await c.route('**/delivery/orders/*', async (r) => { if (r.request().method() !== 'POST') return r.continue(); const o = r.request().url().split('/').pop(); say[o] = (say[o] ?? 0) + 1; if (say[o] === 1 && o === a) { await r.fetch(); return r.abort('connectionreset'); } if (say[o] === 1 && o === b) return r.abort('internetdisconnected'); return r.continue(); });
  await kart(1).getByRole('button', { name: 'Teslim edildi' }).dblclick(); await sleep(3000); t.log('1 sunucu yazdı, yanıt kayboldu: istek ' + say[a] + ' ' + await dur(a) + ' kart: ' + await yaz(1));
  await kart(2).getByRole('button', { name: 'Teslim edildi' }).click(); await sleep(3000); t.log('2 istek hiç gitmedi: ' + await dur(b) + ' kart: ' + await yaz(2)); await c.screenshot({ path: `${O}-zyx124-kayip.png` });
  await c.reload(); await sleep(2500); t.log('2 sayfa yenilendi: ' + await yaz(2));
  const kontrol = kart(2).getByRole('button', { name: 'Fişi kontrol ettim, durumu sorgula' }); if (await kontrol.count()) { await kontrol.click(); await sleep(1500); t.log('2 sorgudan sonra: ' + await yaz(2)); }
  await kart(2).getByRole('button', { name: 'Teslim edildi' }).click(); await sleep(2500); t.log('2 yeniden: istek ' + say[b] + ' ' + await dur(b));
  await c.context().setOffline(true); await kart(3).getByRole('button', { name: 'Teslim edildi' }).click(); await sleep(2500); t.log('3 kesintide: ' + await yaz(3)); await c.context().setOffline(false); await sleep(9000); t.log('3 internet geldi: ' + await yaz(3) + ' ' + await dur(d)); await c.screenshot({ path: `${O}-zyx124-kesinti.png` });
  t.log('kurye nakdi ' + JSON.stringify(await sql('SELECT cash FROM pos_courier_shifts WHERE id=$1', [vardiya])));
} };
